export const page = 'http://127.0.0.1:5173'
export const localPage = 'http://localhost:5173'
export const readerOrigin = (choice:unknown) => choice===localPage ? localPage : page
export type Identity = {name: string; author: string}
export type Point = Identity & {
  durChapterIndex: number; durChapterTitle: string | null; durChapterPos: number; durChapterTime: number
}
export type Entry = {index: number; title: string; isVolume: boolean}
export class Problem extends Error {}
export function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Problem(message)
}
export function safeError(e: unknown) {
  return e instanceof Problem ? e.message : '操作未完成，请检查连接、授权和扩展版本。'
}
export function trusted(sender: {url?: string; origin?: string; frameId?: number; id?: string}) {
  return !sender.id && sender.frameId === 0 && sender.origin === readerOrigin(sender.origin) &&
    typeof sender.url === 'string' && sender.url.startsWith(sender.origin + '/') &&
    /^\/(?:shelf|book\/bk_txt_[\w-]+)\/?$/.test(new URL(sender.url).pathname)
}
function hasControl(value:string) {
  return Array.from(value).some(c=>c.charCodeAt(0)<32 || c.charCodeAt(0)===127)
}
function address(raw: string) {
  check(typeof raw === 'string' && raw.length < 2048 &&
    /^https?:\/\/[^/?#@\\]+(?:\/[^\\?#]*)?$/.test(raw) && !raw.includes(' ') && !hasControl(raw),
    '请填写完整地址，不要包含账号、参数、空格或片段。')
  try { return new URL(raw) } catch { throw new Problem('地址格式不正确。') }
}
export function phoneOrigin(raw: string) {
  const u = address(raw)
  const host = u.hostname
  const [a,b] = host.split('.').map(Number)
  const lan = a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31)
  const literal = /^https?:\/\/(\d+\.\d+\.\d+\.\d+)(?::\d+)?\/?$/.exec(raw)
  check(lan && literal?.[1] === host && u.port !== '0',
    '请填写手机 Web 服务的局域网 IPv4 地址和端口。')
  return u.origin
}
function segment(s: string) {
  check(s && s !== '.' && s !== '..' && !hasControl(s) && !/[/\\]|%[0-9a-f]{2}/i.test(s),
    '目录或文件名含有不安全的字符。')
  try { return encodeURIComponent(s) } catch { throw new Problem('文件名编码异常。') }
}
export function davRoot(raw: string) {
  const u = address(raw)
  check(u.protocol === 'https:' && !u.username && !u.password, 'WebDAV 地址必须使用 HTTPS。')
  const parts = raw.slice(raw.indexOf('://') + 3).split('/').slice(1)
  if (parts.at(-1) === '') parts.pop()
  check(parts.length && parts.at(-1) === 'bookProgress', '请填写以 /bookProgress/ 结尾的完整目录。')
  return u.origin + '/' + parts.map(p => {
    let value: string
    try { value = decodeURIComponent(p) } catch { throw new Problem('目录编码无效。') }
    return segment(value)
  }).join('/') + '/'
}
// Keep the same canonical root as 0.2.0 encrypted settings. Validate each
// segment before constructing a URL so dot segments cannot be normalized away.
export function davLocation(server: string, folder: string) {
  const base=server.trim().replace(/\/+$/,'')
  const url=address(base)
  check(url.protocol==='https:', 'WebDAV 服务器地址必须使用 HTTPS。')
  check(folder.length<=2048 && !/[\\?#]/.test(folder) && !folder.includes('://'),
    '子文件夹只填相对路径，可用 / 分隔多层目录。')
  const parts=folder.trim().split('/').filter(Boolean).map(p=>{
    try { return segment(decodeURIComponent(p)) }
    catch { throw new Problem('子文件夹含无效的路径或编码，请检查后重试。') }
  })
  if(parts.at(-1)==='bookProgress') parts.pop()
  check(!parts.includes('bookProgress'),'子文件夹不需要包含 bookProgress。')
  if(base.endsWith('/bookProgress')) {
    check(!parts.length,'服务器地址已包含进度目录。请分开填写，或清空子文件夹。')
    return davRoot(base)
  }
  return davRoot([base,...parts,'bookProgress',''].join('/'))
}
// Older records store only the resolved directory. Preserve it exactly, even
// if the server prefix cannot be inferred for a custom WebDAV installation.
export function davFields(root:string,base?:string) {
  const path=davRoot(root).slice(0,-'bookProgress/'.length)
  const fallback=path.match(/^https:\/\/[^/]+\/dav\//)?.[0]??path
  const server=base && path.startsWith(base) && base.endsWith('/') ? base : fallback
  return {server,folder:decodeURIComponent(path.slice(server.length).replace(/\/$/,''))}
}
export function permission(url: string) {
  const u = new URL(url)
  return u.protocol + '//' + u.hostname + '/*'
}
export function identity(value: any): Identity {
  const name = value?.name
  const author = value?.author ?? ''
  check(typeof name === 'string' && name.trim() && typeof author === 'string' &&
    name.length <= 512 && author.length <= 512, '请核对书名与作者。')
  return {name, author}
}
export function progressFile(book: Identity) {
  const {name, author} = identity(book)
  return segment((name + '_' + author).replace(/[\\/:*?"<>|]/g, '_')) + '.json'
}
function valid(n: number) { return Number.isSafeInteger(n) && n >= 0 && n < 2147483647 }
export function progress(data: any, book: Identity): Point {
  const {name, author} = identity(data)
  check(name === book.name && author === book.author, '进度文件与书籍身份不符。')
  const {durChapterIndex, durChapterPos, durChapterTime = 0, durChapterTitle = null} = data
  check(valid(durChapterIndex) && valid(durChapterPos) && Number.isSafeInteger(durChapterTime) &&
    durChapterTime >= 0 && (durChapterTitle === null || (typeof durChapterTitle === 'string' && durChapterTitle.length < 4096)),
    '阅读进度格式不兼容。')
  return {name, author, durChapterIndex, durChapterTitle, durChapterPos, durChapterTime}
}
export function isTxt(b: any) {
  return b && typeof b.bookUrl === 'string' && b.bookUrl.length > 0 && b.bookUrl.length < 8192 &&
    typeof b.originName === 'string' && /\.txt$/i.test(b.originName) &&
    (b.type ? Number.isInteger(b.type) && (b.type & 256) !== 0 :
      b.origin === 'loc_book' || (typeof b.origin === 'string' && b.origin.startsWith('webDav::')))
}
export function catalog(value: any, url: string): Entry[] {
  check(Array.isArray(value) && value.length && value.length <= 50000, '手机目录为空或过大。')
  return value.map((c, index) => {
    check(c && (!c.bookUrl || c.bookUrl === url) && c.index === index &&
      typeof c.title === 'string' && c.title.length < 4096, '章节序号或书籍不符，请重新加载目录。')
    return {index, title: c.title, isVolume: !!c.isVolume}
  })
}
export function chapter(value: unknown) {
  check(typeof value === 'string' && !value.trimStart().startsWith('获取本地书籍内容失败'), '手机未返回有效的章节正文。')
  return value
}
