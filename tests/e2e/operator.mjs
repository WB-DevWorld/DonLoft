// End-to-end: Operations, plan limits, costs and the plan page in connected mode against the built API, in a real browser.
// Prerequisites: `npm run build` with NEXT_PUBLIC_API_URL=http://127.0.0.1:8797, `npm run build`
// in api/, and Playwright with Chromium. CI runs this in the e2e job.
import { spawn } from 'node:child_process'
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
  await jane.click('dialog[open] button:has-text("Save plan")')
  await jane.waitForSelector('.op-list dt:has-text("Tiny")')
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
  await open(ama, 'private', 'big.txt')
  await upload(ama, 'more.txt', 10)
  await ama.waitForSelector('text=/not enough storage/i')
  await shot(ama, 'full')

  assert.deepEqual(errors, [])
  console.log(
    'Operator journey passed: refusal, health, plan limit, bill, profit, calculator, plan page.',
  )
} finally {
  await browser?.close()
  api.kill()
  web.close()
}
