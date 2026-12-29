/* global location, document, crypto */
// End-to-end: a client approves two files sent in one link, and the sender opens and prints the receipt.
// Prerequisites: `npm run build` with NEXT_PUBLIC_API_URL=http://127.0.0.1:8797, `npm run build`
// in api/, and Playwright with Chromium. CI runs this in the e2e job.
import { spawn } from 'node:child_process'
import { createReadStream, existsSync, mkdtempSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { browserType, isFault } from './browser.mjs'
import { cspWithApi } from '../../scripts/csp.mjs'

// Where to put screenshots, when asked for.
const SHOTS = process.env.E2E_SHOTS
const API = 'http://127.0.0.1:8797'
const WEB_PORT = 8791
const WEB = `http://127.0.0.1:${WEB_PORT}`
const work = mkdtempSync(join(tmpdir(), 'donloft-receipts-'))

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
  async function person(name, viewport = { width: 1280, height: 800 }) {
    const context = await browser.newContext({ viewport, deviceScaleFactor: SHOTS ? 2 : 1 })
    const page = await context.newPage()
    page.setDefaultTimeout(12000)
    page.on('pageerror', (e) => isFault(e) && errors.push(name + ': ' + e))
    page.on('console', (m) => {
      if (/Content Security Policy/i.test(m.text())) errors.push(m.text())
    })
    await page.goto(WEB + '/#signin')
    await page.fill('input', name)
    await page.click('button:has-text("Continue")')
    await page.waitForSelector(`text=/Welcome( back)?, ${name}/`)
    return page
  }
  // An address set while the page is still starting is put back by the router in WebKit.
  const go = async (page, where) => {
    await page.waitForSelector('.shell')
    await page.evaluate((h) => (location.hash = h), where)
  }
  const shot = async (page, name) => {
    if (!SHOTS) return
    // Let the last message go, so it doesn't cover the page.
    await page.waitForSelector('.toast', { state: 'detached' })
    await page.screenshot({ path: join(SHOTS, name + '.png'), fullPage: true })
  }
  const add = (page, files) =>
    page.setInputFiles(
      'input[type=file][multiple]:not([webkitdirectory])',
      files.map(([name, text]) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) })),
    )
  const file = (page, name) =>
    page.locator(`.tile-main[title="${name}"], button[aria-label="Open ${name}"]`)
  const menu = async (page, name, action) => {
    await page.click(`button[aria-label="Actions for ${name}"]`)
    await page.click(`.popup >> text=${action}`)
  }
  const fits = async (page, what) => {
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    assert.ok(wide <= 0, what + ' scrolls sideways on a small phone')
  }

  const accessible = async (page, what) => {
    await page.addScriptTag({ path: createRequire(import.meta.url).resolve('axe-core/axe.min.js') })
    for (const colorScheme of ['dark', 'light']) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      const problems = await page.evaluate(async () =>
        (
          await globalThis.axe.run(document, {
            runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
          })
        ).violations.map((v) => v.id + ': ' + v.nodes.map((n) => n.target).join(', ')),
      )
      assert.deepEqual(problems, [], `${what}, ${colorScheme}`)
    }
  }

  // Ama sends two files in one link and asks for approval.
  const ama = await person('ama')
  await go(ama, 'private')
  await add(ama, [
    ['logo.txt', 'A blue logo'],
    ['poster.txt', 'A tall poster'],
  ])
  await file(ama, 'poster.txt').waitFor()
  await file(ama, 'logo.txt').waitFor()
  const sent = await ama.evaluate(async (base) => {
    const h = { 'x-dev-person': 'ama', 'Content-Type': 'application/json' }
    const get = async (p) => (await fetch(base + p, { headers: h })).json()
    const s = (await get('/v1/scopes')).find((x) => x.kind === 'personal').id
    const items = (await get(`/v1/scopes/${s}/items`)).items.filter((x) => x.kind === 'file')
    const r = await fetch(`${base}/v1/scopes/${s}/deliveries`, {
      method: 'POST',
      headers: { ...h, 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({
        items: items.filter((x) => /^(logo|poster)/.test(x.name)).map((x) => ({ itemId: x.id })),
        days: 7,
        title: 'Brand for Kofi',
        answers: true,
      }),
    })
    return r.json()
  }, API)
  assert.ok(sent.token, JSON.stringify(sent))
  await ama.evaluate((h) => (location.hash = h), 'receipt/sent/' + sent.id)
  const paper = ama.locator('.receipt')
  await paper.getByRole('heading', { name: 'Brand for Kofi' }).waitFor()
  await paper.getByText('Not opened yet').waitFor()
  await paper.getByText('Asked for approval, no answer yet').waitFor()

  // Kofi has no account: takes both files as a ZIP, then approves them.
  const kofi = await (
    await browser.newContext({
      viewport: { width: 320, height: 700 },
      deviceScaleFactor: SHOTS ? 2 : 1,
      acceptDownloads: true,
    })
  ).newPage()
  kofi.setDefaultTimeout(12000)
  kofi.on('pageerror', (e) => isFault(e) && errors.push('kofi: ' + e))
  await kofi.goto(WEB + '/#delivery/' + sent.token)
  await Promise.all([kofi.waitForEvent('download'), kofi.click('text=/^Download all/')])
  const box = kofi.locator('section[aria-label="Your answer"]')
  await box.getByText('Are these files right?').waitFor()
  await box.getByRole('button', { name: 'Approve' }).click()
  await box.getByLabel('Your name').fill('Kofi Mensah')
  await box.getByLabel('Message (optional)').fill('Print them')
  await fits(kofi, 'approving a delivery')
  await accessible(kofi, 'approving a delivery')
  if (SHOTS) await kofi.screenshot({ path: join(SHOTS, 'delivery-answer.png'), fullPage: true })
  await box.getByRole('button', { name: 'Approve these files' }).click()
  await box.getByText('Approved by Kofi Mensah').waitFor()

  // The answer waits on Home and leads to the receipt. An approval that was read leaves the list.
  await ama.evaluate(() => (location.hash = 'home'))
  await ama.reload()
  const news = ama.locator('.wt li', { hasText: 'Kofi Mensah approved Brand for Kofi' })
  await news.getByRole('button', { name: /^Read answer/ }).click()

  // The receipt says what happened. Reading the page again was the same visit.
  await paper.getByText('Approved by Kofi Mensah').waitFor()
  assert.equal(new URL(ama.url()).hash, '#receipt/sent/' + sent.id)
  await ama.evaluate(() => (location.hash = 'home'))
  await Promise.all([
    ama.waitForResponse((r) => r.url().endsWith('/v1/waiting') && r.ok()),
    ama.reload(),
  ])
  await ama.locator('text=poster.txt').first().waitFor()
  assert.equal(await news.count(), 0, 'read, so not waiting any more')
  await ama.evaluate((h) => (location.hash = h), 'receipt/sent/' + sent.id)
  await ama.reload()
  await paper.getByText('Approved by Kofi Mensah').waitFor()
  await paper.getByText('Print them').waitFor()
  await paper.getByText('About logo.txt, poster.txt').waitFor()
  assert.equal(await paper.getByText(/^Once, on /).count(), 2, 'opened once, downloaded once')
  assert.equal(await paper.locator('code').count(), 2)
  await accessible(ama, 'the receipt')
  await shot(ama, 'receipt')
  await ama.emulateMedia({ media: 'print' })
  assert.ok(await paper.getByRole('button', { name: 'Back' }).isHidden(), 'no buttons on paper')
  if (SHOTS) await ama.pdf?.({ path: join(SHOTS, 'receipt.pdf') }).catch(() => {})
  await ama.emulateMedia({ media: 'screen' })

  // One file: its link is withdrawn, and the receipt stays.
  await ama.evaluate(() => (location.hash = 'private'))
  await menu(ama, 'logo.txt', '/^(Share|Manage access)$/')
  const links = ama.locator('dialog[open] section[aria-label="Review links"]')
  await links.getByRole('button', { name: 'Create link' }).click()
  await links.getByRole('link', { name: 'Receipt', exact: true }).click()
  await paper.getByRole('heading', { name: 'logo.txt' }).waitFor()
  await paper.getByText('Open until').waitFor()
  await paper.getByRole('button', { name: 'Back' }).click()
  await menu(ama, 'logo.txt', '/^(Share|Manage access)$/')
  await links.getByRole('button', { name: /^Withdraw/ }).click()
  await links.locator('article').waitFor({ state: 'detached' })
  await links.getByRole('link', { name: 'Receipts of all links' }).click()
  await paper.getByText('ended before its last day').waitFor()
  await ama.setViewportSize({ width: 320, height: 700 })
  await fits(ama, 'a receipt')

  // Nobody else reads it.
  const esi = await person('esi')
  await esi.evaluate((h) => (location.hash = h), 'receipt/sent/' + sent.id)
  await esi.getByText('No receipt here, or not one for you.').waitFor()

  assert.deepEqual(errors, [])
  console.log(
    'Receipts journey passed: two files approved in one link, opened and downloaded counted once, printable, kept after the link ended, closed to others.',
  )
} finally {
  await browser?.close()
  api.kill()
  web.close()
}
