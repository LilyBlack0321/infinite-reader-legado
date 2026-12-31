import assert from 'node:assert/strict'
import test from 'node:test'
import {page, trusted, phoneOrigin, davRoot, davFields, davLocation, permission, progressFile, identity, progress, isTxt,
  catalog, chapter, safeError} from '../extension/lib/model.js'
import {saveDav, readDav, phoneGet, detectPhoneAuth, request, normalize} from '../extension/lib/transport.js'
import {protect,restore} from '../extension/lib/vault.js'
import {mockBook} from './samples.mjs'
const {meta,dir} = mockBook(5000)[0]
const sandbox={phone:{origin:'http://192.168.1.2:1122',auth:'none',access:''},
  dav:{root:'https://dav.example.org/bookProgress/',user:crypto.randomUUID(),pass:crypto.randomUUID()}}
const book = identity(meta)
const point = progress(meta,book)
test('WebDAV server and optional subfolder resolve to the exact Legado JSON location',async t=>{
  const server='https://dav.example.org/dav/'
  for(const [base,folder,target] of [
    [server,'legado','legado/'],
    [server.slice(0,-1),' /legado//中文 书/ ','legado/'+encodeURIComponent('中文 书')+'/'],
    [server,'',''],
    [server,'/',''],
    [server+'//','%E4%B9%A6/bookProgress/','%E4%B9%A6/'],
    [server+'old/bookProgress/','','old/']
  ]) {
    const root=davLocation(base,folder)
    assert.equal(root,server+target+'bookProgress/')
    const values=davFields(root)
    assert.equal(davLocation(values.server,values.folder),root)
  }
  const base=server+'custom/more/'
  const root=davLocation(base,'中文 书/小说')
  assert.deepEqual(davFields(root,base),{server:base,folder:'中文 书/小说'})
  const fake=t.mock.method(globalThis,'fetch',async (url,init)=>{
    assert.equal(url,base+encodeURIComponent('中文 书')+'/'+encodeURIComponent('小说')+'/bookProgress/'+encodeURIComponent(book.name+'_'+book.author)+'.json')
    assert.equal(init.redirect,'error')
    assert.ok(!init.headers.has('X-Legado-Token'))
    return Response.json(point)
  })
  const dav={root,base,user:crypto.randomUUID(),pass:crypto.randomUUID()}
  assert.equal((await readDav(dav,book)).value.durChapterIndex,768)
  assert.equal(fake.mock.callCount(),1)
  const phrase=crypto.randomUUID()
  const next=await restore(await protect({dav,simulation:false},phrase),phrase)
  assert.equal(next.dav.base,base)
  assert.equal(next.dav.root,root)
  // The previous format only had a root (no base).
  delete dav.base
  const old=await restore(await protect({dav,simulation:false},phrase),phrase)
  assert.equal(old.dav.root,root)
})
test('reject unsafe or ambiguous WebDAV directory components',()=>{
  const host='https://dav.example.org/dav/'
  for(const folder of ['..','../x','x/%2e%2e','%252e%252e','%2F','%5c','%00','a%09b','%7F','a\\b','x?param','x#raw','https://other.example','x/bookProgress/y']) {
    assert.throws(()=>davLocation(host,folder))
  }
  for(const base of ['http://dav.example.org/','https://name@dav.example.org','https://dav.example.org/a/../','https://dav.example.org/?x',host+'legado/bookProgress/']) {
    assert.throws(()=>davLocation(base,'legado'))
  }
})
test('automatic phone auth uses one anonymous shelf call and recognizes both challenge conventions',async t=>{
  const origin='http://192.168.1.20:1122'
  let response
  const mock=t.mock.method(globalThis,'fetch',async (url,init)=>{
    assert.equal(url,origin+'/getBookshelf')
    assert.equal(init.credentials,'omit')
    assert.equal(init.redirect,'error')
    assert.ok(!init.headers.has('X-Legado-Token') && !init.headers.has('Authorization'))
    return response
  })
  const cases=[
    [Response.json({isSuccess:true,data:[]}),'none'],
    [Response.json({isSuccess:true,data:[{name:'访问令牌'}]}),'none'],
    [Response.json({errorMsg:'没有访问令牌'},{status:401}),'legado'],
    [Response.json({isSuccess:false,errorMsg:'访问令牌无效'}),'legado'],
    [new Response('X-Legado-Token required',{status:403}),'legado'],
    [new Response(null,{status:401,headers:{'WWW-Authenticate':'Bearer realm="test"'}}),'bearer'],
    [Response.json({isSuccess:false,errorMsg:'invalid or missing token'}),'bearer'],
    [new Response('Invalid or missing token',{status:403}),'bearer']
  ]
  for(const [r,method] of cases) {
    response=r
    assert.equal(await detectPhoneAuth(origin),method)
  }
  for(const r of [new Response(null,{status:401}),new Response('Denied',{status:403}),Response.json({isSuccess:true,data:{}}),new Response('<html>')]) {
    response=r
    await assert.rejects(detectPhoneAuth(origin))
  }
  await assert.rejects(detectPhoneAuth('https://example.org'))
  assert.equal(mock.mock.callCount(),cases.length+4)
})
test('manual phone configuration sends only the selected header',async t=>{
  const origin='http://192.168.1.20:1122'
  const access=crypto.randomUUID()
  for(const auth of ['legado','bearer','none']) {
    const call=t.mock.method(globalThis,'fetch',async (url,init)=>{
      assert.equal(url,origin+'/getBookshelf')
      assert.ok(init.headers.get('X-Legado-Token')===(auth==='legado'?access:null))
      assert.ok(init.headers.get('Authorization')===(auth==='bearer'?'Bearer '+access:null))
      return Response.json({isSuccess:true,data:[]})
    })
    await phoneGet({origin,auth,access:auth==='none'?'':access},'shelf')
    assert.equal(call.mock.callCount(),1)
    call.mock.restore()
  }
})
test('encrypted settings, fresh nonces, incorrect passphrase and damaged records',async()=>{
  const phrase=crypto.randomUUID()
  const cfg={minutes:15,phone:{origin:'http://192.168.1.10:1122',auth:'legado',access:crypto.randomUUID()},
    dav:{root:'https://dav.example.org/dav/books/bookProgress/',user:crypto.randomUUID(),pass:crypto.randomUUID()}}
  await assert.rejects(protect(cfg,' '),/12/)
  const first=await protect(cfg,phrase)
  const second=await protect(cfg,phrase)
  for(const key of ['salt','iv','data']) assert.ok(JSON.parse(first)[key]!==JSON.parse(second)[key])
  for(const item of [phrase,cfg.phone.origin,cfg.phone.access,...Object.values(cfg.dav)]) assert.ok(!first.includes(item))
  assert.ok(JSON.stringify(await restore(first,phrase))===JSON.stringify(cfg))
  await assert.rejects(restore(first,crypto.randomUUID()),/解锁失败/)
  const damaged=JSON.parse(first)
  damaged.data=JSON.parse(second).data
  await assert.rejects(restore(JSON.stringify(damaged),phrase),/解锁失败/)
  for(const raw of [null,'','{}','[]','x'.repeat(50000)]) await assert.rejects(restore(raw,phrase),/密文/)
  assert.throws(()=>normalize({...cfg,dav:{...cfg.dav,root:'http://dav.example.org/bookProgress/'}}))
})
test('exact browser origin and top-level path',()=>{
  const sender = {url:page+'/shelf',origin:page,frameId:0}
  assert.ok(trusted(sender))
  const local='http://localhost:5173'
  for(const origin of [page,local]) {
    for(const path of ['/shelf?lang=en','/book/bk_txt_123/']) assert.ok(trusted({...sender,origin,url:origin+path}))
    for(const path of ['/','/book/bk_epub_123','/shelf/other']) assert.ok(!trusted({...sender,origin,url:origin+path}))
  }
  assert.ok(!trusted({...sender,origin:local}))
  for(const origin of ['http://localhost:5174','http://localhost.example.org:5173','http://127.0.0.2:5173','https://localhost:5173'])
    assert.ok(!trusted({...sender,origin,url:origin+'/shelf'}))
  for (const overrides of [{frameId:1},{url:page+'/x'},{origin:page+':1'},{url:page+'.example.org/'},{id:'abc'},{url:page+'/?prompt=1'},{origin:undefined}]) {
    assert.ok(!trusted({...sender,...overrides}))
  }
})
test('phone is a literal private IPv4; path and host permission scope',()=>{
  for (const host of ['10.1.2.3','192.168.100.2','172.16.0.1','172.31.255.254']) {
    const raw = 'http://' + host + ':1122'
    assert.equal(phoneOrigin(raw+'/'),raw)
    assert.equal(permission(raw),'http://'+host+'/*')
  }
  for (const raw of ['https://localhost','http://127.0.0.1','http://169.254.1.2','http://172.32.0.1','http://192.168.1.3:1122/x',
    'http://192.168.1.2.evil.example','http://10.1.2.3@10.1.2.3','http://10.1.2.3?x','http://192.168.1.3:0','file:///tmp',
    'http://0xa.1.2.3','http://10.0.0.100:22/#','http://10.2.0.5/../']) assert.throws(()=>phoneOrigin(raw),undefined,raw)
})
test('only HTTPS with complete bookProgress path; reject ambiguous paths',()=>{
  const host = 'https://dav.example.org'
  assert.equal(davRoot(host + '/dav/中文/bookProgress'), host + '/dav/'+encodeURIComponent('中文')+'/bookProgress/')
  assert.equal(davRoot(host + '/bookProgress/'),host+'/bookProgress/')
  for (const path of ['/dav/bookProgress/?debug','/bookProgress/file.json','/dav/../bookProgress','/dav/%2e%2e/bookProgress',
    '/dav/%252e%252e/bookProgress','/%2f/bookProgress','/dav//bookProgress','/bookProgress//','/dav#x','/dav']) {
    assert.throws(()=>davRoot(host+path),undefined,path)
  }
  for (const raw of ['http://dav.example.org/bookProgress/','https://a@dav.example.org/bookProgress/']) assert.throws(()=>davRoot(raw))
  assert.equal(progressFile({name:'书/名',author:'A?B'}),encodeURIComponent('书_名_A_B')+'.json')
  assert.throws(()=>progressFile({name:'%2f',author:''}))
})
test('TXT filter, data minimization and scope',()=>{
  assert.ok(isTxt(meta))
  assert.ok(isTxt({...meta,type:0,origin:'loc_book'}))
  assert.ok(!isTxt({...meta,originName:'test.epub'}))
  assert.ok(!isTxt({...meta,type:1}))
  assert.deepEqual(Object.keys(point).sort(),['author','durChapterIndex','durChapterPos','durChapterTime','durChapterTitle','name'])
  assert.equal(catalog(dir,meta.bookUrl).length,5000)
  assert.throws(()=>catalog([{index:0,title:'序',bookUrl:'other'}],meta.bookUrl))
  assert.throws(()=>catalog(dir.slice(1),meta.bookUrl))
  assert.throws(()=>chapter('获取本地书籍内容失败'))
  assert.throws(()=>progress({...meta,author:'other'},book))
  for(const pos of [-1,0.3, 2147483648, null, '3']) assert.throws(()=>progress({...meta,durChapterPos:pos},book))
})
test('isolated read/write only, no redirects, no accidental retry', async t=>{
  let item
  const calls = []
  const stub=t.mock.method(globalThis,'fetch',async (url,init)=>{
    calls.push(url)
    assert.equal(init.credentials,'omit')
    assert.equal(init.redirect,'error')
    assert.equal(init.cache,'no-store')
    if(init.method==='PUT'){
      assert.equal(init.headers.get('if-none-match'),null)
      item = JSON.parse(init.body)
      return new Response(null,{status:201})
    }
    return Response.json(item)
  })
  const file=progressFile(book)
  await saveDav(sandbox.dav,point,{value:null})
  assert.deepEqual((await readDav(sandbox.dav,book)).value,point)
  assert.deepEqual(calls,[sandbox.dav.root+file,sandbox.dav.root+file])
  stub.mock.mockImplementation(async ()=>new Response(null,{status:412}))
  await assert.rejects(saveDav(sandbox.dav,point,{value:point,etag:'"v1"'}),/HTTP 412/)
  await assert.rejects(saveDav(sandbox.dav,point,{value:point,etag:'W/"weak"'},false),/ETag/)
  assert.equal(stub.mock.callCount(),3)
  stub.mock.mockImplementation(async ()=>Response.json({...point,author:'A'}))
  await assert.rejects(readDav(sandbox.dav,book),/身份/)
  stub.mock.mockImplementation(async ()=>new Response('a'.repeat(1025)))
  await assert.rejects(request(sandbox.dav.root,{},1024),/大小限制/)
  stub.mock.mockImplementation(async ()=>new Response(null,{status:401}))
  await assert.rejects(readDav(sandbox.dav,book),/访问被拒绝/)
  assert.ok(!safeError(new Error('diagnostic')).includes('diagnostic'))
})
test('default DAV writes ignore dates, tags and file existence without retrying',async t=>{
  let metadata={},reject=false
  const writes=[]
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    assert.equal(url,sandbox.dav.root+progressFile(book))
    if(init.method!=='PUT') return Response.json(point,{headers:metadata})
    writes.push([...init.headers.keys()].filter(k=>k.startsWith('if-')))
    return new Response(null,{status:reject?412:204})
  })
  for(const headers of [{},{ETag:'W/"weak"'},{ETag:'"strong"'},{ETag:'unquoted'},
    {'Last-Modified':'Sun, 06 Nov 1994 08:49:37 GMT'}]) {
    metadata=headers
    await saveDav(sandbox.dav,point,await readDav(sandbox.dav,book))
  }
  await saveDav(sandbox.dav,point,{value:null})
  reject=true
  await assert.rejects(saveDav(sandbox.dav,point,{value:point}),/HTTP 412/)
  assert.deepEqual(writes,Array.from({length:7},()=>[]))
})
test('optional strict updates require a strong version and never use dates or wildcard checks',async t=>{
  const writes=[]
  t.mock.method(globalThis,'fetch',async (_,init)=>{
    writes.push([init.headers.get('If-Match'),init.headers.get('If-Unmodified-Since'),init.headers.get('If-None-Match')])
    return new Response(null,{status:204})
  })
  for(const etag of [undefined,'W/"weak"','unquoted','"x", "y"','"invalid space"'])
    await assert.rejects(saveDav(sandbox.dav,point,{value:point,etag},false),/ETag/)
  await saveDav(sandbox.dav,point,{value:point,etag:'"strong"'},false)
  await saveDav(sandbox.dav,point,{value:null},false)
  assert.deepEqual(writes,[['"strong"',null,null],[null,null,null]])
})
test('phone uses a fixed endpoint and encoded book identifier',async t=>{
  const mock=t.mock.method(globalThis,'fetch',async ()=>Response.json({isSuccess:true,data:'章节正文'}))
  const url = 'local://book/中文?index=4&evil=1'
  assert.equal(await phoneGet(sandbox.phone,'chapter',url,768),'章节正文')
  const endpoint=new URL(mock.mock.calls[0].arguments[0])
  assert.equal(endpoint.origin,sandbox.phone.origin)
  assert.equal(endpoint.pathname,'/getBookContent')
  assert.deepEqual([...endpoint.searchParams],[['url',url],['index','768']])
})
