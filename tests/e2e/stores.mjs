// End-to-end: storage rules, moving files between two storages and a second copy, in a real browser.
// E2E_S3_ENDPOINT is an S3-compatible server (scripts/test-s3.sh) that plays the second provider.
// Prerequisites: `npm run build` with NEXT_PUBLIC_API_URL=http://127.0.0.1:8797, `npm run build`
// in api/, and Playwright with Chromium. CI runs this in the e2e job.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { createReadStream, existsSync, mkdtempSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { browserType, isFault } from './browser.mjs'
import { cspWithApi } from '../../scripts/csp.mjs'

const API = 'http://127.0.0.1:8797'
const WEB_PORT = 8796
const WEB = `http://127.0.0.1:${WEB_PORT}`
const work = mkdtempSync(join(tmpdir(), 'donloft-e2e-'))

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

// The second provider's bucket.
const endpoint = process.env.E2E_S3_ENDPOINT
assert.ok(endpoint, 'Set E2E_S3_ENDPOINT')
const { S3Client, CreateBucketCommand } = createRequire(resolve('api/package.json'))(
  '@aws-sdk/client-s3',
)
const keys = { accessKeyId: 'test', secretAccessKey: 'testsecret' }
const bucket = `donloft-second-${randomUUID().slice(0, 8)}`
await new S3Client({
  region: 'us-east-1',
  endpoint,
  forcePathStyle: true,
  credentials: { ...keys },
}).send(new CreateBucketCommand({ Bucket: bucket }))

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
    DONLOFT_OPERATORS: 'jane',
    DONLOFT_EXTRA_STORES: JSON.stringify([
      {
        account: 'second-provider',
        bucket,
        endpoint,
        region: 'us-east-1',
        forcePathStyle: true,
        ...keys,
      },
    ]),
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
  // E2E_SHOTS names a folder for pictures of each page.
  const shots = process.env.E2E_SHOTS
  const shot = async (page, name) => {
    if (!shots) return
    const { width } = page.viewportSize()
    await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.screenshot({ path: join(shots, `${name}-phone.png`), fullPage: true })
    await page.setViewportSize({ width, height: 800 })
  }
  const signIn = async (who) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    const page = await context.newPage()
    page.on('pageerror', (e) => isFault(e) && errors.push(String(e)))
    await page.goto(WEB + '/#signin')
    await page.fill('input', who)
    await page.click('button:has-text("Continue")')
    await page.waitForSelector(`text=/Welcome( back)?, ${who}/`)
    return page
  }
  const open = async (page, route, text) => {
    await page.goto(WEB + '/#' + route)
    await page.waitForSelector(`text=${text}`)
  }

  const ama = await signIn('ama')
  await ama.goto(WEB + '/#private')
  for (const [name, text] of [
    ['clip.mp4', 'a video'],
    ['notes.txt', 'some notes'],
  ]) {
    await ama
      .locator('input[type=file]:not([webkitdirectory])')
      .first()
      .setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) })
    await ama.waitForSelector(`text=Uploaded ${name}`)
  }

  const jane = await signIn('jane')
  await open(jane, 'operations', 'Everything is working')
  await jane.waitForSelector('text=Files a rule sends here')
  // The first check comes a few seconds after the start.
  for (let i = 0; !(await jane.locator('text=/second-provider: worked at/').count()); i++) {
    assert.ok(i < 20, 'the storage was not checked')
    await jane.waitForTimeout(1000)
    await jane.click('button:has-text("Check again")')
  }
  await jane.click('.op-tabs button:has-text("Where files go")')
  await jane.waitForSelector('text=Every file is where the rules want it.')

  // One rule for videos, one that keeps a second copy of everything else.
  const save = async (name, fill) => {
    await jane.click('button:has-text("Add rule")')
    await jane.fill('dialog[open] label:has-text("Name") input', name)
    await fill()
    await jane.click('dialog[open] button:has-text("Save rule")')
    await jane.waitForSelector(`.op-rules strong:text-is("${name}")`)
  }
  const pick = (label, value) =>
    jane.locator('dialog[open] label', { hasText: label }).locator('select').selectOption(value)
  await save('Everything twice', async () => {
    await pick('Keep them on', 'local-disk')
    await pick('Second copy', 'second-provider')
  })
  await save('Videos', async () => {
    await pick('What', 'video')
    await jane.click('dialog[open] summary')
    await shot(jane, 'rule')
  })
  await jane.waitForSelector('text=Never used, because')
  await jane.click('button[aria-label="Move Videos up"]')
  await jane.waitForSelector('.op-rules li:first-child:has-text("Videos: kept on second-provider")')
  assert.equal(await jane.locator('text=Never used, because').count(), 0)
  await jane.waitForSelector('dl div:has-text("To move") dd:has-text("1 file, 7 B")')
  await jane.waitForSelector('dl div:has-text("Second copies to make") dd:has-text("1 file, 10 B")')
  await shot(jane, 'placement')

  await jane.click('button:has-text("Start moving files")')
  for (let i = 0; ; i++) {
    if (await jane.locator('text=Every file is where the rules want it.').count()) break
    assert.ok(i < 60, 'the files did not move')
    await jane.waitForTimeout(1000)
    await jane.click('button:has-text("Check again")')
  }
  await jane.waitForSelector('dl div:has-text("Second copies") dd:has-text("1 file, 10 B")')
  await jane.waitForSelector('dl div:has-text("Old copies") dd:has-text("1 file, 7 B")')
  await shot(jane, 'moved')

  // The owner notices nothing: the file opens as before, and no page names a provider.
  await ama.reload()
  await ama.waitForSelector('text=clip.mp4')
  const files = await ama.evaluate(async (api) => {
    const head = { 'X-Dev-Person': 'ama' }
    const scope = (await (await fetch(api + '/v1/scopes', { headers: head })).json())[0].id
    const list = await (await fetch(`${api}/v1/scopes/${scope}/items`, { headers: head })).text()
    const clip = JSON.parse(list).items.find((f) => f.name === 'clip.mp4')
    const url = `${api}/v1/scopes/${scope}/items/${clip.id}/versions/${clip.versionId}/content`
    return { list, text: await (await fetch(url, { headers: head })).text() }
  }, API)
  assert.equal(files.text, 'a video')
  assert.ok(!files.list.includes('second-provider'))
  assert.ok(!(await ama.content()).includes('second-provider'))

  assert.deepEqual(errors, [])
  console.log(
    'Storage journey passed: rules, order, moving, second copy, and nothing changed for the owner.',
  )
} finally {
  await browser?.close()
  api.kill()
  web.close()
}
