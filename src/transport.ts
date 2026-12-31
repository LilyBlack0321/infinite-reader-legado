import { Problem, check, phoneOrigin, davRoot, progress, progressFile, type Identity, type Point } from './model.js'

export type Phone = {origin: string; auth: 'none' | 'legado' | 'bearer'; access: string}
export type Dav = {root: string; user: string; pass: string; base?:string}
export type Settings = {phone?: Phone; dav?: Dav; minutes?: number}
export function origins(cfg:Settings) {
  return [cfg.phone?.origin, cfg.dav?.root].filter((v): v is string => !!v)
}
export function normalize(data:Settings):Settings {
  check(data && typeof data==='object','连接配置无效。')
  const cfg:Settings={minutes:[5,15,30,60].includes(data.minutes!) ? data.minutes : 15}
  if(data.phone) {
    const {origin,auth,access}=data.phone
    check(['none','legado','bearer'].includes(auth) && typeof access==='string' &&
      (auth==='none' ? access==='' : /^[\x20-\x7e]{1,1024}$/.test(access) && access.trim()), '请检查手机验证方式和访问令牌。')
    cfg.phone={origin:phoneOrigin(origin),auth,access}
  }
  if(data.dav) {
    const {root,user,pass}=data.dav
    check(typeof user==='string' && user.trim() && /^[^:\r\n]{1,512}$/.test(user) &&
      typeof pass==='string' && /^[^\r\n]{1,1024}$/.test(pass),'请填写网盘账号和应用密码。')
    cfg.dav={root:davRoot(root),user,pass}
    const base=data.dav.base
    if(typeof base==='string' && base.endsWith('/') && cfg.dav.root.startsWith(base) && base.length<=cfg.dav.root.length-'bookProgress/'.length) cfg.dav.base=base
  }
  check(cfg.phone || cfg.dav,'请先勾选至少一项服务。')
  return cfg
}
export type PhoneAuth=Phone['auth']
export class PhoneChallenge extends Problem {
  readonly method:PhoneAuth
  constructor(method:'legado'|'bearer') {
    super('手机要求验证，请检查访问令牌和验证方式。')
    this.method=method
  }
}
function challenge(header:string,body:unknown) {
  let message=typeof body==='string'?body:''
  if(body && typeof body==='object') {
    const obj=body as Record<string,unknown>
    message=[obj.errorMsg,obj.message,obj.error].filter(v=>typeof v==='string').join(' ')
  }
  const hint=message.slice(0,1024)
  if(/^Bearer\b/i.test(header) || /invalid or missing token|\bBearer\b/i.test(hint)) throw new PhoneChallenge('bearer')
  if(/^X-Legado-Token\b/i.test(header) || /X-Legado-Token|访问令牌/i.test(hint)) throw new PhoneChallenge('legado')
}
async function readText(res:Response,limit:number) {
  if(Number(res.headers.get('content-length'))>limit || !res.body) {
    await res.body?.cancel()
    throw new Problem('响应为空或超过大小限制。')
  }
  const stream=res.body.getReader()
  const decoder=new TextDecoder('utf-8',{fatal:true})
  let text='',size=0
  for(;;) {
    const {value,done}=await stream.read()
    if(done) break
    size+=value.byteLength
    if(size>limit) { await stream.cancel(); throw new Problem('响应超过大小限制。') }
    text+=decoder.decode(value,{stream:true})
  }
  return text+decoder.decode()
}
export class Offline extends Problem {}
type DavMetadata = {etag?:string; missing?:boolean}
export async function request(url: string, init: RequestInit, limit: number, phone=false, info?:DavMetadata, timeout=18000) {
  const signal = AbortSignal.timeout(timeout)
  try {
    const res = await fetch(url, {...init, signal, redirect:'error', credentials:'omit',
      cache:'no-store', referrerPolicy:'no-referrer'})
    if (res.status === 401 || res.status === 403) {
      if(phone) {
        const raw=await readText(res,8192).catch(()=>'')
        let body:unknown=raw
        try { body=JSON.parse(raw) } catch { /* some forks return plain text */ }
        challenge(res.headers.get('www-authenticate')||'',body)
        throw new Problem('手机拒绝访问，无法确定验证方式。请检查局域网访问权限，或按手机设置手动选择。')
      }
      throw new Problem('访问被拒绝，请在扩展中检查授权方式和应用密码。')
    }
    if (res.status === 412) {
      await res.body?.cancel().catch(()=>{})
      if(!phone && init.method==='PUT') throw new Problem('网盘拒绝写回（HTTP 412）。请重新核对进度。')
      throw new Problem('服务拒绝了请求（HTTP 412）。请检查服务设置。')
    }
    if (init.method==='PUT' && (res.status===409 || res.status===428))
      throw new Problem('网盘拒绝写入。请核对目录和进度，未自动重试。')
    if(info && res.status===404) { info.missing=true; await res.body?.cancel(); return null }
    if(info) info.etag=res.headers.get('etag') ?? undefined
    if (res.status === 404) throw new Problem('未找到文件或接口，请核对目录、书名和作者。')
    check(res.ok, '服务请求失败，请检查服务设置。')
    if (limit === 0) { await res.body?.cancel(); return null }
    const text=await readText(res,limit)
    let value
    try { value=JSON.parse(text) }
    catch { throw new Problem('没有收到有效的 JSON，请核对服务地址和版本。') }
    if(phone && value?.isSuccess!==true) challenge(res.headers.get('www-authenticate')||'',value)
    return value
  } catch (e) {
    if (e instanceof Problem) throw e
    throw new Offline(signal.aborted ? '请求超时，请检查手机 Web 服务或网络。' : '无法连接，可能是权限、网络、证书或重定向问题。')
  }
}
export async function phoneGet(phone: Phone, action:'shelf' | 'toc' | 'chapter', bookUrl?: string, index?: number, timeout?:number) {
  const path = {shelf:'/getBookshelf', toc:'/getChapterList', chapter:'/getBookContent'}[action]
  const u = new URL(path, phone.origin)
  if (bookUrl) u.searchParams.set('url', bookUrl)
  if (index !== undefined) u.searchParams.set('index', String(index))
  const headers = phoneHeaders(phone)
  const res = await request(u.href, {headers}, action === 'chapter' ? 4 * 1024 ** 2 : 24 * 1024 ** 2,true,undefined,timeout)
  check(res?.isSuccess === true, '手机接口未返回成功结果，请核对访问权限和阅读版本。')
  if (action === 'shelf') check(Array.isArray(res.data), '手机书架格式不兼容。')
  return res.data
}
// One anonymous, read-only request. Never try multiple headers with a secret.
export async function detectPhoneAuth(origin:string):Promise<PhoneAuth> {
  try {
    await phoneGet({origin:phoneOrigin(origin),auth:'none',access:''},'shelf')
    return 'none'
  } catch(e) {
    if(e instanceof PhoneChallenge) return e.method
    throw e
  }
}
function phoneHeaders(phone:Phone) {
  const headers = new Headers({'X-Legado-Client':'InfiniteReader'})
  if (phone.auth === 'legado') headers.set('X-Legado-Token', phone.access)
  if (phone.auth === 'bearer') headers.set('Authorization', 'Bearer ' + phone.access)
  return headers
}
export async function savePhone(phone:Phone, url:string, point:Point) {
  const headers=phoneHeaders(phone)
  headers.set('Content-Type','application/json')
  const res=await request(phone.origin+'/saveBookProgress',{
    headers, method:'POST',body:JSON.stringify({...point,url})
  },65536,true)
  check(res?.isSuccess===true,'手机未确认写入，请重新读取进度。')
}
function davHeaders(dav:Dav) {
  check(dav.user && dav.pass,'请填写网盘账号和应用密码。')
  const bytes=new TextEncoder().encode(dav.user + ':' + dav.pass)
  return new Headers({Authorization:'Basic '+btoa(String.fromCharCode(...bytes))})
}
export async function readDav(dav:Dav,book:Identity) {
  const info:DavMetadata={}
  const data=await request(dav.root+progressFile(book),{headers:davHeaders(dav)},65536,false,info)
  return {value:info.missing ? null : progress(data,book),etag:info.etag}
}
// Compatibility mode uses only the progress comparison and read-back in
// the worker. The optional version check never relies on dates or wildcards.
export async function saveDav(dav:Dav,point:Point,prior:DavMetadata & {value:Point|null},compatibility=true) {
  const headers=davHeaders(dav)
  if(!compatibility && prior.value) {
    check(prior.etag && /^"[\x21\x23-\x7e\x80-\xff]*"$/.test(prior.etag),
      '网盘未返回强 ETag。请在扩展设置中开启「WebDAV 兼容写回」，再核对进度。')
    headers.set('If-Match',prior.etag)
  }
  headers.set('Content-Type','application/json; charset=utf-8')
  await request(dav.root+progressFile(point),{headers,method:'PUT',body:JSON.stringify(point)},0)
}
