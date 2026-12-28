// Run after npm run build. Verify the actual static payload, including the offline manifest.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { runInNewContext } from 'node:vm'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { demoWords } from './demoWords.mjs'

const sw = fs.readFileSync('out/sw.js', 'utf8')
const list = sw.split('\n')[0]
const { assets, cacheName } = runInNewContext(list + '({assets,cacheName})')
assert.equal(assets.length, new Set(assets).size)
for (const fixture of ['responsive.html', 'denied.html'])
  assert.ok(!fs.existsSync('out/' + fixture), 'Remove local test page ' + fixture)
const html = fs.readFileSync('out/index.html', 'utf8')
for (const [, path] of html.matchAll(/(?:src|href)="(\/[^"#]*)/g))
  if (path.endsWith('/') && path !== '/') assert.ok(fs.existsSync('out' + path + 'index.html'))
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
// Each page of the website is a real page: a search engine reads it without running any script.
const seen = { title: new Set(), description: new Set() }
const site = process.env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/+$/, '')
const pick = (page, what) => what.exec(page)?.[1]
for (const path of [
  '/',
  '/tour/',
  '/plans/',
  '/collection/',
  '/product/',
  '/privacy/',
  '/integrations/',
  '/solutions/personal/',
  '/solutions/creative/',
  '/solutions/teams/',
  '/help-center/',
]) {
  const page = fs.readFileSync('out' + path + 'index.html', 'utf8')
  const words = page.replace(/<script[\s\S]*?<\/script>/g, '')
  assert.equal(words.match(/<h1/g)?.length, 1, 'Needs one main heading: ' + path)
  assert.ok(
    html.includes('href="' + path + '"') || path.startsWith('/solutions/'),
    'No link to ' + path,
  )
  // Prices are for signed-in people.
  assert.ok(!/(?:[$€£₵]|GHS|USD|NGN|EUR) ?\d/.test(words), 'A price on ' + path)
  assert.ok(!/<meta name="robots"/.test(page), 'Hidden from search engines: ' + path)
  for (const [what, found] of [
    ['title', pick(page, /<title>([^<]+)</)],
    ['description', pick(page, /<meta name="description" content="([^"]+)"/)],
  ]) {
    assert.ok(found && !seen[what].has(found), `Missing or repeated ${what}: ${path}`)
    seen[what].add(found)
  }
  assert.ok(page.includes('property="og:image"'), 'No picture for shared links: ' + path)
  if (site) {
    assert.equal(pick(page, /<link rel="canonical" href="([^"]+)"/), site + path)
    const facts = JSON.parse(
      pick(page, /<script type="application\/ld\+json">([\s\S]*?)<\/script>/),
    )
    assert.ok(facts['@graph'].length && !/"offers"|"price"/.test(JSON.stringify(facts)))
    const map = fs.readFileSync('out/sitemap.xml', 'utf8')
    assert.ok(map.includes(`<loc>${site}${path}</loc>`), 'Not in the sitemap: ' + path)
  }
}
// What the first page needs before it works, and what opening the app adds to it, compressed. Raise a
// limit only with the reason in docs/quality/EXPERIENCE-STANDARD.md, which lists them. Scripts marked
// noModule are left out: only browsers from before 2018 download those.
const size = (path) => gzipSync(fs.readFileSync('out' + decodeURIComponent(path))).length
const total = (paths, ext) =>
  paths.filter((x) => x.endsWith(ext)).reduce((n, x) => n + size(x), 0) / 1024
const old = [...html.matchAll(/<script[^>]*noModule[^>]*>/gi)].map(
  ([tag]) => /src="([^"]+)"/.exec(tag)?.[1],
)
const first = [
  ...new Set(
    [...html.matchAll(/<(?:script|link)[^>]*(?:src|href)="(\/_next\/[^"]+)"/g)].map((m) => m[1]),
  ),
].filter((x) => !old.includes(x))
const appFiles = /'(\/_next\/[^']+)'\.split/.exec(html)?.[1].split(' ')
if (process.env.NEXT_PUBLIC_API_URL)
  assert.ok(appFiles, 'The page does not know the files of the app')
for (const [what, kb, most] of [
  ['scripts of the first page', total(first, '.js'), 185],
  ['styles of the first page', total(first, '.css'), 20],
  ['scripts the app adds', total(appFiles ?? [], '.js'), 65],
  ['styles the app adds', total(appFiles ?? [], '.css'), 10],
  ['main picture on a phone', fs.statSync('out/alpine-1200.webp').size / 1024, 70],
]) {
  if (appFiles || !what.endsWith('app adds')) assert.ok(kb > 0, 'Nothing found: ' + what)
  assert.ok(kb <= most, `The ${what} are ${Math.ceil(kb)} KB, over their budget of ${most} KB`)
  console.log(`${what}: ${Math.ceil(kb)} of ${most} KB`)
}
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
  assert.ok(path.startsWith('/') && !path.includes('\\') && !path.split('/').includes('..'))
  const data = fs.readFileSync(
    'out' + (path.endsWith('/') ? path + 'index.html' : decodeURIComponent(path)),
  )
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
