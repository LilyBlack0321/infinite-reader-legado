import {check,Problem,safeError,permission,phoneOrigin,davLocation,davFields,readerOrigin} from './model.js'
import {normalize,detectPhoneAuth,type Settings,type PhoneAuth} from './transport.js'
import {protect,restore,validPhrase,deviceId,rememberDevice,restoreDevice,forgetDevice} from './vault.js'
import {accessFor,activate,defaults,hosts,pauseDevice,permitted,preferences,saved,selectedReader,type State} from './connection.js'

import {translate as t,localizePage} from './language.js'
localizePage()
const field=(id:string)=>document.getElementById(id) as HTMLInputElement
const button=(id:string)=>document.getElementById(id) as HTMLButtonElement
const visible=(id:string,yes:boolean)=>{field(id).hidden=!yes}
function show(id:string,text:string,error=false) {
  field(id).textContent=text
  field(id).classList.toggle('error',error)
}
const notice=(value:string,error=false)=>show('notice',value,error)
const storage=chrome.storage
let writing=false
const exclusive=<T>(run:()=>Promise<T>)=>navigator.locks.request('ir-connections',async()=>{
  writing=true
  try { return await run() } finally { writing=false }
})
const open=document.getElementById('open') as HTMLAnchorElement
show('version',chrome.runtime.getManifest().version)
field('extensionId').value=chrome.runtime.id
let copyTimer=0
button('copyId').onclick=async()=>{
  clearTimeout(copyTimer)
  try {
    await navigator.clipboard.writeText(chrome.runtime.id)
    show('copyId',t('已复制'))
  } catch {
    field('extensionId').select()
    show('copyId',t('请手动复制'))
  }
  copyTimer=window.setTimeout(()=>show('copyId',t('复制 ID')),2200)
}
let generation=''
let known:unknown
let busy=false
let editing=false
let missing:string[]=[]
let cycle=0
let revision=0
let detected:{origin:string;auth:PhoneAuth}|undefined
let checking=false
let activePath:{server:string;folder:string}|undefined
const deviceHint=field('deviceHint').textContent!

function serverRoot() {
  return davLocation(field('server').value,field('folder').value)
}
function previewPath() {
  try { show('pathHint',t('进度目录　')+decodeURI(serverRoot())) }
  catch(e) { show('pathHint',t(safeError(e)),true) }
}
function phoneAddress() {
  const raw=field('phone').value.trim()
  return phoneOrigin(raw.includes('://')?raw:'http://'+raw)
}
function phoneMethod():PhoneAuth|undefined {
  const selected=field('method').value
  return selected==='auto'?detected?.auth:selected as PhoneAuth
}
function updatePhone() {
  const auto=field('method').value==='auto'
  const method=phoneMethod()
  visible('detect',auto)
  visible('accessLabel',!!method && method!=='none')
  button('detect').disabled=checking || !field('phone').value.trim()
  if(checking) { show('phoneHint',t('正在匿名检查手机书架接口…'));return }
  const prefix=auto?t('已识别 · '):t('手动选择 · ')
  show('phoneHint',!method?t('启用时先匿名读取书架，根据手机响应识别验证方式。'):
    method==='none'?prefix+t('无需验证，不发送访问令牌。'):
    method==='legado'?prefix+t('X-Legado-Token，请填写手机上的访问令牌。'):
    prefix+t('Bearer，请填写手机 Web 服务令牌，无需添加 Bearer 前缀。'))
}
function resetPhone() {
  detected=undefined
  empty('access')
  updatePhone()
}
field('phone').oninput=resetPhone
field('server').oninput=()=>{empty('user','pass');previewPath()}
field('folder').oninput=previewPath

function fields() {
  field('phoneFields').disabled=checking || !field('usePhone').checked
  field('davFields').disabled=!field('useDav').checked
  updatePhone()
  previewPath()
  button('forget').disabled=!field('confirmRemove').checked
  const remember=field('remember').checked
  const device=field('device').checked
  visible('protect',remember)
  visible('idleRow',!device)
  visible('replaceRow',(remember || device) && known!==undefined)
  show('how',device?deviceHint:remember?t('用独立的本地口令保护连接。下次只需输入此口令，遗忘后无法找回。请勿复用网盘密码。'):
    known!==undefined?t('仅临时启用，不覆盖已有密文。'):t('锁定或完全退出浏览器后需要重新填写连接。'))
  button('save').textContent=device?t('授权并记住此设备'):remember?t('授权并加密保存'):t('授权并启用所选服务')
}
function empty(...ids:string[]) { for(const id of ids) field(id).value='' }
function clearInputs() {
  empty('phone','user','pass','access','phrase','newPhrase','repeat','name','author')
  for(const id of ['server','folder']) field(id).value=field(id).defaultValue
  for(const id of ['usePhone','useDav','replace','upgradeReplace','confirmRemove']) field(id).checked=false
  field('temporary').checked=true
  field('method').value='auto'
  detected=undefined
  for(const id of ['remove']) (document.getElementById(id) as HTMLDetailsElement).open=false
  show('result',t('尚未读取。'))
  show('target','')
  missing=[]
  visible('grant',false)
  fields()
}
for (const id of ['usePhone','useDav','method','temporary','remember','device','confirmRemove']) {
  field(id).onchange=()=>{
    if(id==='method' || id==='usePhone') resetPhone()
    if(!field('useDav').checked) empty('user','pass')
    if(!field('remember').checked) empty('newPhrase','repeat')
    if(field(id).name==='mode') field('replace').checked=false
    fields()
  }
}
function settings():Settings {
  const cfg:Settings={minutes:Number(field("minutes").value)}
  if(field('usePhone').checked) {
    const origin=phoneAddress()
    const auth=phoneMethod()
    check(auth && (field('method').value!=='auto' || origin===detected?.origin),t('请先检测当前手机服务。'))
    cfg.phone={origin,auth,access:auth==='none'?'':field('access').value.trim()}
  }
  if(field('useDav').checked) {
    const root=serverRoot()
    const base=field('server').value.trim().replace(/\/+$/,'')
    cfg.dav={root,user:field('user').value.trim(),pass:field('pass').value}
    if(!base.endsWith('/bookProgress')) cfg.dav.base=davLocation(base,'').slice(0,-'bookProgress/'.length)
  }
  return normalize(cfg)
}
async function message(action:string,extra={}) {
  const res=await chrome.runtime.sendMessage({v:1,action,...extra})
  if(!res?.ok) throw new Problem(res?.error||t('请重新加载扩展。'))
  return res.data
}
async function refresh() {
  const order=++revision
  const [state,raw,grants,origin]=await Promise.all([message('getStatus').catch(()=>null),saved(),chrome.permissions.getAll(),selectedReader()])
  if(order!==revision) return
  known=raw
  activePath=undefined
  if(state?.directory?.startsWith('https://')) {
    // Form prefill is optional. An old value must not block reset or locking.
    try { activePath=davFields(state.directory,state.base) } catch { /* leave defaults */ }
  }
  const encrypted=known!==undefined
  const device=!!deviceId(raw)
  generation=state?.generation||''
  const locked=!state && encrypted
  visible('locked',locked && !editing)
  visible('phraseRow',!device)
  show('lockTitle',device?t('自动连接已暂停'):t('解锁已保存的连接'))
  show('lockHint',device?t('恢复后，本地书架可再次访问已保存的服务，无需输入口令。'):t('输入之前设置的本地口令。解锁本身不会访问手机或网盘。'))
  show('unlock',device?t('恢复连接'):t('解锁连接'))
  visible('active',!!state)
  visible('upgrade',!!state && !state.device && !editing)
  visible('upgradeReplaceRow',encrypted && !state?.fromVault)
  visible('lock',!!state)
  visible('setup',editing || (!state && !encrypted))
  visible('cancel',editing)
  visible('change',!editing)
  visible('manage',!!state || encrypted || !!grants.origins?.length)
  visible('remove',encrypted)
  visible('reset',!!state || !!grants.origins?.length)
  visible('davTools',!!state?.dav && !editing)
  open.hidden=!state
  field('readerOrigin').value=origin
  open.href=origin+'/shelf'
  visible('bridge',!!state && !editing)
  field('readerAccess').checked=!!state?.readerAccess
  field('writable').disabled=!state?.readerAccess
  field('writable').checked=!!state?.writable
  visible('compatibilityBox',!!state?.dav && !!state?.writable)
  field('davCompatibility').disabled=!state?.dav || !state?.writable
  field('davCompatibility').checked=!!state?.davCompatibility
  if(state) {
    field('minutes').value=String(state.minutes)
    show('expiry',state.device?t('记住此设备期间不会自动锁定。'):t('空闲自动锁定')+' · '+state.minutes+' '+t('分钟'))
  }
  const label=[state?.phone && t('手机'),state?.dav && 'WebDAV'].filter(Boolean).join(' + ')
  show('status',locked?t('已锁定'):!state?t('尚未启用'):t('已连接扩展'))
  show('summary',label+t(' · 已启用'))
  show('scope',state?.device?t('已记住此设备。重启后自动连接，手动锁定可暂停。'):state?.fromVault?t('已解锁本地加密配置。锁定后可用本地口令重新打开。'):
    encrypted?t('临时连接，原加密配置已保留。'):t('仅本次会话，锁定后清除连接。'))
  show('target',activePath?decodeURI(state.directory):state?.directory||'')
  fields()
  return state
}
function statusNotice(state:{device?:boolean}|null) {
  notice(state?.device?t('已记住此设备。'):state?t('连接已启用。请在离开前锁定。'):deviceId(known)?t('自动连接已暂停'):known!==undefined?t('已有加密配置，输入本地口令即可解锁。'):
    t('只在授权时申请所选主机的权限。'))
}
async function run(fn:()=>Promise<void>) {
  if(busy) return
  busy=true
  const current=cycle
  try { await fn() }
  catch(e) { if(current===cycle) notice(t(safeError(e)),true) }
  finally { busy=false }
}
type SaveChoice={mode:'temporary'|'resume'}|{mode:'phrase';box:string}|{mode:'device';upgrade?:string}
async function enable(turn:number,cfg:Settings,expected:unknown,choice:SaveChoice,checkedPhone=false) {
  const {mode}=choice
  await exclusive(async()=>{
    check(turn===cycle && expected===await saved(),t('保存的配置已变化，请刷新后再试。'))
    let access=mode==='device' && choice.upgrade ? (await currentSession(choice.upgrade)).access : defaults(cfg)
    check(await permitted(cfg),t('主机权限已变化，请重新授权。'))
    const box=mode==='device'?await rememberDevice(cfg):mode==='phrase'?choice.box:undefined
    const device=mode==='resume'?deviceId(expected):deviceId(box)
    check(turn===cycle,t('连接已更换，请刷新书架。'))
    if(box!==undefined) {
      await storage.local.set({vault:box,automatic:device?{id:device,enabled:true,...access}:null})
      check(await saved()===box,t('未能确认保存，请检查扩展存储。'))
      if(!device && deviceId(expected)) await forgetDevice()
    } else if(device) {
      const prior=await preferences()
      if(prior?.id===device) access=accessFor(prior)
      await storage.local.set({automatic:{id:device,enabled:true,...access}})
    } else {
      await pauseDevice()
    }
    await activate(cfg,mode!=='temporary',device,access)
  })
  editing=false
  clearInputs()
  check(await refresh(),t('扩展未就绪，请检查权限。'))
  notice((mode==='device'?t('已记住此设备。'):mode==='phrase'?t('已加密保存。'):mode==='resume'?t('已解锁。'):t('已启用临时连接。'))+
    (checkedPhone?t('已读取手机书架，未访问网盘。'):t('本次未访问手机或网盘。')))
  window.scrollTo(0,0)
}
async function detect(turn:number,requested:string[]) {
  const origin=phoneAddress()
  checking=true
  resetPhone()
  const controls=['usePhone','useDav','save','modes','newPhrase','repeat','replace']
  for(const id of ['phoneFields','davFields',...controls]) field(id).disabled=true
  let error=''
  try {
    check(await chrome.permissions.request({origins:requested}),t('未获得主机权限，未能识别手机服务。'))
    if(turn!==cycle) return
    visible('manage',true)
    visible('reset',true)
    const auth=await detectPhoneAuth(origin)
    if(turn!==cycle || !field('usePhone').checked || origin!==phoneAddress() || field('method').value!=='auto') return
    detected={origin,auth}
    notice(auth==='none'?t('已识别为无需验证。'):t('已识别验证方式。请填写手机访问令牌，再点击授权。'))
    return auth
  } catch(e) {
    error=t(safeError(e))
    throw e
  } finally {
    checking=false
    for(const id of controls) field(id).disabled=false
    fields()
    if(turn===cycle) {
      if(error) show('phoneHint',error,true)
      if(detected && detected.auth!=='none') field('access').focus()
    }
  }
}
button('detect').onclick=()=>void run(async()=>{
  await detect(cycle,[permission(phoneAddress())])
})
function connect() {
  return run(async()=>{
    const turn=cycle
    const auto=field('usePhone').checked && field('method').value==='auto'
    const needCheck=auto && detected?.origin!==phoneAddress()
    // Resolve an unknown method with a single anonymous request. No credentials
    // are sent to find out which header the service accepts.
    if(needCheck) {
      const requested=[permission(phoneAddress())]
      if(field('useDav').checked) requested.push(permission(serverRoot()))
      const found=await detect(turn,[...new Set(requested)])
      if(found!=='none' || turn!==cycle) return
    }
    const cfg=settings()
    const expected=known
    const remember=field('remember').checked
    const device=field('device').checked
    const phrase=field('newPhrase').value
    if(remember) {
      validPhrase(phrase)
      check(phrase===field('repeat').value,t('两次输入的本地口令不一致。'))
    }
    if(remember || device) check(expected===undefined || field('replace').checked,t('请确认是否替换原有加密配置。'))
    const requested=hosts(cfg)
    if(!needCheck && requested.length) check(await chrome.permissions.request({origins:requested}),t('未获得主机权限，未启用新连接。'))
    if(turn!==cycle) return
    empty('user','pass','access','newPhrase','repeat')
    const choice:SaveChoice=remember?{mode:'phrase',box:await protect(cfg,phrase)}:{mode:device?'device':'temporary'}
    await enable(turn,cfg,expected,choice,needCheck)
  })
}
button('save').onclick=()=>void connect()
async function currentSession(expected:string) {
  const session=await storage.session.get(['connection','until','readerAccess','writable','davCompatibility'])
  const cfg=session.connection as State|undefined
  check(cfg && cfg.generation===expected && (cfg.device || Number(session.until)>Date.now()),t('连接已更换，请刷新书架。'))
  return {cfg,access:accessFor(session)}
}
button('keep').onclick=()=>void run(async()=>{
  const turn=cycle,expected=known,current=generation
  const {cfg}=await currentSession(current)
  check(expected===undefined || cfg.fromVault || field('upgradeReplace').checked,t('请确认是否替换原有加密配置。'))
  await enable(turn,normalize(cfg),expected,{mode:'device',upgrade:current})
})
button('unlock').onclick=()=>void run(async()=>{
  const turn=cycle
  const raw=known
  const phrase=field('phrase').value
  empty('phrase')
  const device=!!deviceId(raw)
  const cfg=device?await restoreDevice(raw):await restore(raw,phrase)
  if(turn!==cycle) return
  const requested=hosts(cfg)
  if(requested.length && !await chrome.permissions.contains({origins:requested})) {
    if(turn!==cycle) return
    missing=requested
    visible('grant',true)
    notice(device?t('主机权限已撤销。请重新授权后恢复连接。'):t('之前的主机权限已撤销。请重新授权后再次输入口令。'))
    return
  }
  await enable(turn,cfg,raw,{mode:'resume'})
})
button('grant').onclick=()=>void run(async()=>{
  check(missing.length && await chrome.permissions.request({origins:missing}),t('未获得主机权限，已保存的配置未改动。'))
  missing=[]
  visible('grant',false)
  const device=!!deviceId(known)
  notice(device?t('已重新获得主机权限。请点击恢复连接。'):t('已重新获得主机权限。请输入本地口令解锁。'))
  field(device?'unlock':'phrase').focus()
})
field('phrase').onkeydown=e=>{ if(e.key==='Enter') button('unlock').click() }
for (const id of ['change','cancel']) button(id).onclick=()=>void run(async()=>{
  editing=id==='change'
  clearInputs()
  const state=await refresh()
  if(editing && state?.device) { field('device').checked=true; fields() }
  if(editing && activePath) {
    field('server').value=activePath.server
    field('folder').value=activePath.folder
    previewPath()
  }
  notice(editing?t('请重新填写所有需要启用的服务。启用前，当前连接保持不变。'):t('已取消重新配置。'))
})
async function disconnect(mode:'lock'|'revoke'|'forget') {
  const original=known
  if(mode==='forget' && !field('confirmRemove').checked) return
  ++cycle
  editing=false
  clearInputs()
  try {
    await exclusive(async()=>{
      await pauseDevice()
      await storage.session.clear()
      if(mode==='forget') {
        check(original!==undefined && original===await saved(),t('已保存的配置有变化，未删除。'))
        if(deviceId(original)) await forgetDevice()
        await storage.local.remove(['vault','automatic','readerOrigin'])
      }
      if(mode==='revoke') {
        const {origins}=await chrome.permissions.getAll()
        if(origins?.length) check(await chrome.permissions.remove({origins}),t('已断开，请在扩展管理页检查网站权限。'))
      }
    })
    notice(mode==='revoke'?t('已断开并撤销主机权限。已有密文保留。'):mode==='forget'?t('已锁定并删除本机密文。'):t('连接已锁定，已清空会话和预览。'))
  } catch(e) { notice(t(safeError(e)),true) }
  finally { await refresh() }
}
button('lock').onclick=()=>void disconnect('lock')
button('reset').onclick=()=>void disconnect('revoke')
button('forget').onclick=()=>void disconnect('forget')
button('read').onclick=()=>void run(async()=>{
  const turn=cycle
  show('result',t('正在读取…'))
  try {
    const p=await message('lookup',{generation,name:field('name').value,author:field('author').value})
    if(turn===cycle) show('result',t('已读取')+' · '+p.name+' · '+(p.durChapterTitle||t('目录第 ')+(p.durChapterIndex+1)+t(' 项'))+
      t('　章节索引 ')+p.durChapterIndex+t('　章内位置 ')+p.durChapterPos)
  } catch(e) { if(turn===cycle) show('result',t(safeError(e)),true) }
})
field('readerOrigin').onchange=()=>void run(async()=>{
  const expected=generation
  const origin=readerOrigin(field('readerOrigin').value)
  field('readerOrigin').disabled=true
  try {
    await exclusive(async()=>{
      const {cfg,access}=await currentSession(expected)
      // A different shelf must not inherit a pending request or book list.
      await activate(normalize(cfg),cfg.fromVault,cfg.device,access)
      await storage.local.set({readerOrigin:origin})
    })
    notice(t('已切换允许连接的书架，请在相应书架上检查连接。'))
  } finally { field('readerOrigin').disabled=false; await refresh() }
})
const grants=['readerAccess','writable','davCompatibility']
for(const id of grants) field(id).onchange=()=>void run(async()=>{
  const readerAccess=field('readerAccess').checked
  const writable=id!=='readerAccess' && readerAccess && field('writable').checked
  const davCompatibility=field('davCompatibility').checked
  const expected=generation
  for(const name of grants) field(name).disabled=true
  try {
    await exclusive(async()=>{
      const {cfg,access}=await currentSession(expected)
      if(id!=='readerAccess') check(access.readerAccess,t('请在扩展设置中允许本地书架读取。'))
      if(id==='davCompatibility') check(cfg.dav && access.writable,t('请在扩展设置中允许写入进度。'))
      if(id==='readerAccess') { access.readerAccess=readerAccess; if(!readerAccess) access.writable=false }
      else if(id==='writable') access.writable=writable
      else access.davCompatibility=davCompatibility
      if(cfg.device) await storage.local.set({automatic:{id:cfg.device,enabled:true,...access}})
      await storage.session.set(access)
    })
    if(id==='davCompatibility') notice(davCompatibility?t('已开启兼容写回，仅核对进度内容。'):t('已关闭兼容写回。更新已有进度需要网盘提供强 ETag。'))
    else notice(id==='readerAccess' ? (readerAccess?t('已允许本地书架读取。'):t('已关闭本地书架访问。')) :
      writable?t('已允许本地书架写回进度。'):t('已恢复只读。'))
  } finally { field('readerAccess').disabled=false; await refresh() }
})
storage.onChanged.addListener((changes,area)=>{
  if(writing) return
  if(!(area==='session' && changes.connection || area==='local' && changes.vault)) {
    if(area==='local' && changes.readerOrigin || area==='session' && (changes.readerAccess || changes.writable || changes.davCompatibility)) void refresh()
    return
  }
  ++cycle
  editing=false
  clearInputs()
  void refresh().then(state=>{if(state!==undefined) statusNotice(state)})
})
addEventListener('pagehide',()=>{++cycle;clearInputs()})
addEventListener('pageshow',e=>{if(e.persisted) location.reload()})
async function start() {
  await storage.local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'})
  const state=await refresh()
  if(state!==undefined) statusNotice(state)
}
void start().catch(()=>notice(t('扩展存储未就绪，请检查浏览器版本并重新加载扩展。'),true))
