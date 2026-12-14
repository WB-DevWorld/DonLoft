// These two pages are for local QA only. Never publish a test build with these files.
import { readFileSync, writeFileSync, existsSync, unlinkSync } from 'node:fs'

const bootstrap = `<script>Object.defineProperty(window, 'localStorage', {get(){ throw new DOMException('Storage blocked for this test frame','SecurityError') }})</script>`
const html = readFileSync('out/index.html', 'utf8')
const pages = {
  'out/denied.html': html.replace('<head>', '<head>' + bootstrap),
  'out/responsive.html': readFileSync('tests/responsive.html', 'utf8'),
}
for (const [path, text] of Object.entries(pages)) {
  if (existsSync(path) && readFileSync(path, 'utf8') !== text)
    throw Error('Unexpected existing file: ' + path)
  if (process.argv.includes('--clean')) {
    if (existsSync(path)) unlinkSync(path)
  } else {
    writeFileSync(path, text)
  }
}
