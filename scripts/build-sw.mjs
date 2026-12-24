import fs from 'node:fs'
import { createHash } from 'node:crypto'
const files = fs
  .readdirSync('out', { recursive: true })
  .map((x) => x.replaceAll('\\', '/'))
  .sort()
// The sample videos, songs and documents belong to the demo. A build connected to a server never
// opens them, so people should not pay to download them: keep only the pictures its pages show.
const connected = Boolean(process.env.NEXT_PUBLIC_API_URL)
const pages = files
  .filter((x) => x.endsWith('.html'))
  .map((x) => fs.readFileSync('out/' + x, 'utf8'))
  .join('')
const unusedSample = (x) => connected && x.startsWith('media/') && !pages.includes('/' + x)
const names = files.filter(
  (x) =>
    /^(guides|legal)\/[a-z-]+\/index\.html$/.test(x) ||
    (/\.(js|mjs|css|webp|woff2|mp3|mp4|pdf|png|jpg|txt|webmanifest|svg|csv)$/.test(x) &&
      !x.startsWith('404') &&
      !x.startsWith('_not-found') &&
      x !== 'sw.js' &&
      !unusedSample(x)),
)
const urls = names.map((f) => f.replace(/\/index\.html$/, '/'))
const worker = fs.readFileSync('scripts/worker.js', 'utf8')
const h = createHash('sha256').update(worker).update(JSON.stringify(urls))
for (const f of ['index.html', ...names]) h.update(fs.readFileSync('out/' + f))
fs.writeFileSync(
  'out/sw.js',
  'const cacheName="dl-shell-' +
    h.digest('hex').slice(0, 16) +
    '", assets=' +
    JSON.stringify(['/', ...urls.map((f) => '/' + f)]) +
    ';\n' +
    worker,
)
