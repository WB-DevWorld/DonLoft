import fs from 'node:fs'
import { createHash } from 'node:crypto'
const names = fs
  .readdirSync('out', { recursive: true })
  .filter(
    (x) =>
      /\.(js|css|woff2|mp3|mp4|pdf|png|jpg|txt|webmanifest|svg|csv)$/.test(x) &&
      !x.startsWith('404') &&
      !x.startsWith('_not-found') &&
      x !== 'sw.js',
  )
const h = createHash('sha256')
for (const f of ['index.html', ...names]) h.update(fs.readFileSync('out/' + f))
fs.writeFileSync(
  'out/sw.js',
  'const cacheName="dl-shell-' +
    h.digest('hex').slice(0, 16) +
    '", assets=' +
    JSON.stringify(['/', ...names.map((f) => '/' + f)]) +
    ';\n' +
    fs.readFileSync('scripts/worker.js', 'utf8'),
)
