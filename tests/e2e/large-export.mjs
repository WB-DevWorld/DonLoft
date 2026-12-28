/* global location */
// A multi-gigabyte workspace taken away as ZIP files, through the real page and API. The ZIP is read
// back by another program (Python's zipfile), because a ZIP over 4 GiB needs the format's 64-bit
// fields and a reader that shares our mistakes would not notice.
// Prerequisites: as workspace-files.mjs, python3, and about 15 GB of free disk. Takes a few minutes.
// LARGE_BYTES changes the size of the large file (default 4.3 GiB).
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { createReadStream, existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import { browserType } from './browser.mjs'

const LARGE = Number(process.env.LARGE_BYTES ?? Math.round(4.3 * 1024 ** 3))
const API = 'http://127.0.0.1:8797'
const WEB = 'http://127.0.0.1:8793'
const work = mkdtempSync(join(process.env.LARGE_DIR ?? tmpdir(), 'donloft-large-'))
const root = resolve('out')
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }
const web = createServer((req, res) => {
  let p = resolve(root, '.' + decodeURIComponent(new URL(req.url, WEB).pathname))
  if (!p.startsWith(root)) return res.writeHead(403).end()
  if (existsSync(p) && statSync(p).isDirectory()) p = join(p, 'index.html')
  if (!existsSync(p)) return res.writeHead(404).end()
  res.writeHead(200, { 'Content-Type': types[extname(p)] ?? 'application/octet-stream' })
  createReadStream(p).pipe(res)
}).listen(8793, '127.0.0.1')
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
    // This test sends parts faster than a person's connection would.
    DONLOFT_RATE_LIMIT_PER_PERSON: '0',
    DONLOFT_RATE_LIMIT_PER_IP: '0',
    DONLOFT_DEFAULT_QUOTA_BYTES: String(LARGE + 1024 ** 3),
  },
  stdio: ['ignore', 'ignore', 'inherit'],
})
const person = 'mover-' + randomUUID().slice(0, 8)
const call = async (method, path, body, headers = {}) => {
  const raw = Buffer.isBuffer(body)
  const r = await fetch(API + '/v1' + path, {
    method,
    headers: {
      'X-Dev-Person': person,
      'Idempotency-Key': randomUUID(),
      ...(body ? { 'Content-Type': raw ? 'application/octet-stream' : 'application/json' } : {}),
      ...headers,
    },
    body: raw ? body : body && JSON.stringify(body),
  })
  assert.ok(r.ok, `${method} ${path}: ${r.status} ${r.ok ? '' : await r.text()}`)
  return r.json()
}
const pattern = randomBytes(8 * 1024 ** 2)
/** Upload `bytes` of data that differs from block to block; returns its SHA-256. */
async function put(scope, name, bytes) {
  const up = await call('POST', `/scopes/${scope}/uploads`, { name, parentId: null, bytes })
  const whole = createHash('sha256')
  const parts = []
  for (let index = 1; index <= up.partCount; index++) {
    const part = pattern.subarray(0, Math.min(up.partSize, bytes - (index - 1) * up.partSize))
    part.writeUInt32LE(index, 0)
    whole.update(part)
    const sha256 = createHash('sha256').update(part).digest('hex')
    const path = `/scopes/${scope}/uploads/${up.id}/parts/${index}`
    await call('PUT', path, part, { 'X-Part-SHA256': sha256 })
    parts.push({ index, bytes: part.length, sha256 })
  }
  await call('POST', `/scopes/${scope}/uploads/${up.id}/complete`, { parts })
  return whole.digest('hex')
}
const READ = `
import hashlib, json, sys, zipfile
out = {}
with zipfile.ZipFile(sys.argv[1]) as z:
    for i in z.infolist():
        h = hashlib.sha256()
        with z.open(i) as f:
            while chunk := f.read(1 << 22):
                h.update(chunk)
        out[i.filename] = [i.file_size, h.hexdigest()]
    print(json.dumps([out, json.loads(z.read('manifest.json'))['sha256']]))
`

let browser
const began = Date.now()
const step = (what) =>
  console.log(`${((Date.now() - began) / 1000).toFixed(0).padStart(4)}s ${what}`)
try {
  for (let i = 0; ; i++) {
    if (
      await fetch(API + '/health').then(
        (r) => r.ok,
        () => false,
      )
    )
      break
    if (i > 60) throw new Error('The API did not start')
    await new Promise((r) => setTimeout(r, 500))
  }
  const scope = (await call('GET', '/scopes'))[0].id
  const want = {}
  for (const [name, bytes] of [
    ['film.bin', LARGE],
    ['a.bin', 150 * 1024 ** 2],
    ['b.bin', 150 * 1024 ** 2 + 7],
    ['note.txt', 12],
  ])
    want['Files/' + name] = [bytes, await put(scope, name, bytes)]
  step('uploaded')

  // A profile on disk, as people have: a private window keeps every download in memory.
  browser = await browserType.launchPersistentContext(join(work, 'profile'))
  const page = await browser.newPage()
  page.on('pageerror', (e) => console.error('page error:', e))
  await page.goto(WEB + '/#signin')
  await page.fill('input', person)
  await page.click('button:has-text("Continue")')
  await page.waitForSelector(`text=/Welcome( back)?, ${person}/`)
  await page.evaluate(() => (location.hash = '#storage'))
  await page.click('button:has-text("Export workspace")')
  const part = page.locator('dialog[open] button:has-text("ZIP part")')
  await part.first().waitFor()
  const got = {}
  for (let n = 0; n < (await part.count()); n++) {
    const [saved] = await Promise.all([
      Promise.race([
        page.waitForEvent('download', { timeout: 600_000 }),
        page
          .waitForSelector('dialog[open] [role=alert]', { timeout: 600_000 })
          .then(async (e) => assert.fail(`the page says: ${await e.textContent()}`)),
      ]),
      part.nth(n).click(),
    ])
    const file = join(work, `part-${n}.zip`)
    await saved.saveAs(file)
    step(`part ${n + 1}: ${statSync(file).size} bytes`)
    writeFileSync(join(work, 'read.py'), READ)
    const [entries, sums] = JSON.parse(
      execFileSync('python3', ['-I', join(work, 'read.py'), file], { maxBuffer: 2 ** 24 }),
    )
    for (const [name, sum] of Object.entries(sums)) {
      assert.equal(entries[name][1], sum, name + ' differs from the manifest')
      got[name] = entries[name]
    }
    rmSync(file)
    await page.waitForSelector('dialog[open] >> text=Download requested for part ' + (n + 1))
  }
  assert.deepEqual(got, want)
  step('Large export passed: every file came back whole, one of ' + LARGE + ' bytes among them.')
} catch (e) {
  await browser
    ?.pages()
    .at(-1)
    ?.screenshot({ path: join(tmpdir(), 'large-export.png') })
  throw e
} finally {
  await browser?.close()
  api.kill()
  web.close()
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
}
