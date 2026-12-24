// End-to-end: the built frontend's Server page against the built API, in a real browser.
// Prerequisites: `npm run build` with NEXT_PUBLIC_API_URL=http://127.0.0.1:8797, `npm run build`
// in api/, and Playwright with Chromium. CI runs this in the e2e job.
import { spawn } from 'node:child_process'
import { createReadStream, existsSync, mkdtempSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { browserType, isFault } from './browser.mjs'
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
  const file = join(work, 'brochure.txt')
  writeFileSync(file, 'Quarterly brochure draft, version one.\n')

  browser = await browserType.launch()
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => isFault(e) && errors.push(String(e)))
  page.on('console', (m) => {
    if (/Content Security Policy/i.test(m.text())) errors.push(m.text())
  })
  page.on('dialog', (d) => {
    const m = d.message()
    d.accept(
      m.startsWith('Folder name')
        ? 'Clients'
        : m.startsWith('New name')
          ? 'Brochure final.txt'
          : m.startsWith('Share with')
            ? 'friend'
            : undefined,
    )
  })

  await page.goto(WEB + '/server/')
  await page.fill('input', 'e2e')
  await page.click('text=Continue')
  await page.waitForSelector('text=Nothing here yet')

  await page.click('text=New folder')
  await page.click('button.name:has-text("Clients")')
  await page.setInputFiles('input[type=file]', file)
  await page.waitForSelector('text=Uploaded and verified')
  await page.waitForSelector('td >> text=brochure.txt')

  const [dl] = await Promise.all([
    page.waitForEvent('download'),
    page.click('button[title=Download]'),
  ])
  const chunks = []
  for await (const c of await dl.createReadStream()) chunks.push(c)
  assert.equal(dl.suggestedFilename(), 'brochure.txt')
  assert.equal(Buffer.concat(chunks).toString(), 'Quarterly brochure draft, version one.\n')

  // Preview shows the text in the page, never as HTML.
  await page.click('button[title=Preview]')
  await page.waitForSelector('.viewer pre >> text=Quarterly brochure draft, version one.')
  await page.click('button[aria-label="Close preview"]')
  await page.waitForSelector('.viewer', { state: 'detached' })

  // Share with a second person, who has signed in once before.
  await fetch(API + '/v1/scopes', { headers: { 'X-Dev-Person': 'friend' } })
  await page.click('button[title="Versions and sharing"]')
  await page.waitForSelector('text=Versions of brochure.txt')
  await page.click('text=Share with a person')
  await page.waitForSelector('text=can download the current version')
  const shared = await (
    await fetch(API + '/v1/shared', { headers: { 'X-Dev-Person': 'friend' } })
  ).json()
  assert.deepEqual(
    shared.items.map((x) => x.name),
    ['brochure.txt'],
  )
  await page.click('[aria-label=Close]')
  await page.click('button[title=Rename]')
  await page.waitForSelector('text=Brochure final.txt')
  await page.click('button[title="Move to Trash"]')
  await page.waitForSelector('text=Nothing here yet')
  await page.click('button:has-text("Trash")')
  await page.waitForSelector('td >> text=Brochure final.txt')
  await page.click('text=Restore')
  await page.waitForSelector('text=Trash is empty')
  await page.click('text=Back to files')
  await page.waitForSelector('td >> text=Brochure final.txt')

  // Restoring brought it back for its owner only; the owner shares it again.
  const again = await fetch(API + '/v1/shared', { headers: { 'X-Dev-Person': 'friend' } })
  assert.deepEqual((await again.json()).items, [])
  await page.click('button[title="Versions and sharing"]')
  await page.click('text=Share with a person')
  await page.waitForSelector('text=can download the current version')
  await page.click('[aria-label=Close]')

  // The friend sees it under Shared with me and can download it.
  await page.click('text=Sign out e2e')
  await page.fill('input', 'friend')
  await page.click('text=Continue')
  await page.click('text=Shared with me')
  await page.waitForSelector('td >> text=Brochure final.txt')
  const [got] = await Promise.all([
    page.waitForEvent('download'),
    page.click('button[title=Download]'),
  ])
  const parts = []
  for await (const c of await got.createReadStream()) parts.push(c)
  assert.equal(Buffer.concat(parts).toString(), 'Quarterly brochure draft, version one.\n')

  storage.check()
  assert.deepEqual(errors, [])
  console.log(
    'Server files journey passed: sign in, folder, upload, download, versions, sharing, rename, trash, restore.',
  )
} finally {
  await browser?.close()
  api.kill()
  web.close()
  storage.close()
}
