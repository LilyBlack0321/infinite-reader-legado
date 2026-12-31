import {permission,readerOrigin} from './model.js'
import {origins,type Settings} from './transport.js'
import {deviceId,restoreDevice} from './vault.js'

export type State=Settings & {generation:string;fromVault:boolean;device?:string}
type Access={readerAccess:boolean;writable:boolean;davCompatibility:boolean}
type DevicePreferences=Access & {id:string;enabled:boolean}
export const hosts=(cfg:Settings)=>[...new Set(origins(cfg).map(permission))]
export const permitted=(cfg:Settings)=>chrome.permissions.contains({origins:hosts(cfg)})
export const defaults=(cfg:Settings):Access=>({readerAccess:true,writable:true,davCompatibility:!!cfg.dav})
export const saved=async()=>(await chrome.storage.local.get('vault')).vault
export const selectedReader=async()=>readerOrigin((await chrome.storage.local.get('readerOrigin')).readerOrigin)
export function accessFor(session:Record<string,unknown>):Access {
  return {
    readerAccess:session.readerAccess===true,
    writable:session.readerAccess===true && session.writable===true,
    davCompatibility:session.davCompatibility===true
  }
}
export async function preferences():Promise<DevicePreferences|undefined> {
  const {automatic}=await chrome.storage.local.get('automatic')
  if(!automatic || typeof automatic!=='object' || !('id' in automatic) || typeof automatic.id!=='string') return
  return {...accessFor(automatic),id:automatic.id,enabled:'enabled' in automatic && automatic.enabled===true}
}

// These operations run under the ir-connections lock in both extension contexts.
export async function activate(cfg:Settings,fromVault:boolean,device?:string,access=defaults(cfg)) {
  const connection:State={...cfg,generation:crypto.randomUUID(),fromVault,device}
  const until=device ? 0 : Date.now()+(cfg.minutes??15)*60000
  await chrome.storage.session.clear()
  await chrome.storage.session.set({connection,until,...access})
  if(until) chrome.alarms.create('lock',{when:until})
  return {connection,until,...access}
}
export async function pauseDevice() {
  const device=await preferences()
  if(device?.enabled) await chrome.storage.local.set({automatic:{...device,enabled:false}})
}
export async function automaticSession() {
  const automatic=await preferences()
  if(!automatic?.enabled) return
  const raw=await saved()
  if(deviceId(raw)!==automatic.id) return
  const cfg=await restoreDevice(raw)
  if(!await permitted(cfg)) {
    await pauseDevice()
    return
  }
  // A browser restart must not silently re-enable an opt-out.
  return activate(cfg,true,automatic.id,accessFor(automatic))
}
