import fs from 'node:fs'
import { createHash } from 'node:crypto'
// The first page asks for the app's files itself when it knows the app will open: tell it which.
const appFiles = JSON.parse(fs.readFileSync('.next/react-loadable-manifest.json', 'utf8'))[
  'components/Entry.tsx -> ./App'
]?.files
if (!appFiles?.length) throw Error('The files of the app were not found in the build')
fs.writeFileSync(
  'out/index.html',
  fs
    .readFileSync('out/index.html', 'utf8')
    .replace('__DONLOFT_APP_FILES__', appFiles.map((x) => '/_next/' + x).join(' ')),
)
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
    // The guides lead to the Help center, so it opens without a connection too.
    /^((guides|legal)\/[a-z-]+|help-center)\/index\.html$/.test(x) ||
    (/\.(js|mjs|css|webp|woff2|mp3|mp4|pdf|png|jpg|txt|webmanifest|svg|csv)$/.test(x) &&
      !x.startsWith('404') &&
      !x.startsWith('_not-found') &&
      x !== 'sw.js' &&
      // For moving between pages with Next's own links, which DonLoft does not use.
      !/(^|\/)(index|__next[^/]*)\.txt$/.test(x) &&
      // Only other apps ask for it, to show a preview of a link.
      x !== 'share.jpg' &&
      !unusedSample(x)),
)
// As a browser writes them: a folder of scripts can be called [page].
const urls = names.map((f) =>
  f
    .replace(/\/index\.html$/, '/')
    .split('/')
    .map(encodeURIComponent)
    .join('/'),
)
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
