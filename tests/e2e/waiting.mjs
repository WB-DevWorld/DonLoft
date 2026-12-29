/* global document, history, location, window */
// End-to-end: an open page shows what other people did, Home lists what waits for this person, the
// Back button closes only what is open, and an invited person is told so before signing in.
// Prerequisites: `npm run build` with NEXT_PUBLIC_API_URL=http://127.0.0.1:8797, `npm run build`
// in api/, and Playwright with Chromium. CI runs this in the e2e job.
import { spawn } from 'node:child_process'
import { createReadStream, existsSync, mkdtempSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { browserType, isFault } from './browser.mjs'
import { cspWithApi } from '../../scripts/csp.mjs'

// Where to put screenshots, when asked for.
const SHOTS = process.env.E2E_SHOTS
const API = 'http://127.0.0.1:8797'
const WEB_PORT = 8793
const WEB = `http://127.0.0.1:${WEB_PORT}`
const work = mkdtempSync(join(tmpdir(), 'donloft-waiting-'))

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
    // Ama owns CETECH and Kojo works there. Zed belongs to another organization.
    DONLOFT_DEV_TEAMS: JSON.stringify([
      { id: 'cetech', name: 'CETECH', members: { ama: 'owner', kojo: 'member' } },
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
  const file = (page, name) => page.locator(`.tile-main[title="${name}"]`)

  // Straight to the server, as another browser of this person would.
  const as = (who) => async (method, path, body) => {
    const r = await fetch(API + '/v1' + path, {
      method,
      headers: {
        'x-dev-person': who,
        'idempotency-key': randomUUID(),
        ...(body && { 'content-type': 'application/json' }),
      },
      body: body && JSON.stringify(body),
    })
    assert.ok(r.ok, `${method} ${path}: ${r.status} ${await r.clone().text()}`)
    return r.status === 204 ? undefined : r.json()
  }
  // The page asks again when it is used, at most twice a minute. Half a minute later, she moves
  // the mouse.
  const later = async (page) => {
    await page.evaluate(() => {
      const was = Date.now
      Date.now = () => was() + 31000
    })
    await page.mouse.move(200, 300)
    await page.mouse.move(240, 320)
  }
  // What just opened gets its step in the history a moment later, and a menu that closes for a
  // dialog may take its own out first. So the step has to stay for a third of a second before Back
  // is pressed. A person is never faster than that.
  const backCloses = async (page) => {
    await page.waitForFunction(() => {
      const now = Date.now()
      if (!history.state?.layers) window.stepSince = undefined
      else window.stepSince ??= now
      return now - (window.stepSince ?? now) > 330
    })
    await page.evaluate(() => (window.stepSince = undefined))
    await page.goBack()
  }
  const waits = (page, text) => page.locator('.wt li', { hasText: text })

  const ama = await person('ama')
  const amaApi = as('ama')
  const home = (await amaApi('GET', '/scopes')).find((s) => s.kind === 'personal').id
  const folder = await amaApi('POST', `/scopes/${home}/folders`, {
    name: 'Invoices',
    parentId: null,
  })
  const ask = await amaApi('PUT', `/scopes/${home}/requests/${randomUUID()}`, {
    title: 'Send invoices',
    folderId: folder.id,
    open: true,
    expiresAt: new Date(Date.now() + 7 * 86400000).toISOString(),
  })
  const send = async (name) => {
    const r = await fetch(`${API}/v1/links/drop/${ask.token}/files`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream', 'x-file-name': name },
      body: 'From a supplier',
    })
    assert.equal(r.status, 201, await r.text())
  }

  // A file arrives while Home is open. It shows without reloading, and only this lights the bell.
  await ama.reload()
  await ama.waitForSelector('text=/Welcome( back)?, ama/')
  await ama.waitForSelector('h2:has-text("Folders")')
  const bell = ama.locator('button[aria-label="Activity"] i')
  assert.equal(await bell.count(), 0, 'what I did myself is no news to me')
  assert.equal(await waits(ama, '').count(), 0)
  await send('march.txt')
  await later(ama)
  await waits(ama, '1 new file arrived in Invoices').waitFor()
  await bell.waitFor({ state: 'attached' })
  await ama.waitForSelector('.sidebar button:has-text("Home") .badge:has-text("1")')
  await shot(ama, 'waiting-home')
  await ama.setViewportSize({ width: 390, height: 844 })
  await shot(ama, 'waiting-home-phone')
  await ama.setViewportSize({ width: 1280, height: 800 })
  await ama.click('button[aria-label^="See files"]')
  await file(ama, 'march.txt').waitFor()
  // The folder stays open while the next one arrives.
  await send('april.txt')
  await later(ama)
  await file(ama, 'april.txt').waitFor()
  await go(ama, 'home')
  await ama.waitForSelector('h1:has-text("Welcome")')
  await later(ama)
  assert.equal(await waits(ama, 'Invoices').count(), 0, 'seen in the open folder')
  await ama.click('button[aria-label="Activity"]')
  await bell.waitFor({ state: 'detached' })

  await ama.evaluate(() => (window.stayed = true))
  // Back closes the preview, then the dialog's step is gone and Back leaves the folder.
  await go(ama, 'home')
  await go(ama, 'private/' + folder.id)
  await file(ama, 'march.txt').click()
  await ama.waitForSelector('dialog[open]')
  await backCloses(ama)
  await ama.waitForSelector('dialog[open]', { state: 'detached' })
  await ama.waitForSelector('h1:has-text("Invoices")')
  // Closed with its own button, it leaves no extra step behind.
  await file(ama, 'march.txt').click()
  await ama.waitForSelector('dialog[open]')
  await ama.keyboard.press('Escape')
  await ama.waitForSelector('dialog[open]', { state: 'detached' })
  await ama.waitForFunction(() => !history.state?.layers)
  await ama.goBack()
  await ama.waitForSelector('h1:has-text("Welcome")')
  // A menu, and a dialog opened from it.
  await go(ama, 'private')
  await ama.click('button[aria-label="Actions for Invoices"]')
  await backCloses(ama)
  await ama.waitForSelector('.popup', { state: 'detached' })
  await ama.waitForSelector('h1:has-text("Private")')
  await ama.click('button[aria-label="Actions for Invoices"]')
  await ama.click('.popup >> text="Rename"')
  await ama.waitForSelector('dialog[open]')
  await backCloses(ama)
  await ama.waitForSelector('dialog[open]', { state: 'detached' })
  await ama.waitForSelector('h1:has-text("Private")')
  // From something open straight to another page: Back returns to the page before.
  await ama.click('button[aria-label="Settings"]')
  await ama.waitForSelector('dialog[open]')
  await go(ama, 'recent')
  await ama.waitForSelector('dialog[open]', { state: 'detached' })
  await ama.waitForSelector('h1:has-text("Recent")')

  // Closed and gone elsewhere in one go: the step taken out must not undo that.
  await go(ama, 'private')
  await ama.click('button[aria-label="Settings"]')
  await ama.waitForSelector('dialog[open]')
  await ama.waitForFunction(() => history.state?.layers === 1)
  await ama.keyboard.press('Escape')
  await go(ama, 'starred')
  await ama.waitForTimeout(300)
  await ama.waitForSelector('h1:has-text("Starred")')
  await ama.goBack()
  await ama.waitForSelector('h1:has-text("Private")')
  // The page was never loaded again on the way.
  assert.equal(await ama.evaluate(() => window.stayed), true)

  // A comment waits until it is answered, and opens where it was written.
  const march = (await amaApi('GET', `/scopes/${home}/items?view=all`)).items.find(
    (x) => x.name === 'march.txt',
  )
  const link = await amaApi('PUT', `/scopes/${home}/items/${march.id}/review-link`, {
    mode: 'pinned',
    days: 7,
    comments: true,
  })
  const r = await fetch(`${API}/v1/links/${link.token}/threads`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: randomUUID(), messageId: randomUUID(), text: 'Is this final?' }),
  })
  assert.equal(r.status, 201, await r.text())
  await go(ama, 'home')
  await later(ama)
  await waits(ama, 'A comment on march.txt waits for an answer').waitFor()
  await ama.click('button[aria-label^="See comments"]')
  await ama.waitForSelector('dialog[open] >> text=Is this final?')
  // They are on top of the file, and Back closes them first and the file after that.
  await ama.click('button[aria-label="Back to preview"]', { trial: true })
  await shot(ama, 'waiting-comment')
  await backCloses(ama)
  await ama.waitForSelector('dialog[open] >> text=Is this final?', { state: 'detached' })
  await ama.click('dialog[open] button:has-text("Annotate")', { trial: true })
  await backCloses(ama)
  await ama.waitForSelector('dialog[open]', { state: 'detached' })
  await ama.waitForSelector('h1:has-text("Welcome")')
  await ama.click('button[aria-label^="Take off this list"]')
  await waits(ama, 'march.txt').waitFor({ state: 'detached' })
  await ama.reload()
  await ama.waitForSelector('h2:has-text("Folders")')
  assert.equal(await waits(ama, 'march.txt').count(), 0)

  // Someone wants to join the team while Ama is in Personal: it shows there, with the team's name.
  await amaApi('POST', '/team/workspace')
  const kojo = await person('kojo', { width: 390, height: 844 })
  await go(kojo, 'team')
  await kojo.waitForSelector('text=Waiting for approval')
  await later(ama)
  await waits(ama, 'kojo wants to join the team').waitFor()
  assert.match(await waits(ama, 'kojo').textContent(), /CETECH/)
  await shot(ama, 'waiting-team')
  await ama.click('button[aria-label^="Decide"]')
  await ama.waitForSelector('button.workspace:has-text("CETECH")')
  await ama.waitForSelector('text=Waiting for you (1)')

  // An invited person reads why they are asked to sign in.
  const invite = await amaApi('POST', `/scopes/${home}/items/${march.id}/invites`, {
    role: 'viewer',
    anyone: true,
  })
  const guest = await (
    await browser.newContext({ viewport: { width: 390, height: 844 } })
  ).newPage()
  await guest.goto(WEB + '/#invite/' + invite.token)
  await guest.waitForSelector('text=You were invited')
  if (SHOTS) await guest.screenshot({ path: join(SHOTS, 'invited-phone.png') })
  await guest.fill('input', 'esi')
  await guest.click('button:has-text("Continue")')
  await file(guest, 'march.txt').waitFor()
  // What was shared is on Home, instead of an empty space.
  await go(guest, 'home')
  await guest.waitForSelector('h2:has-text("Shared with me")')
  assert.equal(await guest.locator('text=Make this space yours').count(), 0)
  await shot(guest, 'shared-on-home-phone')
  await guest.click('.received >> text=march.txt')
  await guest.waitForSelector('dialog[open]')

  // Five places in the menu, and every page is still one or two presses away.
  const reach = async (page, press) => {
    await page.reload()
    for (const [place, tabs] of [
      ['Files', ['Private', 'Shared', 'Recent', 'Starred', 'Offline', 'Media', 'Trash']],
      ['Sent', ['People and links', 'Public', 'Collections']],
      ['Requests', []],
      ['Team', []],
    ]) {
      await press(place)
      for (const tab of tabs) {
        await page.click(`.places button:has-text("${tab}")`)
        await page.waitForSelector(`.places [aria-current]:has-text("${tab}")`)
      }
    }
    for (const other of ['Activity', 'Apps', 'Storage', 'Plan & billing', 'Developers']) {
      await press('More', other)
      await page.waitForFunction(
        (h) => decodeURIComponent(location.hash) === h,
        '#' + (other === 'Plan & billing' ? 'billing' : other.toLowerCase()),
      )
    }
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    assert.ok(wide <= 0, 'no sideways scrolling')
  }
  const inMenu = (page, name) => page.locator('.sidebar nav').getByRole('button', { name })
  await reach(ama, async (name, other) => {
    const toggle = inMenu(ama, name)
    if (!other || (await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click()
    if (other) await inMenu(ama, other).click()
  })
  await shot(ama, 'menu')
  await guest.reload()
  await reach(guest, async (name, other) => {
    await guest.click('button[aria-label="Navigation"]')
    // On a phone everything shows at once, so no page is more than two presses away.
    assert.equal(await inMenu(guest, 'More').getAttribute('aria-expanded'), 'true')
    const toggle = inMenu(guest, name)
    if (!other || (await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click()
    if (other) await inMenu(guest, other).click()
  })
  await guest.click('.bottom-dock >> text=Sent')
  await guest.waitForSelector('h1:has-text("Sent")')
  await shot(guest, 'menu-phone')
  await go(ama, 'private')
  await ama.click('button.workspace')
  await ama.click('.popup >> text="Personal"')
  await ama.click('button[aria-label="Actions for Invoices"]')
  await shot(ama, 'file-menu')

  assert.deepEqual(errors, [])
  console.log('waiting: ok')
} finally {
  await browser?.close()
  api.kill()
  web.close()
}
