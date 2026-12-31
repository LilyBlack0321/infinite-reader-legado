import test from 'node:test'
import assert from 'node:assert/strict'
import {deviceId,rememberDevice,restoreDevice,forgetDevice,protect,restore} from '../extension/lib/vault.js'
import {automaticSession,pauseDevice,defaults} from '../extension/lib/connection.js'

// Model just the structured clone and transaction callbacks used by the vault.
// Browser tests exercise real IndexedDB across a full Edge restart.
function fixture(t) {
  const keys=new Map(),local={},session={}
  let granted=true
  const store={
    put:(value,id)=>keys.set(id,structuredClone(value)),
    get:id=>({result:structuredClone(keys.get(id))}),
    delete:id=>keys.delete(id)
  }
  const db={close(){},transaction(){
    const tx={objectStore:()=>store}
    queueMicrotask(()=>tx.oncomplete())
    return tx
  }}
  globalThis.indexedDB={open(){
    const req={result:db}
    queueMicrotask(()=>req.onsuccess())
    return req
  }}
  globalThis.chrome={
    storage:{
      local:{get:async k=>({[k]:local[k]}),set:async v=>Object.assign(local,v)},
      session:{clear:async()=>{for(const k of Object.keys(session))delete session[k]},
        set:async v=>Object.assign(session,v)}
    },
    permissions:{contains:async()=>granted}
  }
  t.after(()=>{delete globalThis.chrome;delete globalThis.indexedDB})
  const cfg={minutes:15,dav:{root:'https://dav.example.org/bookProgress/',user:crypto.randomUUID(),pass:crypto.randomUUID()}}
  return {cfg,keys,local,session,revoke(){granted=false}}
}

test('device settings stay local, encrypted and distinct from passphrase settings',async t=>{
  const {cfg,keys}=fixture(t)
  const raw=await rememberDevice(cfg)
  assert.equal(keys.size,1)
  assert.equal(keys.get('connection').extractable,false)
  assert.equal(raw.includes(cfg.dav.user)||raw.includes(cfg.dav.pass),false)
  assert.ok(deviceId(raw))
  assert.notEqual(deviceId(await rememberDevice(cfg)),deviceId(raw))
  assert.ok(JSON.stringify(await restoreDevice(raw))===JSON.stringify(cfg))
  const phrase=crypto.randomUUID()
  const legacy=await protect(cfg,phrase)
  assert.equal(deviceId(legacy),undefined)
  await assert.rejects(restore(raw,phrase))
  await assert.rejects(restoreDevice(legacy))
  await forgetDevice()
  assert.equal(keys.size,0)
  await assert.rejects(restoreDevice(raw))
  assert.equal(keys.size,0)
  assert.ok((await restore(legacy,phrase)).dav.root===cfg.dav.root)
})

test('automatic resume respects saved access, manual pause and revoked host permissions',async t=>{
  const {cfg,local,session,revoke}=fixture(t)
  local.vault=await rememberDevice(cfg)
  const id=deviceId(local.vault)
  assert.equal(await automaticSession(),undefined)
  local.automatic={id,enabled:true,...defaults(cfg),writable:false,davCompatibility:false}
  await automaticSession()
  assert.equal(session.connection.device,id)
  assert.equal(session.readerAccess,true)
  assert.equal(session.writable,false)
  assert.equal(session.davCompatibility,false)
  await pauseDevice()
  await chrome.storage.session.clear()
  assert.equal(await automaticSession(),undefined)
  assert.ok(!session.connection)
  local.automatic.enabled=true
  revoke()
  assert.equal(await automaticSession(),undefined)
  assert.equal(local.automatic.enabled,false)
  assert.ok(!session.connection)
})

test('a replaced, incomplete or unreadable configuration cannot reconnect',async t=>{
  const {cfg,local,session}=fixture(t)
  const old=await rememberDevice(cfg)
  local.automatic={id:deviceId(old),enabled:true,...defaults(cfg)}
  local.vault=await rememberDevice(cfg)
  assert.equal(await automaticSession(),undefined)
  local.vault=old
  await forgetDevice()
  await assert.rejects(automaticSession(),/浏览器存储/)
  assert.ok(!session.connection)
  local.vault=await rememberDevice(cfg)
  local.automatic={id:deviceId(local.vault),enabled:true}
  await automaticSession()
  assert.equal(session.readerAccess,false)
  assert.equal(session.writable,false)
  assert.equal(session.davCompatibility,false)
})
