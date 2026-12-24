// End-to-end: files waiting for the virus scanner, in the main workspace, in a real browser.
// The scanner is a stand-in that answers when told to; scripts/test-scanner.sh runs the real one.
// Prerequisites: `npm run build` with NEXT_PUBLIC_API_URL=http://127.0.0.1:8797, `npm run build`
// in api/, and Playwright with Chromium. CI runs this in the e2e job.
import { spawn } from 'node:child_process'
import { createReadStream, existsSync, mkdtempSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createServer as listen } from 'node:net'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { browserType, isFault, ownAnswers } from './browser.mjs'
import { cspWithApi } from '../../scripts/csp.mjs'
import { journeyStorage } from './storage-edge.mjs'

const API = 'http://127.0.0.1:8797'
const WEB_PORT = 8796
const WEB = `http://127.0.0.1:${WEB_PORT}`
const work = mkdtempSync(join(tmpdir(), 'donloft-e2e-'))
const storage = await journeyStorage(WEB)

// Static host for out/, like any static site host.
const root = resolve('out')
const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.txt': 'text/plain',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
}
const web = createServer((req, res) => {
  let p = resolve(root, '.' + decodeURIComponent(new URL(req.url, WEB).pathname))
  if (!p.startsWith(root)) return res.writeHead(403).end()
  if (existsSync(p) && statSync(p).isDirectory()) p = join(p, 'index.html')
  if (!existsSync(p)) return res.writeHead(404).end()
  res.writeHead(200, {
    'Content-Type': types[extname(p)] ?? 'application/octet-stream',
    // The deployed policy, so a blocked script, request or worker fails this test.
    'Content-Security-Policy': cspWithApi(API, storage.url),
  })
  createReadStream(p).pipe(res)
}).listen(WEB_PORT, '127.0.0.1')

// ClamAV's protocol: one file per connection, in counted pieces that end with an empty one.
let answer
let ready = new Promise((r) => (answer = r))
const scanner = listen((s) => {
  let got = Buffer.alloc(0)
  s.on('error', () => {})
  s.on('data', async (d) => {
    got = Buffer.concat([got, d])
    if (got.includes('zVERSION')) return s.end('ClamAV stand-in\0')
    if (got.length < 14 || got.readUInt32BE(got.length - 4) !== 0) return
    await ready
    s.end(got.includes('VIRUS') ? 'stream: Test FOUND\0' : 'stream: OK\0')
  })
}).listen(8795, '127.0.0.1')

const api = spawn(process.execPath, ['dist/main.js'], {
  cwd: 'api',
  env: {
    ...process.env,
    PORT: '8797',
    HOST: '127.0.0.1',
    DONLOFT_AUTH_MODE: 'dev',
    DONLOFT_CORS_ORIGINS: WEB,
    DONLOFT_DATA_DIR: join(work, 'pg'),
    DONLOFT_STORAGE_DIR: join(work, 'objects'),
    DATABASE_URL: process.env.E2E_DATABASE_URL ?? '',
    DONLOFT_SCANNER: '127.0.0.1:8795',
    ...storage.env,
  },
  stdio: ['ignore', 'ignore', 'inherit'],
})

let browser
try {
  for (let i = 0; ; i++) {
    try {
      if ((await fetch(API + '/health')).ok) break
    } catch {}
    if (i > 60) throw new Error('The API did not start')
    await new Promise((r) => setTimeout(r, 500))
  }
  writeFileSync(join(work, 'letter.txt'), 'Hello from Accra\n')
  writeFileSync(join(work, 'gift.txt'), 'a VIRUS\n')
  browser = await browserType.launch()
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, ...ownAnswers })
  const errors = []
  page.on('pageerror', (e) => isFault(e) && errors.push(String(e)))

  await page.goto(WEB + '/#signin')
  await page.fill('input', 'safety')
  await page.click('button:has-text("Continue")')
  await page.waitForSelector('text=Welcome back, safety')
  await page.evaluate("location.hash = 'private'")
  const add = (name) =>
    page.locator('input[type=file]:not([webkitdirectory])').first().setInputFiles(join(work, name))
  const tile = (name, text) =>
    page.waitForSelector(`.tile:has(button[aria-label="Open ${name}"]) >> text="${text}"`)
  const shot = (name) =>
    process.env.E2E_SHOTS && page.screenshot({ path: join(process.env.E2E_SHOTS, name + '.png') })

  // A new file says it is being checked, and opens by itself once it passed.
  await add('letter.txt')
  await tile('letter.txt', 'Being checked')
  await shot('1-list')
  await page.click('button[aria-label="Open letter.txt"]')
  await page.waitForSelector('.pv-fallback >> text="Being checked"')
  await shot('2-open')
  answer()
  await page.waitForSelector('.pv-paper >> text=Hello from Accra', { timeout: 20000 })
  await page.click('button[aria-label="Close preview"]')
  await page.waitForSelector('.tile:has-text("Being checked")', { state: 'detached' })

  // One with a virus stays closed, and says why.
  await add('gift.txt')
  await tile('gift.txt', 'Blocked, not safe')
  await shot('3-blocked-list')
  await page.click('button[aria-label="Open gift.txt"]')
  await page.waitForSelector('.pv-fallback >> text="File blocked"')
  await shot('4-blocked-open')
  assert.deepEqual(errors, [])
  console.log('Files wait for the virus check and blocked ones stay closed')
} finally {
  await browser?.close()
  api.kill()
  scanner.close()
  web.close()
  await storage.close?.()
}
