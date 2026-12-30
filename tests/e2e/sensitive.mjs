/* global location, document */
// End-to-end: a file marked as an identity document loses its link, and opens for named people only.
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

// Where to put screenshots, when asked for.
const SHOTS = process.env.E2E_SHOTS
const API = 'http://127.0.0.1:8797'
const WEB_PORT = 8791
const WEB = `http://127.0.0.1:${WEB_PORT}`
const work = mkdtempSync(join(tmpdir(), 'donloft-sensitive-'))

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
    // The menu can open a moment after the click.
    await page.waitForSelector('.popup')
    await (await page.$('.popup >> text="More"'))?.click()
    await page.click(`.popup >> text=${action}`)
  }
  const fits = async (page, what) => {
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    assert.ok(wide <= 0, what + ' scrolls sideways on a small phone')
  }

  // Ama has two files and a review link to one of them, which anyone can open.
  const ama = await person('ama')
  await go(ama, 'private')
  await add(ama, [
    ['passport.txt', 'P123'],
    ['notes.txt', 'Notes'],
  ])
  await file(ama, 'notes.txt').waitFor()
  await menu(ama, 'passport.txt', 'Manage access')
  await ama.click('dialog[open] section[aria-label="Review links"] >> text=Create link')
  const link = await ama.locator('dialog[open] a[href*="#review/"]').evaluate((a) => a.href)
  await ama.click('dialog[open] >> text=Done')
  const visitor = await (await browser.newContext()).newPage()
  visitor.setDefaultTimeout(12000)
  await visitor.goto(link)
  await visitor.waitForSelector('text=passport.txt')

  // Marking it ends the link and leaves no way to make another.
  await menu(ama, 'passport.txt', 'Mark as sensitive')
  await ama.waitForSelector('dialog[open] >> text=Marking it ends every link')
  await ama.click('dialog[open] >> text=Identity document')
  await shot(ama, 'sensitive-mark')
  await ama.setViewportSize({ width: 320, height: 700 })
  await fits(ama, 'marking a file')
  await shot(ama, 'sensitive-mark-phone')
  await ama.setViewportSize({ width: 1280, height: 800 })
  await ama.click('dialog[open] button:has-text("Mark as sensitive")')
  await ama.waitForSelector('text=passport.txt is marked as sensitive')
  await visitor.reload()
  await visitor.waitForSelector('h1:has-text("Link unavailable")')
  assert.equal(await visitor.locator('text=passport.txt').count(), 0)
  await ama.click('button[aria-label="Actions for passport.txt"]')
  await ama.click('.popup >> text="More"')
  await ama.waitForSelector('.popup >> text=Sensitive document')
  assert.equal(await ama.locator('.popup >> text=/publication/').count(), 0)
  assert.equal(await ama.locator('.popup >> text=Make available offline').count(), 0)
  await ama.keyboard.press('Escape')
  await shot(ama, 'sensitive-list')

  // Shared by name only: not with whoever has the link.
  await menu(ama, 'passport.txt', '/^(Share|Manage access)$/')
  await ama.waitForSelector('dialog[open] >> text=can’t have a link that anyone can open')
  assert.equal(
    await ama.locator('dialog[open] >> text=The first person who opens the link').count(),
    0,
  )
  await ama.fill('dialog[open] input[type=email]', 'kofi@example.com')
  await ama.click('dialog[open] button:has-text("Create")')
  const invitation = await ama.inputValue('dialog[open] input[aria-label="Invitation link"]')
  await shot(ama, 'sensitive-share')
  await ama.click('dialog[open] >> text=Done')

  // Someone else with the same invitation is refused. Kofi gets it.
  const esi = await person('esi')
  await go(esi, invitation.split('#')[1])
  await esi.waitForSelector('dialog[open] h2:has-text("This invitation is for someone else")')
  await esi.keyboard.press('Escape')
  await go(esi, 'shared')
  assert.equal(await file(esi, 'passport.txt').count(), 0)
  const kofi = await person('kofi', { width: 390, height: 844 })
  await go(kofi, invitation.split('#')[1])
  await kofi.waitForSelector('text=What was shared with you is ready under Shared')
  await file(kofi, 'passport.txt').click()
  await kofi.waitForSelector('dialog[open] >> text=P123')

  // Ama sees how long Kofi has it, and that Kofi opened it.
  await ama.reload()
  await menu(ama, 'passport.txt', '/^(Share|Manage access)$/')
  await ama.waitForSelector('dialog[open] >> text=/latest version, until|only, until/')
  await ama.click('dialog[open] button[aria-label="Give kofi 30 days"]')
  await ama.waitForSelector('text=kofi can open it for 30 more days')
  await shot(ama, 'sensitive-people')
  await ama.click('dialog[open] >> text=Done')
  await menu(ama, 'passport.txt', 'Sensitive document')
  await ama.waitForSelector('dialog[open] section[aria-label="Who opened it"] >> text=kofi')
  await shot(ama, 'sensitive-opens')
  await ama.setViewportSize({ width: 320, height: 700 })
  await fits(ama, 'who opened it')
  await ama.setViewportSize({ width: 1280, height: 800 })

  // Taking the mark off does not bring the link back.
  await ama.click('dialog[open] button:has-text("Take the mark off")')
  await ama.waitForSelector('text=Took the mark off passport.txt')
  await visitor.reload()
  await visitor.waitForSelector('h1:has-text("Link unavailable")')

  assert.deepEqual(errors, [])
  console.log(
    'Sensitive file journey passed: marking ends a link, named people only, the wrong person refused, 30 days, who opened it, no link after unmarking.',
  )
} finally {
  await browser?.close()
  api.kill()
  web.close()
}
