// End-to-end: Operations, plan limits, costs and the plan page in connected mode against the built API, in a real browser.
// Prerequisites: `npm run build` with NEXT_PUBLIC_API_URL=http://127.0.0.1:8797, `npm run build`
// in api/, and Playwright with Chromium. Run with `node --import tsx tests/e2e/operator.mjs`. CI runs this in the e2e job.
import { spawn } from 'node:child_process'
import { createReadStream, existsSync, mkdtempSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { browserType, isFault } from './browser.mjs'
import { cspWithApi } from '../../scripts/csp.mjs'
import { apiClient } from '../../lib/api.ts'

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
    await page.waitForSelector(`text=Welcome back, ${who}`)
    return page
  }
  const open = async (page, route, text) => {
    await page.goto(WEB + '/#' + route)
    await page.waitForSelector(`text=${text}`)
  }
  const upload = (page, name, size) =>
    page
      .locator('input[type=file]:not([webkitdirectory])')
      .first()
      .setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.alloc(size, 'a') })

  // Someone who is not an operator: no way in, and nothing of the company's on the page.
  const ama = await signIn('ama')
  await open(ama, 'private', 'Private')
  await upload(ama, 'big.txt', 3 * 1024 * 1024)
  await ama.waitForSelector('text=Uploaded big.txt')
  assert.equal(await ama.locator('.sidebar nav button:has-text("Operations")').count(), 0)

  // Clean up: nothing limits earlier versions until the owner has seen what would go.
  const mine = apiClient({ base: API, person: 'ama' })
  const scope = (await mine.scopes())[0].id
  const note = async () =>
    (await mine.list(scope, { view: 'all' })).find((x) => x.name === 'note.txt')
  await mine.upload(scope, new Blob(['note 1']), { name: 'note.txt', parentId: null })
  for (let n = 2; n < 13; n++)
    await mine.upload(scope, new Blob(['note ' + n]), { replace: await note() })
  await open(ama, 'storage', 'There is no limit')
  await ama.waitForSelector('.dl-cleanup dd:has-text("11 versions")')
  await ama.click('button:has-text("Set a limit")')
  const dialog = ama.locator('dialog[open]')
  // All of them were replaced a moment ago, so no choice would delete one today.
  await dialog.locator('text=Today this would delete nothing').waitFor()
  await dialog.locator('label:has-text("Always keep") select').selectOption('5')
  await dialog.locator('text=Today this would delete nothing').waitFor()
  await shot(ama, 'clean-up-limit')
  await dialog.locator('button:has-text("Save limit")').click()
  await ama.waitForSelector('text=Nothing is deleted before')
  await ama.click('button:has-text("Change limit")')
  await dialog.locator('button:has-text("End limit")').click()
  await ama.waitForSelector('text=There is no limit')
  assert.equal((await mine.versions(scope, (await note()).id)).length, 12)

  // One file's earlier versions, now. The current one stays and keeps its number.
  await ama.click('.dl-cleanup summary')
  await shot(ama, 'clean-up')
  await ama.click('button[aria-label="Delete earlier versions of note.txt"]')
  await dialog.locator('text=11 earlier versions of note.txt').waitFor()
  await shot(ama, 'clean-up-file')
  await dialog.locator('button:has-text("Delete versions")').click()
  await ama.waitForSelector('text=11 versions deleted')
  await ama.waitForSelector('.dl-cleanup dd:has-text("Nothing to remove")')
  assert.deepEqual(
    (await mine.versions(scope, (await note()).id)).map((v) => v.number),
    [12],
  )
  await open(ama, 'activity', 'deleted earlier versions of')

  // Trash says how long each item has left.
  await mine.trash(scope, await note())
  await ama.goto('about:blank')
  await open(ama, 'trash', 'Deletes in 30 days')
  await shot(ama, 'trash')
  for (const route of [
    'operations',
    'limits',
    'costs',
    'profit',
    'calculator',
    'rates',
    'providers',
  ]) {
    await open(ama, route, 'Your account is not on the list')
    assert.equal(await ama.locator('.op, .co').count(), 0, route)
  }
  await shot(ama, 'not-operator')

  // The operator adds a plan that is smaller than what ama already has.
  const jane = await signIn('jane')
  await jane.click('.sidebar nav button:has-text("Operations")')
  await jane.waitForSelector('text=Everything is working')
  await shot(jane, 'health')
  await jane.click('.op-tabs button:has-text("Workspaces and plans")')
  await jane.click('button:has-text("Add plan")')
  await jane.fill('dialog[open] label:has-text("Name") input', 'Tiny')
  await jane.fill('dialog[open] label:has-text("Storage") input', '0.002')
  await jane.fill('dialog[open] label:has-text("Days in Trash") input', '60')
  await shot(jane, 'plan')
  await jane.click('dialog[open] button:has-text("Save plan")')
  await jane.waitForSelector('.op-list dt:has-text("Tiny")')
  await jane.waitForSelector('.op-list dd:has-text("60 days in Trash")')
  const row = jane.locator('tr', { hasText: 'ama' })
  await row.locator('select').selectOption({ label: 'Tiny (2 MB)' })
  await row.locator('.op-high').waitFor()
  await shot(jane, 'plans')

  // A bill, and what it means per workspace. Income stays unknown.
  await open(jane, 'costs', 'No bill is recorded')
  await jane.click('button:has-text("Add bill")')
  await jane.fill('dialog[open] label:has-text("Supplier") input', 'Hetzner')
  await jane.fill('dialog[open] label:has-text("Amount") input', '15.49')
  await shot(jane, 'bill')
  await jane.click('dialog[open] button:has-text("Save bill")')
  await jane.waitForSelector('.op-list dd:has-text("€15.49")')
  await shot(jane, 'costs')
  await open(jane, 'profit', 'Not known')
  await jane.waitForSelector('tr:has-text("ama") td:has-text("€15.49")')
  await shot(jane, 'profit')
  await open(jane, 'calculator', 'Estimates from public')
  await shot(jane, 'calculator')
  await jane.click('.co-tabs button:has-text("Price list")')
  await jane.waitForSelector('text=Object storage prices')
  await jane.click('.co-tabs button:has-text("Providers")')
  await jane.waitForSelector('text=Provider integrations')
  await shot(jane, 'providers')

  // ama sees the plan and the usage, keeps the file, and cannot add another.
  await ama.goto('about:blank')
  await open(ama, 'billing', 'Stored on average')
  await ama.waitForSelector('.dl-billing h2:has-text("Tiny")')
  await shot(ama, 'billing')
  // The larger plan's time in Trash counts at once.
  await open(ama, 'trash', 'Deletes in 60 days')
  await open(ama, 'private', 'big.txt')
  await upload(ama, 'more.txt', 10)
  await ama.waitForSelector('text=/not enough storage/i')
  await shot(ama, 'full')

  assert.deepEqual(errors, [])
  console.log(
    'Operator journey passed: refusal, clean-up, time in Trash, health, plan limit, bill, profit, calculator, plan page.',
  )
} finally {
  await browser?.close()
  api.kill()
  web.close()
}
