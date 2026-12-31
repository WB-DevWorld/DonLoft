/* global location, document, crypto */
// End-to-end: one private page for a client, with a logo, what was sent and what is asked for.
// Prerequisites: `npm run build` with NEXT_PUBLIC_API_URL=http://127.0.0.1:8797, `npm run build`
// in api/, and Playwright with Chromium. CI runs this in the e2e job.
import { spawn } from 'node:child_process'
import { createReadStream, existsSync, mkdtempSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { browserType, isFault, ownAnswers } from './browser.mjs'
import { cspWithApi } from '../../scripts/csp.mjs'

// Where to put screenshots, when asked for.
const SHOTS = process.env.E2E_SHOTS
const API = 'http://127.0.0.1:8797'
const WEB_PORT = 8791
const WEB = `http://127.0.0.1:${WEB_PORT}`
const work = mkdtempSync(join(tmpdir(), 'donloft-client-page-'))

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
    const context = await browser.newContext({
      ...ownAnswers,
      viewport,
      deviceScaleFactor: SHOTS ? 2 : 1,
    })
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
  const file = (page, name) =>
    page.locator(`.tile-main[title="${name}"], button[aria-label="Open ${name}"]`)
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

  // Ama has a logo, a file sent in a link, and a file request.
  const ama = await person('ama')
  await go(ama, 'private')
  const png = Buffer.from(
    await ama.evaluate(() => {
      const c = Object.assign(document.createElement('canvas'), { width: 300, height: 90 })
      const g = c.getContext('2d')
      g.fillStyle = '#0a7d5a'
      g.fillRect(0, 0, 300, 90)
      g.fillStyle = '#fff'
      g.font = 'bold 44px sans-serif'
      g.fillText('Harbour', 60, 60)
      return c.toDataURL('image/png').split(',')[1]
    }),
    'base64',
  )
  await ama.setInputFiles('input[type=file][multiple]:not([webkitdirectory])', [
    { name: 'harbour.png', mimeType: 'image/png', buffer: png },
    { name: 'plan.txt', mimeType: 'text/plain', buffer: Buffer.from('The plan') },
  ])
  await file(ama, 'plan.txt').waitFor()
  await file(ama, 'harbour.png').waitFor()
  // A picture this browser cannot draw shows the sign of its kind, not an empty square.
  await ama.route('**/content*', (r) =>
    r.fulfill({
      contentType: 'image/png',
      body: 'not a picture',
      headers: { 'access-control-allow-origin': WEB, 'access-control-allow-credentials': 'true' },
    }),
  )
  await ama.reload()
  const tile = ama.locator('.tile', { has: file(ama, 'harbour.png') })
  await tile.locator('.thumb svg').waitFor()
  await ama.waitForTimeout(1500)
  assert.equal(await tile.locator('.thumb img').count(), 0)
  await ama.unroute('**/content*')
  await ama.reload()
  await tile.locator('.thumb img').waitFor()
  const sent = await ama.evaluate(async (base) => {
    const h = { 'x-dev-person': 'ama', 'Content-Type': 'application/json' }
    const get = async (p) => (await fetch(base + p, { headers: h })).json()
    const s = (await get('/v1/scopes')).find((x) => x.kind === 'personal').id
    const plan = (await get(`/v1/scopes/${s}/items`)).items.find((x) => x.name === 'plan.txt')
    const r = await fetch(`${base}/v1/scopes/${s}/deliveries`, {
      method: 'POST',
      headers: { ...h, 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({
        items: [{ itemId: plan.id }],
        days: 7,
        title: 'Garden plan',
        answers: true,
      }),
    })
    return r.json()
  }, API)
  assert.ok(sent.token, JSON.stringify(sent))
  await go(ama, 'requests')
  await ama.click('button:has-text("New request")')
  await ama.getByLabel('Public request title').fill('Photos of the garden')
  await ama.click('dialog[open] >> text=Create request')
  await ama.locator('article h3', { hasText: 'Photos of the garden' }).waitFor()

  // Makes the page, and puts both on it.
  const clients = ama.locator('section[aria-label="Pages for clients"]')
  await clients.getByRole('button', { name: 'New client page' }).click()
  const form = ama.locator('dialog[open]')
  await form.getByLabel('Client', { exact: true }).fill('Kofi Mensah')
  await form.getByLabel('Your name or business').fill('Harbour Studio')
  // The logo is chosen by its picture, and one that is not there yet is uploaded on the spot.
  const seen = (page, at) =>
    page.waitForFunction((s) => {
      const i = document.querySelector(s)
      return i?.complete && i.naturalWidth > 0
    }, at)
  await form.getByRole('radio', { name: 'harbour.png' }).check()
  await seen(ama, '.logo-tiles label[title="harbour.png"] img')
  await form.getByLabel('Upload a logo').setInputFiles({
    name: 'words.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Not a picture'),
  })
  await form.getByText('Choose a PNG, JPEG or WebP picture.').waitFor()
  await form
    .getByLabel('Upload a logo')
    .setInputFiles({ name: 'mark.png', mimeType: 'image/png', buffer: png })
  await seen(ama, '.logo-tiles label[title="mark.png"] img')
  await ama.waitForFunction(
    () => document.querySelector('.logo-tiles label[title="mark.png"] input')?.checked,
  )
  assert.equal(await form.getByLabel('Client', { exact: true }).inputValue(), 'Kofi Mensah')
  await form.getByLabel('Message (optional)').fill('Everything for your garden is here.')
  await form.getByLabel('Password (optional)').fill('green gate')
  await accessible(ama, 'the form')
  if (SHOTS) await ama.screenshot({ path: join(SHOTS, 'client-form.png') })
  await form.getByRole('button', { name: 'Make page' }).click()
  const card = clients.locator('article[aria-label="Page for Kofi Mensah"]')
  await card.getByText('Nothing on it yet.').waitFor()
  for (const title of ['Garden plan', 'Photos of the garden']) {
    await card.getByLabel('Put on the page for Kofi Mensah').selectOption({ label: title })
    await card.getByRole('button', { name: 'Add' }).click()
    await card.locator('.client-items strong', { hasText: title }).waitFor()
  }
  await accessible(ama, 'the pages for clients')
  await shot(ama, 'client-pages')
  const link = await card.locator('a[href*="#client/"]').evaluate((a) => a.href)

  // Kofi has no account and a small phone.
  const kofi = await (
    await browser.newContext({
      viewport: { width: 320, height: 700 },
      deviceScaleFactor: SHOTS ? 2 : 1,
    })
  ).newPage()
  kofi.setDefaultTimeout(12000)
  kofi.on('pageerror', (e) => isFault(e) && errors.push('kofi: ' + e))
  await kofi.goto(link)
  await kofi.waitForSelector('text=This link has a password')
  await kofi.fill('.recipient-password input', 'red gate')
  await kofi.press('.recipient-password input', 'Enter')
  await kofi.waitForSelector('text=That password is not right.')
  await kofi.fill('.recipient-password input', 'green gate')
  await kofi.press('.recipient-password input', 'Enter')
  await kofi.getByRole('heading', { name: 'For Kofi Mensah' }).waitFor()
  await kofi.getByText('Harbour Studio').waitFor()
  await kofi.waitForFunction(() => {
    const i = document.querySelector('.client-page header img')
    return i?.complete && i.naturalWidth > 0
  })
  await kofi.getByText('Waiting for your answer').waitFor()
  await fits(kofi, 'a client page')
  await accessible(kofi, 'a client page')
  if (SHOTS) await kofi.screenshot({ path: join(SHOTS, 'client-page.png'), fullPage: true })

  // From there to the files, and to the request, and back.
  await kofi.getByRole('link', { name: /Garden plan/ }).click()
  const box = kofi.locator('section[aria-label="Your answer"]')
  await box.getByRole('button', { name: 'Approve' }).click()
  await box.getByLabel('Your name').fill('Kofi')
  await box.getByRole('button', { name: 'Approve these files' }).click()
  await box.getByText('Approved by Kofi').waitFor()
  await kofi.goBack()
  await kofi.locator('.client-state', { hasText: 'Approved' }).waitFor()
  await kofi.getByRole('link', { name: /Photos of the garden/ }).click()
  await kofi.locator('.dl-receive >> text=Photos of the garden').waitFor()
  await kofi.goBack()

  // Before the logo goes to Trash, its owner hears what happens. Afterwards the page says it has none.
  await go(ama, 'private')
  await file(ama, 'mark.png').waitFor()
  await file(ama, 'mark.png').click({ button: 'right' })
  await ama.click('.popup button:has-text("Move to Trash")')
  await ama.getByText('The logo goes from a client page.').waitFor()
  if (SHOTS) await ama.screenshot({ path: join(SHOTS, 'logo-trash.png') })
  await ama.locator('dialog[open]').getByRole('button', { name: 'Move to Trash' }).click()
  await file(ama, 'mark.png').waitFor({ state: 'detached' })
  await go(ama, 'requests')
  await card.getByText('· No logo').waitFor()
  await kofi.reload()
  await kofi.getByText('Harbour Studio').waitFor()
  assert.equal(await kofi.locator('.client-page header img').count(), 0)

  // Taken off, it leaves the page. Withdrawn, the page is gone, and the files keep their own link.
  await card.getByRole('button', { name: 'Take off Photos of the garden' }).click()
  await card.locator('.client-items li').nth(1).waitFor({ state: 'detached' })
  await kofi.reload()
  await kofi.getByRole('heading', { name: 'Sent to you' }).waitFor()
  assert.equal(await kofi.getByText('Photos of the garden').count(), 0)
  await ama.setViewportSize({ width: 320, height: 700 })
  await fits(ama, 'the pages for clients')
  await card.getByRole('button', { name: 'Change' }).click()
  await form.getByRole('radio', { name: 'No logo' }).waitFor()
  const over = await form.evaluate((d) => d.scrollWidth - d.clientWidth)
  assert.ok(over <= 0, 'the form scrolls sideways on a small phone')
  if (SHOTS) await ama.screenshot({ path: join(SHOTS, 'client-form-phone.png') })
  await form.getByRole('button', { name: 'Cancel' }).click()
  await card.getByRole('button', { name: 'Withdraw page' }).click()
  await ama.locator('dialog[open]').getByRole('button', { name: 'Withdraw page' }).click()
  await card.waitFor({ state: 'detached' })
  await kofi.reload()
  await kofi.waitForSelector('text=Link unavailable')
  await kofi.goto(WEB + '/#delivery/' + sent.token)
  await kofi.getByRole('heading', { name: 'Garden plan' }).waitFor()

  assert.deepEqual(errors, [])
  console.log(
    'Client page journey passed: logo by its picture and uploaded, password, a warning before the logo goes, what was sent and asked on one page, an answer shown there, things taken off, page withdrawn.',
  )
} finally {
  await browser?.close()
  api.kill()
  web.close()
}
