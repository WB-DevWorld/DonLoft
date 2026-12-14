// Run after npm run build. Verify the actual static payload, including the offline manifest.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { runInNewContext } from 'node:vm'
import { createHash } from 'node:crypto'

const sw = fs.readFileSync('out/sw.js', 'utf8')
const first = sw.split('\n')[0]
const { assets, cacheName } = runInNewContext(first + '({assets,cacheName})')
assert.equal(assets.length, new Set(assets).size)
for (const fixture of ['responsive.html', 'denied.html'])
  assert.ok(!fs.existsSync('out/' + fixture), 'Remove local test page ' + fixture)
const html = fs.readFileSync('out/index.html', 'utf8')
for (const [, path] of html.matchAll(/(?:src|href)="(\/[^"]+)"/g))
  assert.ok(assets.includes(path), 'Missing from cache: ' + path)
const manifest = JSON.parse(fs.readFileSync('out/manifest.webmanifest', 'utf8'))
assert.ok(assets.includes(manifest.start_url))
for (const icon of manifest.icons) {
  assert.ok(assets.includes(icon.src))
  const png = fs.readFileSync('out' + icon.src)
  assert.equal(icon.sizes, png.readUInt32BE(16) + 'x' + png.readUInt32BE(20))
}
const names = assets.slice(1).map((path) => path.slice(1))
const worker = fs.readFileSync('scripts/worker.js', 'utf8')
const hash = createHash('sha256').update(worker).update(JSON.stringify(names))
for (const path of assets) {
  assert.ok(path.startsWith('/') && !path.includes('\\') && !path.includes('..'))
  const data = fs.readFileSync('out' + (path === '/' ? '/index.html' : path))
  assert.ok(data.byteLength > 0, path)
  hash.update(data)
}
assert.equal(cacheName, 'dl-shell-' + hash.digest('hex').slice(0, 16))
assert.ok(sw.endsWith(worker))
console.log(
  'Verified',
  assets.length,
  'offline assets, manifest icons, asset digest and absence of test pages.',
  cacheName,
)
