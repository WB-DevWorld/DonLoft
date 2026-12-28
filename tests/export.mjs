// Run after npm run build. Verify the actual static payload, including the offline manifest.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { runInNewContext } from 'node:vm'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { demoWords } from './demoWords.mjs'

const sw = fs.readFileSync('out/sw.js', 'utf8')
const first = sw.split('\n')[0]
const { assets, cacheName } = runInNewContext(first + '({assets,cacheName})')
assert.equal(assets.length, new Set(assets).size)
for (const fixture of ['responsive.html', 'denied.html'])
  assert.ok(!fs.existsSync('out/' + fixture), 'Remove local test page ' + fixture)
const html = fs.readFileSync('out/index.html', 'utf8')
for (const [, path] of html.matchAll(/(?:src|href)="(\/[^"]+)"/g))
  if (path.startsWith('/guides/') || path.startsWith('/legal/'))
    assert.ok(fs.existsSync('out' + path + 'index.html'))
  else assert.ok(assets.includes(path), 'Missing from cache: ' + path)
for (const topic of [
  'access',
  'collections',
  'compare',
  'developers',
  'media',
  'migration',
  'releases',
  'requests',
]) {
  const path = '/guides/' + topic + '/'
  assert.ok(html.includes('href="' + path + '"'), 'Guide missing from welcome page: ' + topic)
  assert.ok(assets.includes(path), 'Guide missing from offline shell: ' + topic)
  const guide = fs.readFileSync('out' + path + 'index.html', 'utf8')
  assert.ok(guide.includes('<h1') && guide.includes('href="/#'), 'Incomplete guide: ' + topic)
  for (const [, link] of guide.matchAll(/(?:src|href)="(\/[^"]+)"/g)) {
    if (!link.startsWith('/#')) assert.ok(assets.includes(link), 'Uncached guide link ' + link)
  }
}
for (const doc of ['terms', 'privacy']) {
  const path = '/legal/' + doc + '/'
  assert.ok(html.includes('href="' + path + '"'), 'Legal page missing from welcome page: ' + doc)
  assert.ok(assets.includes(path), 'Legal page missing from offline shell: ' + doc)
  const page = fs.readFileSync('out' + path + 'index.html', 'utf8')
  assert.ok(page.includes('<h1') && page.includes('id="changes"'), 'Incomplete legal page: ' + doc)
}
// What the first page needs before it works, compressed. Raise a limit only with the reason in
// docs/quality/EXPERIENCE-STANDARD.md, which lists them.
const firstPage = { js: 0, css: 0 }
for (const path of new Set(html.match(/\/_next\/static\/[^"\\]+\.(?:js|css)/g)))
  firstPage[path.endsWith('.js') ? 'js' : 'css'] += gzipSync(fs.readFileSync('out' + path)).length
assert.ok(firstPage.js > 0 && firstPage.css > 0, 'No scripts or styles found on the first page')
for (const [kind, most] of Object.entries({ js: 370, css: 42 }))
  assert.ok(
    firstPage[kind] <= most * 1024,
    `The first page's ${kind} is ${Math.ceil(firstPage[kind] / 1024)} KB, over its ${most} KB budget`,
  )
assert.ok(assets.includes('/pdf.worker.min.mjs'))
assert.deepEqual(
  fs.readFileSync('out/pdf.worker.min.mjs'),
  fs.readFileSync('node_modules/pdfjs-dist/build/pdf.worker.min.mjs'),
)
for (const [file, size] of Object.entries(JSON.parse(fs.readFileSync('lib/sizes.json', 'utf8')))) {
  assert.equal(fs.statSync('out/media/' + file).size, size, file)
}
// Nor may any page of it speak of the browser preview, in its words or its description.
if (process.env.NEXT_PUBLIC_API_URL)
  for (const file of fs
    .readdirSync('out', { recursive: true })
    .filter((x) => x.endsWith('.html'))) {
    const page = fs.readFileSync('out/' + file, 'utf8').replace(/<script[\s\S]*?<\/script>/g, '')
    const found = page.match(demoWords)
    assert.ok(!found, `Preview wording "${found?.[0]}" in ${file}`)
  }
// A build connected to a server must not make people download the demo's samples.
if (process.env.NEXT_PUBLIC_API_URL)
  for (const file of ['journey.mp4', 'drift.mp3', 'campaign2.pdf'])
    assert.ok(!assets.includes('/media/' + file), 'Demo sample in the offline shell: ' + file)
const manifest = JSON.parse(fs.readFileSync('out/manifest.webmanifest', 'utf8'))
assert.ok(assets.includes(manifest.start_url))
for (const icon of manifest.icons) {
  assert.ok(assets.includes(icon.src))
  const png = fs.readFileSync('out' + icon.src)
  assert.equal(icon.sizes, png.readUInt32BE(16) + 'x' + png.readUInt32BE(20))
}
// The phone's share menu posts here, and only the service worker answers it.
assert.equal(manifest.share_target.action, '/share')
assert.ok(sw.includes("u.pathname === '/share'"))
const names = assets.slice(1).map((path) => path.slice(1))
const worker = fs.readFileSync('scripts/worker.js', 'utf8')
const hash = createHash('sha256').update(worker).update(JSON.stringify(names))
for (const path of assets) {
  assert.ok(path.startsWith('/') && !path.includes('\\') && !path.includes('..'))
  const data = fs.readFileSync('out' + (path.endsWith('/') ? path + 'index.html' : path))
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
  `First page: ${Math.ceil(firstPage.js / 1024)} KB scripts, ${Math.ceil(firstPage.css / 1024)} KB styles.`,
)
