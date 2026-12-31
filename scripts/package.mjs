import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { zipSync, unzipSync } from 'fflate'

const root = new URL('../', import.meta.url)
const read = path => readFile(new URL(path, root))
const { version } = JSON.parse(await read('package.json'))
assert.match(version, /^\d+\.\d+\.\d+$/)
const manifest = JSON.parse(await read('extension/manifest.json'))
assert.equal(manifest.version, version)
assert.equal(manifest.manifest_version, 3)
assert.equal(manifest.background.service_worker, 'lib/worker.js')

// Only compiled extension files belong in the browser download.
const names = [
  '_locales/en/messages.json', '_locales/zh_CN/messages.json',
  'book128.png', 'book16.png', 'book32.png', 'book48.png',
  'manifest.json', 'options.html', 'style.css',
  'lib/connection.js', 'lib/language.js', 'lib/model.js', 'lib/options.js',
  'lib/transport.js', 'lib/vault.js', 'lib/worker.js',
]
const entries = {}
for (const name of names) {
  const value = await read('extension/' + name)
  entries[name] = name.endsWith('.png') ? value : Buffer.from(value.toString('utf8').replaceAll('\r\n', '\n'))
}
const archive = zipSync(entries, { level: 9, mtime: new Date(2020, 0, 1) })
const contents = unzipSync(archive)
assert.deepEqual(Object.keys(contents).sort(), [...names].sort())
for (const name of names) assert.ok(entries[name].equals(contents[name]), name)

const dist = new URL('dist/', root)
await mkdir(dist, { recursive: true })
const file = 'infinite-reader-legado-' + version + '.zip'
const digest = createHash('sha256').update(archive).digest('hex')
await writeFile(new URL(file, dist), archive)
await writeFile(new URL(file + '.sha256', dist), digest + '  ' + file + '\n')
console.log('Verified', names.length, 'extension files in', file, digest)
