import test from 'node:test'
import assert from 'node:assert/strict'
import { mockBook } from './samples.mjs'
import { page } from '../extension/lib/model.js'

test('session scope, LAN preference, DAV fallback, race checks and idle deadline', async t => {
  let external, alarm, put=0, post=0, reads=0, offline=false, uncertain=false, granted=true
  let data={},readerOrigin
  const session={
    get:async k=>Object.fromEntries([k].flat().map(key=>[key,data[key]])),
    set:async v=>Object.assign(data,v), clear:async()=>{data={}}
  }
  const nop={addListener:()=>{}}
  const {meta,dir,content,dav}=mockBook()[0]
  let saved=dav
  let strong=true, revokeDuringRead=false, badReadback=false
  globalThis.chrome={
    runtime:{getURL:v=>v,getManifest:()=>({version:'0.5.1'}),onMessage:nop,onMessageExternal:{addListener:fn=>external=fn}},
    action:{onClicked:nop},storage:{session,local:{get:async()=>({readerOrigin})},onChanged:nop},i18n:{getUILanguage:()=>'en'},
    permissions:{contains:async()=>granted,onRemoved:nop},
    alarms:{create:()=>{},onAlarm:{addListener:fn=>alarm=fn}}
  }
  if(!navigator.locks) Object.defineProperty(navigator,'locks',{value:{request:async(_,fn)=>fn()}})
  const phone={origin:'http://192.168.1.20:1122',auth:'none',access:''}
  const config={root:'https://dav.example.org/bookProgress/',user:crypto.randomUUID(),pass:crypto.randomUUID()}
  function activate(){
    data={connection:{phone,dav:config,minutes:15,generation:crypto.randomUUID()},until:Date.now()+10000,readerAccess:true}
  }
  const sender={url:page+'/shelf',origin:page,frameId:0}
  const call=(action,args={})=>new Promise(reply=>external({action,v:1,...args},sender,reply))
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    assert.equal(init.credentials,'omit')
    assert.equal(init.redirect,'error')
    if(url.startsWith(config.root)) {
      if(init.method==='PUT'){
        assert.equal(init.headers.get('If-Match'),strong?'"prior"':null)
        put++
        saved=JSON.parse(init.body)
        if(badReadback) saved.durChapterPos++
        return new Response(null,{status:204})
      }
      reads++
      if(revokeDuringRead) data.davCompatibility=false
      return Response.json(saved,{headers:strong?{ETag:'"prior"'}:{}})
    }
    assert.ok(url.startsWith(phone.origin))
    if(offline) throw Error()
    const {pathname}=new URL(url)
    if(pathname==='/saveBookProgress') {
      post++
      if(uncertain) throw Error()
      const v=JSON.parse(init.body)
      assert.equal(v.url,meta.bookUrl)
      Object.assign(meta,v)
    }
    return Response.json({isSuccess:true,data:pathname==='/getBookshelf'?[meta]:
      pathname==='/getChapterList'?dir:content(768)})
  })
  await import('../extension/lib/worker.js')
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal((await call('getStatus')).ok,false)
  activate()
  const until=data.until
  data.readerAccess=false
  assert.equal((await call('listPhoneBooks')).ok,false)
  data.readerAccess=true
  assert.deepEqual((await call('getStatus')).data,{version:1,extensionVersion:'0.5.1',dav:true,phone:true,writable:false})
  const other='http://localhost:5173'
  const otherCall=()=>new Promise(resolve=>external({action:'getStatus',v:1},{url:other+'/shelf',origin:other,frameId:0},resolve))
  assert.equal((await otherCall()).ok,false)
  readerOrigin=other
  assert.equal((await otherCall()).ok,true)
  assert.equal((await call('listPhoneBooks')).ok,false)
  readerOrigin=page
  assert.equal(data.until,until)
  for(const action of ['testWrite','probe','lookup','previewPosition','fetch']) assert.equal((await call(action)).ok,false)
  assert.equal((await call('listPhoneBooks',{url:'x'})).ok,false)
  const [book]=(await call('listPhoneBooks')).data
  assert.ok(!book.url && !book.bookUrl && book.key.length===64)
  assert.ok(data.until>until)
  assert.equal((await call('getChapters',{key:book.key})).data.length,820)
  assert.equal((await call('getChapter',{key:book.key,index:768})).data.body,content(768))
  const read=async()=> (await call('readProgress',{book,source:'auto'})).data
  const p=await read()
  assert.equal(p.source,'phone')
  const write=(s,extra={})=>call('writeProgress',{book,source:s.source,expected:s.value,value:{...s.value,durChapterPos:s.value.durChapterPos+1},...extra})
  assert.equal((await write(p)).ok,false)
  data.writable=true
  assert.equal((await write(p)).ok,true)
  assert.equal((await write(p)).ok,false)
  assert.equal(post,1)
  assert.equal(reads,0)
  uncertain=true
  assert.equal((await write(await read())).ok,false)
  assert.equal(put,0)
  assert.equal(reads,0)
  offline=true
  const d=await read()
  assert.equal(d.source,'dav')
  assert.equal((await write(d)).ok,true)
  assert.equal((await write(d)).ok,false)
  assert.equal(put,1)
  strong=false
  const weak=await read()
  assert.deepEqual(Object.keys(weak).sort(),['source','value'])
  assert.match((await write(weak)).error,/ETag/)
  assert.equal((await write(weak,{davCompatibility:true})).ok,false)
  data.davCompatibility=true
  revokeDuringRead=true
  assert.match((await write(weak)).error,/ETag/)
  assert.equal(put,1)
  revokeDuringRead=false
  data.davCompatibility=true
  saved={...saved,durChapterTime:saved.durChapterTime+1}
  assert.equal((await write(weak)).ok,true)
  assert.equal(put,2)
  badReadback=true
  assert.equal((await write(await read())).ok,false)
  assert.equal(put,3)
  data.until=Date.now()-1
  assert.equal((await call('getStatus')).ok,false)
  assert.equal(Object.keys(data).length,0)
  activate()
  data.until=1
  alarm({name:'lock'})
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(Object.keys(data).length,0)
  activate()
  granted=false
  assert.equal((await call('listPhoneBooks')).ok,false)
  assert.equal(Object.keys(data).length,0)
})

test('compatibility applies to all books, including new files, without ignoring a changed cursor',async t=>{
  const {meta,dav}=mockBook()[0]
  const one={name:meta.name,author:meta.author}
  const two={...one,author:'Another author'}
  const root='https://dav.example.org/bookProgress/'
  let current=dav
  let mode='reject'
  let handler
  const writes=[]
  const data={
    until:Date.now()+60000,readerAccess:true,writable:true,davCompatibility:true,
    connection:{generation:crypto.randomUUID(),minutes:15,dav:{root,user:crypto.randomUUID(),pass:crypto.randomUUID()}}
  }
  const nop={addListener:()=>{}}
  globalThis.chrome={
    runtime:{getURL:v=>v,onMessage:nop,onMessageExternal:{addListener:fn=>handler=fn}},
    action:{onClicked:nop},storage:{local:{get:async()=>({})},session:{
      get:async keys=>structuredClone(Object.fromEntries([keys].flat().map(k=>[k,data[k]]))),
      set:async changes=>Object.assign(data,changes),clear:async()=>{}
    },onChanged:nop},i18n:{getUILanguage:()=>'zh-CN'},
    permissions:{contains:async()=>true,onRemoved:nop},alarms:{create:()=>{},onAlarm:nop}
  }
  if(!navigator.locks) Object.defineProperty(navigator,'locks',{value:{request:async(_,fn)=>fn()}})
  const authorUrl=encodeURIComponent(two.author)
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    assert.ok(url.startsWith(root))
    const book=url.includes(authorUrl)?two:one
    if(init.method!=='PUT') {
      if(mode==='revoke') data.writable=false
      return current?Response.json({...current,...book},{headers:{ETag:'"strong"',
        'Last-Modified':'Sun, 06 Nov 1994 08:49:37 GMT'}}):new Response(null,{status:404})
    }
    writes.push([...init.headers.keys()].filter(key=>key.startsWith('if-')))
    if(mode==='reject') return new Response(null,{status:412})
    current=JSON.parse(init.body)
    return new Response(null,{status:204})
  })
  await import('../extension/lib/worker.js?content')
  function write(book,expected) {
    const value={...dav,...book,durChapterPos:93}
    const msg={v:1,action:'writeProgress',source:'dav',book,expected,value}
    return new Promise(resolve=>handler(msg,{url:page+'/shelf',origin:page,frameId:0},resolve))
  }
  assert.match((await write(one,dav)).error,/HTTP 412/)
  assert.equal(writes.length,1)
  mode='success'
  current=null
  assert.equal((await write(one,null)).ok,true)
  current=null
  assert.equal((await write(two,{...dav,...two})).ok,true)
  current={...dav,durChapterTime:dav.durChapterTime+50}
  assert.equal((await write(one,dav)).ok,true)
  assert.ok(current.durChapterTime>dav.durChapterTime+50)
  assert.match((await write(one,dav)).error,/写回前发现远端进度已变化/)
  assert.equal((await write(one,null)).ok,false)
  mode='revoke'
  assert.equal((await write(one,current)).ok,false)
  assert.deepEqual(writes,[[],[],[],[]])
})
