import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { translate } from '../extension/lib/language.js'

const root = new URL('../extension/',import.meta.url)
const read = file => readFile(new URL(file,root),'utf8')
test('manifest grants no host by default and ships no development endpoints',async()=>{
  const manifest=JSON.parse(await read('manifest.json'))
  assert.deepEqual(manifest.permissions.sort(),['alarms','storage'])
  assert.equal(manifest.host_permissions,undefined)
  assert.equal(manifest.content_scripts,undefined)
  assert.deepEqual(manifest.externally_connectable.matches,['http://127.0.0.1/*','http://localhost/*'])
  assert.equal(manifest.version,JSON.parse(await read('../package.json')).version)
  const files=await readdir(new URL('lib/',root))
  assert.deepEqual(files.sort(),['connection.js','language.js','model.js','options.js','transport.js','vault.js','worker.js'])
  for(const name of files) assert.doesNotMatch(await read('lib/'+name),/testWrite|previewPosition|mockBook|IR-Lab-|sample:\/\/|523[67]/)
})
test('English and Chinese settings, status messages and validation errors',async()=>{
  const html=await read('options.html')
  const labels=[...html.matchAll(/>([^<>]+)</g),...html.matchAll(/placeholder="([^"]+)"/g)].map(m=>m[1].trim())
  for(const name of ['model','transport','options','worker','vault','connection']) {
    const source=await read('../src/'+name+'.ts')
    for(const [,s] of source.matchAll(/'([^'\n]+)'/g)) labels.push(s.trim())
  }
  const visible=labels.filter(s=>/\p{Script=Han}/u.test(s) && !s.includes('获取本地书籍内容失败'))
  assert.ok(visible.length>150)
  for(const label of visible) {
    assert.equal(translate(label,'zh-CN'),label)
    assert.doesNotMatch(translate(label,'en'),/\p{Script=Han}/u)
  }
  for(const locale of ['en','zh_CN']) {
    const strings=JSON.parse(await read('_locales/'+locale+'/messages.json'))
    for(const key of ['name','settings','description']) assert.ok(strings[key].message)
  }
})
