/* global document, location */
// End-to-end: copying a workspace to the owner's own storage, from the Storage page.
// Prerequisites: `npm run build` with NEXT_PUBLIC_API_URL=http://127.0.0.1:8797, `npm run build`
// in api/, and Playwright with Chromium,
// and an S3-compatible server at E2E_S3_ENDPOINT (scripts/test-s3.sh). CI runs this in the e2e job.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createReadStream, existsSync, mkdtempSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { browserType, isFault } from './browser.mjs'
import { cspWithApi } from '../../scripts/csp.mjs'

// Where to put screenshots, when asked for.
const SHOTS = process.env.E2E_SHOTS
const API = 'http://127.0.0.1:8797'
const WEB_PORT = 8792
const WEB = `http://127.0.0.1:${WEB_PORT}`
const S3 = process.env.E2E_S3_ENDPOINT
assert.ok(S3, 'set E2E_S3_ENDPOINT')
const work = mkdtempSync(join(tmpdir(), 'donloft-moving-out-'))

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
    'Content-Security-Policy': cspWithApi(API),
  })
  createReadStream(p).pipe(res)
}).listen(WEB_PORT, '127.0.0.1')

// The customer's own bucket.
const { S3Client, CreateBucketCommand, GetObjectCommand, ListObjectsV2Command } = createRequire(
  resolve('api/package.json'),
)('@aws-sdk/client-s3')
const s3 = new S3Client({
  region: 'us-east-1',
  endpoint: S3,
  forcePathStyle: true,
  credentials: { accessKeyId: 'test', secretAccessKey: 'testsecret' },
})
const Bucket = 'mine-' + randomUUID().slice(0, 8)
await s3.send(new CreateBucketCommand({ Bucket }))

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
    DONLOFT_EXPORTS_ALLOW_LOCAL: '1',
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
  browser = await browserType.launch()
  const errors = []
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: SHOTS ? 2 : 1,
  })
  const page = await context.newPage()
  page.setDefaultTimeout(12000)
  page.on('pageerror', (e) => isFault(e) && errors.push(String(e)))
  page.on('console', (m) => {
    if (/Content Security Policy/i.test(m.text())) errors.push(m.text())
  })
  const go = (where) => page.evaluate((h) => (location.hash = h), where)
  const shot = async (name) => {
    if (!SHOTS) return
    // Let the last message go, so it doesn't cover the page.
    await page.waitForSelector('.toast', { state: 'detached' })
    await page.screenshot({ path: join(SHOTS, name + '.png') })
  }
  await page.goto(WEB + '/#signin')
  await page.fill('input', 'ama')
  await page.click('button:has-text("Continue")')
  await page.waitForSelector('text=/Welcome( back)?, ama/')
  await go('private')
  for (const [name, text] of [
    ['receipt.txt', 'Paid'],
    ['plan.txt', 'Leave'],
  ]) {
    await page
      .locator('input[type=file]:not([webkitdirectory])')
      .first()
      .setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) })
    await page.waitForSelector('text=Uploaded ' + name)
    await page.click('text=Clear finished')
    await page.waitForSelector('.trf-panel', { state: 'detached' })
  }
  await go('storage')
  await page.click('button:has-text("Set up a copy")')
  const field = (label) => page.locator('dialog[open]').getByLabel(label, { exact: true })
  await field('Storage address').fill(S3)
  await field('Bucket name').fill(Bucket)
  await field('Access key ID').fill('test')
  await field('Secret access key').fill('wrong')
  await shot('move-out-form')
  await page.click('dialog[open] button:has-text("Check and start")')
  await page.waitForSelector('dialog[open] >> text=That storage refused the keys')
  await field('Secret access key').fill('testsecret')
  await page.click('dialog[open] button:has-text("Check and start")')
  await page.waitForSelector('text=Copying to your storage')
  await page.waitForSelector('text=Everything is in your storage', { timeout: 30000 })
  await page.waitForSelector('text=2 file versions copied and checked')
  await shot('move-out-done')
  const { Contents } = await s3.send(new ListObjectsV2Command({ Bucket }))
  const receipt = Contents.find((o) => o.Key.endsWith('/Files/receipt.txt'))
  const got = await s3.send(new GetObjectCommand({ Bucket, Key: receipt.Key }))
  assert.equal(await got.Body.transformToString(), 'Paid')
  await go('activity')
  await page.waitForSelector('text=finished copying this workspace to another storage')

  // On a phone nothing sticks out, and the form can be used.
  await page.setViewportSize({ width: 320, height: 640 })
  await go('storage')
  await page.click('button:has-text("Start a new copy")')
  await page.click('dialog[open] summary')
  await shot('move-out-phone')
  const wide = await page.evaluate(() =>
    [document.documentElement, document.querySelector('dialog[open]')].some(
      (e) => e.scrollWidth > e.clientWidth + 1,
    ),
  )
  assert.equal(wide, false, 'nothing is wider than the screen')
  assert.deepEqual(errors, [])
  console.log('ok: a workspace was copied to its owner’s own storage')
} finally {
  await browser?.close()
  api.kill()
  web.close()
  s3.destroy()
}
