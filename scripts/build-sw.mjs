import fs from 'node:fs'
import { createHash } from 'node:crypto'
const names = fs
  .readdirSync('out', { recursive: true })
  .map((x) => x.replaceAll('\\', '/'))
  .sort()
  .filter(
    (x) =>
      /^(guides|legal)\/[a-z-]+\/index\.html$/.test(x) ||
      (/\.(js|mjs|css|webp|woff2|mp3|mp4|pdf|png|jpg|txt|webmanifest|svg|csv)$/.test(x) &&
        !x.startsWith('404') &&
        !x.startsWith('_not-found') &&
        x !== 'sw.js'),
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
