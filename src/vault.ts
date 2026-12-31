import {check,Problem} from './model.js'
import {normalize,type Settings} from './transport.js'

const encoder=new TextEncoder()
const aad=encoder.encode('Infinite Reader/Legado/MV3/settings/v1')
const deviceAad=encoder.encode('Infinite Reader/Legado/MV3/device/v2')
const invalid='本地密文格式无效或已损坏，未修改配置。'
const failed='解锁失败，请核对本地口令。已保存的配置未改动。'
function encode(bytes:Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
}
function decode(value:unknown,min:number,max=min) {
  check(typeof value==='string' && value.length<=4*Math.ceil(max/3),invalid)
  let data:Uint8Array<ArrayBuffer>
  try { data=Uint8Array.from(atob(value),c=>c.charCodeAt(0)) }
  catch { throw new Problem(invalid) }
  check(data.length>=min && data.length<=max && encode(data)===value,invalid)
  return data
}
export function validPhrase(input:string) {
  check(typeof input==='string' && [...input.trim()].length>=12 && input.length<=256,
    '请使用至少 12 个字符的独立本地口令。')
}
async function derive(phrase:string,salt:Uint8Array<ArrayBuffer>) {
  const bytes=encoder.encode(phrase)
  try {
    const base=await crypto.subtle.importKey('raw',bytes,'PBKDF2',false,['deriveKey'])
    return await crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:600000},
      base,{name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  } finally { bytes.fill(0) }
}
async function decrypt(key:CryptoKey,iv:Uint8Array<ArrayBuffer>,data:Uint8Array<ArrayBuffer>,additionalData=aad) {
  const plain=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData},key,data))
  try { return normalize(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(plain))) }
  finally { plain.fill(0) }
}
async function seal(cfg:Settings,key:CryptoKey,additionalData:Uint8Array<ArrayBuffer>) {
  const iv=crypto.getRandomValues(new Uint8Array(12))
  const original=JSON.stringify(normalize(cfg))
  const bytes=encoder.encode(original)
  try {
    check(bytes.length<=32768,'配置过大，未保存。')
    const cipher=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData},key,bytes))
    check(JSON.stringify(await decrypt(key,iv,cipher,additionalData))===original,'加密回读未通过，未保存。')
    return {iv:encode(iv),data:encode(cipher)}
  } finally { bytes.fill(0) }
}
export async function protect(cfg:Settings,phrase:string) {
  validPhrase(phrase)
  const salt=crypto.getRandomValues(new Uint8Array(16))
  return JSON.stringify({v:1,salt:encode(salt),...await seal(cfg,await derive(phrase,salt),aad)})
}
function parse(raw:unknown) {
  check(typeof raw==='string' && raw.length<50000,invalid)
  try { return JSON.parse(raw) } catch { throw new Problem(invalid) }
}
export async function restore(raw:unknown,phrase:string) {
  const box=parse(raw)
  check(box?.v===1,invalid)
  const salt=decode(box.salt,16)
  const iv=decode(box.iv,12)
  const cipher=decode(box.data,17,32784)
  check(typeof phrase==='string' && phrase.length>0 && phrase.length<=256,'请填写本地口令。')
  try { return await decrypt(await derive(phrase,salt),iv,cipher) }
  catch { throw new Problem(failed) }
}

// IndexedDB structured-clones the non-exportable CryptoKey. It is never
// serialized into extension storage, sent to the reader, or synced.
const deviceError='无法使用此设备的加密配置。请检查浏览器存储，或删除本机配置后重新设置。'
async function deviceKey(operation:'read'|'write'|'delete',key?:CryptoKey) {
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{
    const request=indexedDB.open('ir-device',1)
    request.onupgradeneeded=()=>request.result.createObjectStore('keys')
    request.onsuccess=()=>resolve(request.result)
    request.onerror=()=>reject(new Problem(deviceError))
  })
  try {
    return await new Promise<CryptoKey|undefined>((resolve,reject)=>{
      const tx=db.transaction('keys',operation==='read'?'readonly':'readwrite')
      const store=tx.objectStore('keys')
      if(operation==='write') store.put(key,'connection')
      if(operation==='delete') store.delete('connection')
      const read=store.get('connection')
      tx.oncomplete=()=>resolve(read.result)
      tx.onabort=()=>reject(new Problem(deviceError))
    })
  } finally { db.close() }
}
export function deviceId(raw:unknown):string|undefined {
  try {
    const box=parse(raw)
    if(box?.v===2 && typeof box.iv==='string' && box.iv.length===16) return box.iv
  } catch { /* A corrupt or legacy vault must never enable automatic access. */ }
}
export async function rememberDevice(cfg:Settings) {
  let key=await deviceKey('read')
  if(!key) {
    const generated=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
    key=await deviceKey('write',generated)
  }
  check(key && key.extractable===false,deviceError)
  return JSON.stringify({v:2,...await seal(cfg,key,deviceAad)})
}
export async function restoreDevice(raw:unknown) {
  const box=parse(raw)
  check(box?.v===2,invalid)
  try {
    const key=await deviceKey('read')
    check(key && key.extractable===false,deviceError)
    return await decrypt(key,decode(box.iv,12),decode(box.data,17,32784),deviceAad)
  } catch { throw new Problem(deviceError) }
}
export async function forgetDevice() {
  await deviceKey('delete')
}
