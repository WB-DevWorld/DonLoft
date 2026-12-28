// End-to-end: pictures of documents in the list and in a preview, and finding a file by the words
// inside it. The document service is a stand-in that always draws the same page; the real one is
// tested by scripts/test-documents.sh. E2E_DOCUMENTS names the socket of a real one to use instead.
// Prerequisites as in workspace-files.mjs. Run with `node --import tsx`.
import { spawn } from 'node:child_process'
import { createReadStream, existsSync, mkdtempSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { docx, paragraph, pdf, rtf } from '../../api/tests/office.ts'
import { browserType, isFault, ownAnswers } from './browser.mjs'
import { cspWithApi } from '../../scripts/csp.mjs'
import { journeyStorage } from './storage-edge.mjs'

const API = 'http://127.0.0.1:8797'
const WEB_PORT = 8796
const WEB = `http://127.0.0.1:${WEB_PORT}`
const work = mkdtempSync(join(tmpdir(), 'donloft-documents-'))
const storage = await journeyStorage(WEB)

let page
const socket = process.env.E2E_DOCUMENTS ?? join(work, 's')
const service = createServer((req, res) =>
  req.resume().on('end', () => res.end(req.url.startsWith('/page') ? drawn : 'ok')),
)
let drawn = Buffer.alloc(0)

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
    'Content-Security-Policy': cspWithApi(API, storage.url),
  })
  createReadStream(p).pipe(res)
}).listen(WEB_PORT, '127.0.0.1')

let api, browser
const until = async (what, check) => {
  for (let i = 0; i < 240; i++) {
    if (await check()) return
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error('Timed out waiting for ' + what)
}
const shot = (name) =>
  process.env.E2E_SHOTS && page.screenshot({ path: join(process.env.E2E_SHOTS, name + '.png') })
try {
  browser = await browserType.launch()
  if (!process.env.E2E_DOCUMENTS) {
    const paper = await browser.newPage({ viewport: { width: 1131, height: 1600 } })
    await paper.setContent('<h1 style="font:60px sans-serif;margin:120px">Page one</h1>')
    drawn = await paper.screenshot()
    await paper.close()
    await new Promise((r) => service.listen(socket, r))
  }
  api = spawn(process.execPath, ['dist/main.js'], {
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
      DONLOFT_DOCUMENTS: socket,
      ...storage.env,
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  for (let i = 0; ; i++) {
    try {
      if ((await fetch(API + '/health')).ok) break
    } catch {}
    if (i > 60) throw new Error('The API did not start')
    await new Promise((r) => setTimeout(r, 500))
  }

  page = await browser.newPage({ viewport: { width: 1280, height: 800 }, ...ownAnswers })
  const errors = []
  page.on('pageerror', (e) => isFault(e) && errors.push(String(e)))
  page.on('console', (m) => {
    if (/Content Security Policy/i.test(m.text())) errors.push(m.text())
  })
  // What the page reads of the files themselves, which a list never should.
  const whole = []
  page.on('request', (r) => /\/content(\?|$)/.test(r.url()) && whole.push(r.url()))

  await page.goto(WEB + '/#signin')
  await page.fill('input', 'documents')
  await page.click('button:has-text("Continue")')
  await page.waitForSelector('text=/Welcome( back)?, documents/')
  await page.evaluate("location.hash = 'private'")
  const lines = ['Tenancy agreement', 'Between Harbour Stores and Mr Mensah for the Osu warehouse.']
  const files = {
    'scan-004.docx': docx(lines.map(paragraph).join('')),
    'offer.pdf': pdf('Offer for forty bags of cement'),
    'licence.rtf': rtf('Fishing licence for the year'),
    'warehouse.txt': 'List of keys',
  }
  for (const [name, data] of Object.entries(files)) writeFileSync(join(work, name), data)
  await page
    .locator('input[type=file]:not([webkitdirectory])')
    .first()
    .setInputFiles(Object.keys(files).map((n) => join(work, n)))

  // The list shows the first pages, and never fetches a document to do so.
  await until('three first pages', () =>
    page.$$eval('img.firstpage', (all) => all.filter((i) => i.naturalWidth > 0).length === 3),
  )
  assert.deepEqual(whole, [])
  await shot('documents-list')

  // An Office file opens on its first page, and downloads whole.
  await page.click('main >> text=scan-004.docx')
  await page.waitForSelector('text=This is the first page. Download the file to see all of it.')
  await until('the first page', () => page.$eval('.pv-first img', (i) => i.naturalWidth > 0))
  await shot('documents-preview')
  const [dl] = await Promise.all([
    page.waitForEvent('download'),
    page.click('button[aria-label="Download"]'),
  ])
  const got = []
  for await (const c of await dl.createReadStream()) got.push(c)
  assert.ok(Buffer.concat(got).equals(files['scan-004.docx']), 'the file itself, not its picture')
  await page.click('button[aria-label="Close preview"]')

  // Words inside come after names, best first.
  const search = page.locator('input[type=search], input[aria-label*="earch"]').first()
  await search.fill('warehouse')
  await page.waitForSelector('h2:has-text("Found inside files (1)")')
  const titles = await page.$$eval('.tile-main', (all) => all.map((x) => x.title))
  assert.deepEqual(titles, ['warehouse.txt', 'scan-004.docx'])
  await shot('documents-search')
  await search.fill('mensah ware')
  await page.waitForSelector('h2:has-text("Found inside files (1)")')
  assert.equal(await page.locator('.tile-main').count(), 1)
  await search.fill('nothing has this')
  await until('an empty list', async () => !(await page.locator('.tile-main').count()))

  // On a phone.
  await search.fill('warehouse')
  await page.setViewportSize({ width: 360, height: 740 })
  await page.waitForSelector('h2:has-text("Found inside files (1)")')
  assert.ok(await page.evaluate('document.documentElement.scrollWidth <= innerWidth'))
  await shot('documents-search-phone')

  storage.check()
  assert.deepEqual(errors, [])
  console.log(
    'Documents journey passed: first pages in the list, an Office file on its first page, its download, words inside files after names, phone.',
  )
} catch (e) {
  await shot('documents-failed')
  throw e
} finally {
  await browser?.close()
  api?.kill()
  web.close()
  service.close()
  storage.close()
}
