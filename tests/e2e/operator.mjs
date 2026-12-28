// End-to-end: Operations, plan limits, costs and the plan page in connected mode against the built API, in a real browser.
// Prerequisites: `npm run build` with NEXT_PUBLIC_API_URL=http://127.0.0.1:8797, `npm run build`
// in api/, and Playwright with Chromium. Run with `node --import tsx tests/e2e/operator.mjs`. CI runs this in the e2e job.
import { spawn } from 'node:child_process'
import { createReadStream, existsSync, mkdtempSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { browserType, isFault, ownAnswers } from './browser.mjs'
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
    const context = await browser.newContext({
      ...ownAnswers,
      viewport: { width: 1280, height: 800 },
    })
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
  await ama.click('.sidebar nav button[aria-expanded=false]:has-text("More")')
  assert.equal(await ama.locator('.sidebar nav button:has-text("Operations")').count(), 0)

  // Clean up: nothing limits earlier versions until the owner has seen what would go.
  const mine = apiClient({ base: API, person: 'ama' })
  const amas = (await mine.scopes())[0].id
  const note = async () =>
    (await mine.list(amas, { view: 'all' })).find((x) => x.name === 'note.txt')
  await mine.upload(amas, new Blob(['note 1']), { name: 'note.txt', parentId: null })
  for (let n = 2; n < 13; n++)
    await mine.upload(amas, new Blob(['note ' + n]), { replace: await note() })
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
  assert.equal((await mine.versions(amas, (await note()).id)).length, 12)

  // One file's earlier versions, now. The current one stays and keeps its number.
  await ama.click('.dl-cleanup summary')
  await shot(ama, 'clean-up')
  await ama.click('button[aria-label="Delete earlier versions of note.txt"]')
  await dialog.locator('text=11 earlier versions of note.txt').waitFor()
  await shot(ama, 'clean-up-file')
  await dialog.locator('button:has-text("Delete forever")').click()
  await ama.waitForSelector('text=11 versions deleted')
  await ama.waitForSelector('.dl-cleanup dd:has-text("Nothing to remove")')
  assert.deepEqual(
    (await mine.versions(amas, (await note()).id)).map((v) => v.number),
    [12],
  )
  await open(ama, 'activity', 'deleted earlier versions of')

  // Trash says how long each item has left.
  await mine.trash(amas, await note())
  await ama.goto('about:blank')
  await open(ama, 'trash', 'Deletes in 30 days')
  await shot(ama, 'trash')
  for (const route of [
    'operations',
    'limits',
    'weeks',
    'costs',
    'profit',
    'calculator',
    'rates',
    'providers',
    'reports',
    'support',
    'records',
  ]) {
    await open(ama, route, 'Your account is not on the list')
    assert.equal(await ama.locator('.op, .co').count(), 0, route)
  }
  await shot(ama, 'not-operator')

  // The operator adds a plan that is smaller than what ama already has.
  const jane = await signIn('jane')
  await jane.click('.sidebar nav button[aria-expanded=false]:has-text("More")')
  await jane.click('.sidebar nav button:has-text("Operations")')
  await jane.waitForSelector('text=Everything is working')
  await shot(jane, 'health')

  // Damaged copies. Real damage takes a day to be found, so the page gets made-up answers here;
  // api/tests/reread.test.ts tests the server.
  const damagePath = '**/v1/operator/storage/damage**'
  const copy = {
    workspaceId: '00000000-0000-4000-8000-000000000001',
    storage: 'local-disk',
    key: 'content/00000000-0000-4000-8000-000000000001/00000000-0000-4000-8000-000000000009',
    bytes: 2048,
    found: 'contents',
    foundAt: new Date().toISOString(),
    deleting: false,
  }
  const only = { ...copy, copyId: '00000000-0000-4000-8000-000000000003', served: true, others: [] }
  const replaced = {
    ...copy,
    copyId: '00000000-0000-4000-8000-000000000002',
    served: false,
    others: ['second-provider'],
  }
  await jane.route(damagePath, (route) => {
    const headers = {
      'access-control-allow-origin': WEB,
      'access-control-allow-credentials': 'true',
      'access-control-allow-headers':
        route.request().headers()['access-control-request-headers'] ?? '',
    }
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    if (route.request().method() === 'POST') {
      assert.ok(route.request().url().endsWith(`/${replaced.copyId}/delete`))
      replaced.deleting = true
    }
    return route.fulfill({ headers, json: { items: [replaced, only] } })
  })
  await jane.reload()
  await jane.waitForSelector('text=People get the good copy on second-provider.')
  await jane.waitForSelector('text=This is the only copy, and people get it.')
  const remove = jane.locator('button:has-text("Delete the damaged copy")')
  assert.equal(await remove.count(), 1, 'the only copy cannot go')
  await shot(jane, 'damaged')
  await remove.click()
  await jane.waitForSelector(
    'dialog[open]:has-text("first reads the good copy on second-provider")',
  )
  await shot(jane, 'damaged-delete')
  await jane.click('dialog[open] button:has-text("Delete it")')
  await jane.waitForSelector('text=Goes once the good copy has been read again.')
  assert.equal(await remove.count(), 0)
  await jane.unroute(damagePath)
  await jane.reload()
  await jane.waitForSelector('text=Everything is working')
  assert.equal(await jane.locator('h2:text-is("Damaged copies")').count(), 0)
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

  // The daily limit on links and public pages, without touching the server.
  await jane.waitForSelector('.op-list dd:has-text("50 GB a day")')
  await jane.click('button[aria-label="Change the daily limit"]')
  await jane.fill('dialog[open] input[inputmode="decimal"]', '')
  await jane.click('dialog[open] button:has-text("Save limit")')
  await jane.waitForSelector('dialog[open] [role="alert"]')
  await jane.fill('dialog[open] input[inputmode="decimal"]', '20')
  await shot(jane, 'public-limit')
  await jane.click('dialog[open] button:has-text("Save limit")')
  await jane.waitForSelector('.op-list dd:has-text("20 GB a day")')
  await shot(jane, 'public-limit-saved')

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
  await open(jane, 'weeks', 'What people do each week')
  assert.equal(await jane.locator('.op-table tbody tr').count(), 12)
  assert.equal(await jane.locator('td:has-text("Not known")').count(), 12)
  await shot(jane, 'weeks')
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

  // A visitor reports a public page. Staff block the file, its owner is told, and the block is lifted.
  const call = async (method, path, body) => {
    const r = await fetch(API + '/v1' + path, {
      method,
      headers: {
        'X-Dev-Person': 'ama',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    assert.ok(r.ok, `${path} ${r.status}`)
    return r.json()
  }
  const scope = (await call('GET', '/scopes'))[0].id
  const file = (await call('GET', `/scopes/${scope}/items`)).items.find((x) => x.name === 'big.txt')
  const { id: token } = await call('PUT', `/scopes/${scope}/items/${file.id}/publication`, {
    versionId: file.versionId,
  })
  const visitor = await (
    await browser.newContext({ viewport: { width: 1280, height: 800 } })
  ).newPage()
  visitor.on('pageerror', (e) => isFault(e) && errors.push(String(e)))
  await open(visitor, 'public/' + token, 'big.txt')
  await visitor.click('button:has-text("Report this file")')
  await visitor.check('dialog[open] label:has-text("A scam") input')
  await visitor.fill('dialog[open] textarea', 'It asks for a card number')
  await shot(visitor, 'report')
  await visitor.click('dialog[open] button:has-text("Send report")')
  await visitor.waitForSelector('text=Report received')

  await open(jane, 'operations', 'Open the reports')
  await jane.click('button:has-text("Open the reports")')
  await jane.click('button[aria-label^="Open report: A scam"]')
  await jane.waitForSelector('text=It asks for a card number')
  await shot(jane, 'one-report')
  await jane.click('button:has-text("Block this file")')
  await shot(jane, 'block')
  await jane.click('dialog[open] button:has-text("Block file")')
  await jane.waitForSelector('text=No report waits for a decision')
  await jane.waitForSelector('text=Owner told: We blocked this file')
  await shot(jane, 'reports')

  await visitor.reload()
  await visitor.waitForSelector('text=/not available|unavailable|withdrawn/i')
  assert.equal(await visitor.locator('text=big.txt').count(), 0)
  await ama.goto('about:blank')
  await open(ama, 'private', 'DonLoft blocked sharing here')
  await shot(ama, 'blocked')

  await open(jane, 'support', 'Find what a customer asks about')
  await jane.fill('input[aria-label="Link or ID"]', `${WEB}/#public/${token}`)
  await jane.click('button:has-text("Find")')
  await jane.waitForSelector('h2:has-text("Uploads of this file")')
  assert.equal(await jane.locator('text=big.txt').count(), 0, 'support sees no file name')
  await shot(jane, 'support')
  await jane.click('button:has-text("Lift")')
  await jane.click('dialog[open] button:has-text("Lift block")')
  await jane.waitForSelector('h2:has-text("Blocked in this workspace")', { state: 'detached' })
  await visitor.reload()
  await visitor.waitForSelector('text=big.txt')

  // A suspended workspace can be read and not changed.
  await jane.click('button:has-text("Suspend workspace")')
  await jane.click('dialog[open] button:has-text("Suspend workspace")')
  await jane.waitForSelector('dd:has-text("Suspended")')
  await ama.goto('about:blank')
  await open(ama, 'private', 'DonLoft suspended this workspace')
  await ama.waitForSelector('text=big.txt')
  await shot(ama, 'suspended')
  await open(jane, 'records', 'Blocked something')
  await jane.waitForSelector('text=Looked something up for support')
  await shot(jane, 'records')

  assert.deepEqual(errors, [])
  console.log(
    'Operator journey passed: refusal, clean-up, time in Trash, health, damaged copies, plan limit, bill, profit, calculator, plan page, report, block, support, suspension, records.',
  )
} finally {
  await browser?.close()
  api.kill()
  web.close()
}
