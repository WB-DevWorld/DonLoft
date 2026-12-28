/* global document, Event, location, window */
// Taking a file back, told truthfully (docs/quality/EXPERIENCE-AUDIT.md, DL-001 to DL-006). The owner
// is never told that access ended before the server agreed, sees when it could not be confirmed,
// and keeps a record that separates online access, DonLoft's copies on devices, and saved copies.
// Run with `node --import tsx tests/e2e/withdrawal.mjs`. Prerequisites: as workspace-files.mjs.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createReadStream, existsSync, mkdtempSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import { browserType, ownAnswers } from './browser.mjs'
import { apiClient } from '../../lib/api.ts'

const API = 'http://127.0.0.1:8797'
const WEB_PORT = 8795
const WEB = `http://127.0.0.1:${WEB_PORT}`
const work = mkdtempSync(join(tmpdir(), 'donloft-withdrawal-'))
const root = resolve('out')
const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
}
const web = createServer((req, res) => {
  let p = resolve(root, '.' + decodeURIComponent(new URL(req.url, WEB).pathname))
  if (!p.startsWith(root)) return res.writeHead(403).end()
  if (existsSync(p) && statSync(p).isDirectory()) p = join(p, 'index.html')
  if (!existsSync(p)) return res.writeHead(404).end()
  res.writeHead(200, { 'Content-Type': types[extname(p)] ?? 'application/octet-stream' })
  createReadStream(p).pipe(res)
}).listen(WEB_PORT, '127.0.0.1')
const server = spawn(process.execPath, ['dist/main.js'], {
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
  const api = apiClient({ base: API, person: 'owner' })
  const scope = (await api.scopes())[0].id
  const file = async () =>
    (await api.list(scope, { view: 'all' })).find((x) => x.name === 'offer.txt')
  await api.upload(scope, new Blob(['offer one']), { name: 'offer.txt', parentId: null })
  const id = (await file()).id
  const people = Object.fromEntries(
    ['kofi', 'esi'].map((name) => [name, apiClient({ base: API, person: name })]),
  )
  for (const person of Object.values(people)) await person.scopes()

  browser = await browserType.launch()
  const visit = async (person, options = {}) => {
    const page = await (await browser.newContext({ ...ownAnswers, ...options })).newPage()
    page.setDefaultTimeout(15000)
    await page.goto(WEB + '/#signin')
    await page.fill('input', person)
    await page.click('button:has-text("Continue")')
    await page.waitForSelector(`text=/Welcome( back)?, ${person}/`)
    return page
  }
  const show = (page, hash) => page.evaluate((h) => (location.hash = h), hash)
  const until = async (what, check) => {
    for (let i = 0; !(await check()); i++) {
      if (i > 60) throw new Error('Never happened: ' + what)
      await new Promise((r) => setTimeout(r, 250))
    }
  }
  const shot = async (page, name) => {
    const dir = process.env.E2E_SHOTS
    if (dir) await page.screenshot({ path: join(dir, name + '.png') })
  }
  const owner = await visit('owner', { viewport: { width: 1280, height: 900 } })
  await show(owner, 'private')
  const manage = async () => {
    await owner.click('button[aria-label="Actions for offer.txt"]')
    await owner.click('.popup >> text=/^(Share|Manage access)$/')
    await owner.waitForSelector('dialog[open] section[aria-label="Review links"]')
  }
  const dialog = (text) => owner.waitForSelector(`dialog[open] >> text=${text}`)

  // 1. A link is not shown before the server has made it: until then its address would be wrong.
  await manage()
  let answer
  const held = new Promise((done) => (answer = done))
  await owner.route('**/review-links', async (r) => {
    if (r.request().method() === 'POST') await held
    await r.continue()
  })
  await owner.click('dialog[open] section[aria-label="Review links"] >> text=Create link')
  await owner.waitForSelector('dialog[open] button:disabled:has-text("Create link")')
  assert.equal(await owner.locator('dialog[open] a[href*="#review/"]').count(), 0)
  answer()
  const token = async () => (await file()).review?.token
  await until('the review link', token)
  await owner.waitForSelector(`dialog[open] a[href$="#review/${await token()}"]`)
  await dialog('Created review link')
  await owner.unroute('**/review-links')

  // 2. The server cannot be reached while the owner withdraws the link. It still works, so nothing
  // may say otherwise, and the reason is readable inside the open dialog.
  await owner.route(API + '/**', (r) => r.abort())
  await owner.click('dialog[open] section[aria-label="Review links"] >> text="Withdraw"')
  await dialog('DonLoft did not answer')
  await dialog('This list may be out of date')
  assert.ok(await owner.isVisible('dialog[open] >> text="Withdraw"'), 'the link is still listed')
  assert.ok(await token(), 'the link still works')
  await shot(owner, 'not-confirmed')
  // Someone opening the link meanwhile is not told that it ended.
  const guest = await (await browser.newContext(ownAnswers)).newPage()
  await guest.route(API + '/**', (r) => r.abort())
  await guest.goto(WEB + '/#review/' + (await token()))
  await guest.waitForSelector('h1:has-text("DonLoft did not answer")')
  await guest.goto(WEB + '/#gallery/any')
  await guest.waitForSelector('h1:has-text("DonLoft did not answer")')
  await guest.goto(WEB + '/#review/' + (await token()))
  await guest.unroute(API + '/**')
  await guest.click('button:has-text("Try again")')
  await guest.waitForSelector('text=offer.txt')
  // When DonLoft answers again the page finds out by itself.
  await owner.unroute(API + '/**')
  await owner.evaluate(() => window.dispatchEvent(new Event('online')))
  await owner.waitForSelector('dialog[open] >> text=may be out of date', { state: 'detached' })

  // 3. The withdrawal arrives but its answer is lost. The panel shows how things really are.
  await owner.route('**/review-links/*', async (r) => {
    await r.fetch()
    await r.abort()
  })
  await owner.click('dialog[open] section[aria-label="Review links"] >> text="Withdraw"')
  await dialog('This list now shows how things are')
  await owner.waitForSelector('dialog[open] .dl-review-link', { state: 'detached' })
  assert.equal(await token(), undefined)
  await owner.unroute('**/review-links/*')
  await owner.click('dialog[open] >> text=Done')
  // A page that could not be published says why inside the dialog, until it is read.
  await owner.click('button[aria-label="Actions for offer.txt"]')
  await owner.click('.popup >> text="Send"')
  await owner.click('dialog[open] .snd-ways >> text=Publish')
  await owner.route(API + '/**', (r) => r.abort())
  await owner.click('dialog[open] button:has-text("Publish v1")')
  await owner.waitForSelector('dialog[open] .toast >> text=DonLoft did not answer')
  assert.equal(await owner.locator('dialog[open] >> text=Unpublish').count(), 0)
  await owner.click('dialog[open] .toast button[aria-label="Dismiss"]')
  await owner.waitForSelector('text=this list may be out of date', { state: 'attached' })
  await owner.unroute(API + '/**')
  await owner.evaluate(() => window.dispatchEvent(new Event('online')))
  await owner.waitForSelector('text=this list may be out of date', { state: 'detached' })
  await owner.click('dialog[open] >> text=Done')

  // 4. Two people get the file. One opens it in two browsers, and access is withdrawn from them only.
  const e = await file()
  for (const person of Object.values(people))
    await api.grant(scope, e, (await person.me()).principalId, {
      role: 'downloader',
      versionId: e.versionId,
    })
  const read = async (page) => {
    await show(page, 'shared')
    await page.click('.tile-main[title="offer.txt"]')
    await page.waitForSelector('text=offer one')
  }
  const [phone, laptop, other] = await Promise.all([visit('kofi'), visit('kofi'), visit('esi')])
  for (const page of [phone, laptop, other]) await read(page)
  await owner.reload()
  await owner.waitForSelector('.tile-main[title="offer.txt"]')
  await manage()
  await owner.click('dialog[open] button[aria-label="Remove kofi"]')
  await dialog('waiting for 2 devices')
  await dialog('Copies they saved themselves cannot be taken back')
  await shot(owner, 'waiting')
  // Online access ended at once, for a browser that never opened it too. The other person keeps theirs.
  assert.deepEqual(await people.kofi.shared(), [])
  assert.equal((await people.esi.shared()).length, 1)
  const fresh = await visit('kofi')
  await show(fresh, 'shared')
  await fresh.waitForSelector('h1:has-text("Shared")')
  assert.equal(await fresh.locator('.tile-main[title="offer.txt"]').count(), 0)

  // 5. One device answers when it comes back, the other when its user signs out.
  await phone.evaluate(() => window.dispatchEvent(new Event('focus')))
  await phone.waitForSelector('text=offer one', { state: 'detached' })
  const left = async () =>
    (await api.access(scope, id)).find((x) => x.name === 'kofi').waitingDevices
  await until('the first device', async () => (await left()) === 1)
  await owner.click('dialog[open] >> text=Check again')
  await dialog('waiting for 1 device')
  await laptop.keyboard.press('Escape')
  await laptop.click('button[aria-label="Account menu"]')
  await laptop.click('.popup >> text=Sign out')
  await laptop.click('dialog[open] button.primary')
  await until('the second device', async () => (await left()) === 0)
  await owner.click('dialog[open] >> text=Check again')

  // 6. The record stays, and says which copies are gone and which nobody can know about.
  await owner.click('dialog[open] summary:has-text("Access that has ended (1)")')
  await dialog('/withdrawn on .* removed from 2 devices/')
  await dialog('DonLoft cannot see them')
  await owner.locator('dialog[open] .dl-past summary').scrollIntoViewIfNeeded()
  await shot(owner, 'ended')
  await owner.setViewportSize({ width: 320, height: 640 })
  const wide = await owner.evaluate(() => {
    const d = document.querySelector('dialog[open]')
    return d.scrollWidth - d.clientWidth
  })
  assert.ok(wide <= 0, 'fits a small phone')
  await owner.setViewportSize({ width: 1280, height: 900 })

  // 7. The keyboard goes back to the file it came from.
  await owner.keyboard.press('Escape')
  await owner.waitForSelector('dialog[open]', { state: 'detached' })
  await until('focus on the file', () =>
    owner.evaluate(
      () => document.activeElement?.getAttribute('aria-label') === 'Actions for offer.txt',
    ),
  )

  // 8. Sharing one version from Compare gives the server's own link, which opens.
  await api.upload(scope, new Blob(['offer two']), { replace: await file() })
  await owner.reload()
  await owner.click('.tile-main[title="offer.txt"]')
  await owner.waitForSelector('text=offer two')
  await owner.click('button[aria-label="Version history"]')
  await owner.click('button:has-text("Compare versions")')
  await owner.click('.pv-root button:has-text("Share") >> nth=-1')
  await owner.click('dialog.modal[open] button:has-text("Create review link")')
  const made = await owner.getAttribute('dialog.modal[open] a[href*="#review/"]', 'href')
  assert.ok(made.endsWith('#review/' + (await token())), made + ' is not the server’s link')

  console.log(
    'Withdrawal journey passed: link shown once real, unreachable server, lost answer, two people, three browsers, devices answer, record kept, focus, link from Compare.',
  )
} finally {
  await browser?.close()
  server.kill()
  web.close()
}
