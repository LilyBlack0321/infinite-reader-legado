import { Problem, check, trusted, safeError, chapter, catalog, identity, isTxt, progress,
  type Identity, type Entry, type Point } from './model.js'
import { phoneGet, readDav, saveDav, savePhone, Offline } from './transport.js'
import { automaticSession, pauseDevice, permitted, selectedReader, type State } from './connection.js'
import { translate } from './language.js'

type Link = Identity & {key?:string}
type Snapshot = {source:'phone'|'dav'; value:Point|null; url?:string; etag?:string}
const cache = new Map<string,Entry[]>()
const options = chrome.runtime.getURL('options.html')
const locked='请先在扩展设置中启用本次连接并授予访问权限。'
const changed='写回前发现远端进度已变化，未提交写入。请重新核对进度。'
const mutex=<T>(fn:()=>Promise<T>)=>navigator.locks.request('ir-connections',fn)
// Call under the connection lock so a settings change cannot split a session read.
async function readState(touch=false,external=false,requireWrite=false,resume=true) {
  let session=await chrome.storage.session.get(['connection','until','readerAccess','writable','davCompatibility'])
  if(!session.connection && resume) session=await automaticSession() ?? session
  const cfg=session.connection as State|undefined
  const until=Number(session.until)
  if (!cfg || (!cfg.device && !(until>Date.now())) || !cfg.minutes || !await permitted(cfg)) {
    if(cfg?.device) await pauseDevice()
    if(cfg) await chrome.storage.session.clear()
    throw new Problem(locked)
  }
  if(external) check(session.readerAccess===true,'请在扩展设置中允许本地书架读取。')
  if(requireWrite) check(session.writable===true,'请在扩展设置中允许写入进度。')
  if(!cfg.device) {
    const when=touch?Date.now()+cfg.minutes*60000:until
    if(touch) await chrome.storage.session.set({until:when})
    chrome.alarms.create('lock',{when})
  }
  const davCompatibility=!!cfg.dav && session.davCompatibility===true
  return {...cfg,readerAccess:session.readerAccess===true,writable:session.writable===true,davCompatibility}
}
function state(touch=false,external=false,requireWrite=false) {
  return mutex(()=>readState(touch,external,requireWrite))
}
async function unchanged(cfg:State,external=true,requireWrite=false) {
  const current=await state(false,external,requireWrite)
  check(current.generation===cfg.generation,'连接已更换，请刷新书架。')
  return current
}
async function shelf(cfg:State,timeout?:number) {
  check(cfg.phone,'未启用手机连接。')
  const rows:any[]=await phoneGet(cfg.phone,'shelf',undefined,undefined,timeout)
  const books=rows.filter(isTxt)
  check(books.length<=5000,'书架超过 5000 本 TXT。')
  return books
}
async function keyFor(url:string) {
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(url))
  return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')
}
async function list(cfg:State) {
  const books=await shelf(cfg)
  const links:Record<string,string>={}
  const result=await Promise.all(books.map(async b=>{
    const key=await keyFor(b.bookUrl)
    links[key]=b.bookUrl
    return {...identity(b),key,count:Number.isSafeInteger(b.totalChapterNum)?b.totalChapterNum:null}
  }))
  await unchanged(cfg)
  await mutex(async()=>{
    check(((await chrome.storage.session.get('connection')).connection as State)?.generation===cfg.generation,locked)
    await chrome.storage.session.set({['books:'+cfg.generation]:links})
  })
  cache.clear()
  return result
}
async function contents(cfg:State,key:string,index?:number) {
  check(cfg.phone && typeof key==='string' && /^[a-f0-9]{64}$/.test(key),'请先选择已授权的手机书籍。')
  const id='books:'+cfg.generation
  const url=((await chrome.storage.session.get(id))[id] as Record<string,string>|undefined)?.[key]
  check(url,'书架已刷新，请重新选择书籍。')
  const cacheKey=cfg.generation+key
  let entries=cache.get(cacheKey)
  if(!entries) {
    entries=catalog(await phoneGet(cfg.phone,'toc',url),url)
    await unchanged(cfg)
    if(cache.size>=4) cache.delete(cache.keys().next().value!)
    cache.set(cacheKey,entries)
  }
  if(index===undefined) return entries
  check(Number.isSafeInteger(index) && entries[index]?.index===index,'章节超出手机目录，请核对目录版本。')
  return {...entries[index],body:chapter(await phoneGet(cfg.phone,'chapter',url,index))}
}
// Only a connectivity failure before a write may select a different transport.
async function read(cfg:State,book:Link,source:unknown):Promise<Snapshot> {
  check(source==='phone'||source==='dav'||source==='auto','无效的进度来源。')
  if(source==='phone'||(source==='auto' && cfg.phone && book.key)) {
    let books:any[]|undefined
    try { books=await shelf(cfg,3500) }
    catch(e) { if(!(e instanceof Offline) || source!=='auto' || !cfg.dav) throw e }
    if(books) {
      const rows=books.filter(b=>b.name===book.name && (b.author??'')===book.author)
      check(rows.length===1 && book.key===await keyFor(rows[0].bookUrl),'手机书籍已变动或有同名副本，请重新关联。')
      return {source:'phone',value:progress(rows[0],book),url:rows[0].bookUrl}
    }
  }
  check(cfg.dav,'未启用 WebDAV。')
  return {source:'dav',...await readDav(cfg.dav,book)}
}
const view=({source,value}:Snapshot)=>({source,value})
type Active = Awaited<ReturnType<typeof state>>
function samePosition(a:Point,b:Point) {
  return a.durChapterTitle===b.durChapterTitle && a.durChapterIndex===b.durChapterIndex &&
    a.durChapterPos===b.durChapterPos
}
async function write(cfg:Active,book:Link,msg:any) {
  check(msg.source==='phone'||msg.source==='dav','无效的进度来源。')
  const before=msg.expected===null?null:progress(msg.expected,book)
  const next=progress(msg.value,book)
  check(next.durChapterTitle && next.durChapterTime>0,'阅读进度格式不兼容。')
  return navigator.locks.request('ir-write', async()=>{
    const initial=await unchanged(cfg,true,true)
    const old=await read(cfg,book,msg.source)
    if(old.source==='dav') {
      // A missing file can be created directly. A newly arrived or changed
      // reading position still needs review, even with compatibility on.
      if(old.value) {
        check(before && samePosition(old.value,before),changed)
        next.durChapterTime=Math.max(next.durChapterTime,old.value.durChapterTime+1)
        check(Number.isSafeInteger(next.durChapterTime),'阅读进度格式不兼容。')
      }
    } else if(JSON.stringify(old.value)!==JSON.stringify(before)) {
      if(old.value && before && samePosition(old.value,before))
        throw new Problem('远端位置相同，但同步时间已更新。未提交写入，请重新核对进度。')
      throw new Problem(changed)
    }
    const latest=await unchanged(cfg,true,true)
    if(old.source==='phone') await savePhone(cfg.phone!,old.url!,next)
    else await saveDav(cfg.dav!,next,old,cfg.davCompatibility && initial.davCompatibility && latest.davCompatibility)
    const saved=await read(cfg,book,old.source)
    check(saved.value?.durChapterIndex===next.durChapterIndex && saved.value.durChapterPos===next.durChapterPos &&
      (old.source==='phone'||saved.value.durChapterTitle===next.durChapterTitle),
      '写入后无法核实进度，请重新读取。')
    return view(saved)
  })
}
const schema:Record<string,string[]>={
  getStatus:[],listPhoneBooks:[],getChapters:['key'],getChapter:['key','index'],
  readProgress:['book','source'],writeProgress:['book','source','expected','value']
}
async function handle(msg:any,origin?:string) {
  const internal=origin===undefined
  check(msg && typeof msg.action==='string' && msg.v===1,'不支持的协议版本。')
  const fields=schema[msg.action]
  check(internal ? ['getStatus','lookup'].includes(msg.action) :
    Array.isArray(fields) && Object.keys(msg).every(k=>['v','action','lang',...fields].includes(k)),
    '不支持的操作或参数。')
  const cfg=await mutex(async()=>{
    // Check the selected origin before resuming a saved connection.
    if(!internal) check(origin===await selectedReader(),'请在扩展设置中选择与当前书架一致的地址。')
    return readState(msg.action!=='getStatus',!internal,msg.action==='writeProgress')
  })
  let result
  switch(msg.action) {
    case 'getStatus': {
      const status={version:1,extensionVersion:chrome.runtime.getManifest().version,
        phone:!!cfg.phone,dav:!!cfg.dav,writable:cfg.writable}
      return internal?{...status,generation:cfg.generation,directory:cfg.dav?.root,base:cfg.dav?.base,
        readerAccess:cfg.readerAccess,davCompatibility:cfg.davCompatibility,
        fromVault:cfg.fromVault,device:!!cfg.device,minutes:cfg.minutes}:status
    }
    case 'lookup':
      check(cfg.dav && cfg.generation===msg.generation,locked)
      result=(await readDav(cfg.dav,identity(msg))).value
      check(result,'未找到文件或接口，请核对目录、书名和作者。')
      break
    case 'listPhoneBooks': result=await list(cfg); break
    case 'getChapters': result=await contents(cfg,msg.key); break
    case 'getChapter':
      check(Number.isSafeInteger(msg.index),'章节超出手机目录，请核对目录版本。')
      result=await contents(cfg,msg.key,msg.index)
      break
    default: {
      const book={...identity(msg.book),key:msg.book.key}
      check(book.key===undefined || typeof book.key==='string' && /^[a-f0-9]{64}$/.test(book.key),'请先选择已授权的手机书籍。')
      result=msg.action==='readProgress'?view(await read(cfg,book,msg.source)):await write(cfg,book,msg)
    }
  }
  await unchanged(cfg,!internal)
  return result
}
function listener(external:boolean):chrome.runtime.Listener {
  return (msg:any,sender,reply)=>{
    const error=(message:string)=>reply({ok:false,error:translate(message,msg?.lang)})
    if(external?!trusted(sender):sender.id!==chrome.runtime.id||sender.frameId!==0||sender.url!==options) {
      error('此页面未获授权。')
      return false
    }
    handle(msg,external?sender.origin:undefined).then(data=>reply({ok:true,data}),e=>error(safeError(e)))
    return true
  }
}
chrome.runtime.onMessageExternal.addListener(listener(true))
chrome.runtime.onMessage.addListener(listener(false))
chrome.storage.onChanged.addListener((changes,area)=>{
  if(area==='session' && (changes.connection || changes.readerAccess)) cache.clear()
})
chrome.action.onClicked.addListener(()=>{void chrome.runtime.openOptionsPage()})
// Alarms and MV3 worker wakeups must not unlock a device or load its key.
const expire=()=>{void mutex(()=>readState(false,false,false,false)).catch(()=>{})}
chrome.alarms.onAlarm.addListener(alarm=>{if(alarm.name==='lock') expire()})
chrome.permissions.onRemoved.addListener(expire)
expire()
