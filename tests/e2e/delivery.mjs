/* global location, document, crypto */
// End-to-end: 20 files in one link, opened on a phone by somebody without an account.
// Prerequisites: `npm run build` with NEXT_PUBLIC_API_URL=http://127.0.0.1:8797, `npm run build`
// in api/, and Playwright with Chromium. CI runs this in the e2e job.
import { spawn } from 'node:child_process'
import { createReadStream, existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { unzipSync } from 'fflate'
import { browserType, isFault, ownAnswers, savedName } from './browser.mjs'
import { cspWithApi } from '../../scripts/csp.mjs'

// Where to put screenshots, when asked for.
const SHOTS = process.env.E2E_SHOTS
const API = 'http://127.0.0.1:8797'
const WEB_PORT = 8791
const WEB = `http://127.0.0.1:${WEB_PORT}`
const work = mkdtempSync(join(tmpdir(), 'donloft-delivery-'))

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
      viewport,
      deviceScaleFactor: SHOTS ? 2 : 1,
      ...ownAnswers,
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
  const fits = async (page, what) => {
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    assert.ok(wide <= 0, what + ' scrolls sideways on a small phone')
  }

  // Ama has 20 files, two of them pictures, and sends them all.
  const ama = await person('ama')
  await go(ama, 'private')
  const picture = readFileSync('public/media/coast.jpg')
  const names = Array.from({ length: 20 }, (_, i) =>
    i < 2 ? `Photo ${i + 1}.jpg` : `Report ${String(i + 1).padStart(2, '0')}.txt`,
  )
  await ama.setInputFiles(
    'input[type=file][multiple]:not([webkitdirectory])',
    names.map((name, i) =>
      i < 2
        ? { name, mimeType: 'image/jpeg', buffer: Buffer.concat([picture, Buffer.from([i])]) }
        : { name, mimeType: 'text/plain', buffer: Buffer.from('Contents of ' + name) },
    ),
  )
  const as = { 'X-Dev-Person': 'ama' }
  const call = async (method, path, body, extra) => {
    const r = await fetch(API + '/v1' + path, {
      method,
      headers: {
        ...as,
        ...extra,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(method === 'POST' || extra ? { 'Idempotency-Key': crypto.randomUUID() } : {}),
      },
      body: body && JSON.stringify(body),
    })
    assert.ok(r.ok, `${method} ${path}: ${r.status}`)
    return r.status === 204 ? undefined : r.json()
  }
  const [{ id: scope }] = await call('GET', '/scopes')
  let files = []
  for (let i = 0; files.length < 20; i++) {
    assert.ok(i < 60, 'The uploads did not finish')
    await new Promise((r) => setTimeout(r, 500))
    files = (await call('GET', `/scopes/${scope}/items?limit=100`)).items
  }
  const deliveries = async () => (await call('GET', `/scopes/${scope}/deliveries`)).items
  const send = (more) =>
    call('POST', `/scopes/${scope}/deliveries`, {
      items: files.map((f) => ({ itemId: f.id })),
      days: 7,
      ...more,
    })
  await ama.waitForSelector('button[aria-label="Actions for Report 20.txt"]')
  const menu = async (name, action) => {
    await ama.click(`button[aria-label="Actions for ${name}"]`)
    // What people do less often is under More.
    const row = ama.locator(`.popup >> text="${action}"`)
    if (!(await row.count())) await ama.click('.popup >> text="More"')
    await row.click()
  }
  await menu('Photo 1.jpg', 'Select')
  await ama.click('.selection >> text=Select all')
  await ama.click('.selection button:has-text("Send")')
  await ama.waitForSelector('dialog[open] >> text=20 items')
  await shot(ama, 'send')
  await ama.click('dialog[open] summary:has-text("Title, message")')
  await ama.fill('dialog[open] label:has-text("Title") input', 'Finished work for the Harbour shop')
  await ama.fill(
    'dialog[open] label:has-text("Message") textarea',
    'Everything is here.\nTell me what you think.',
  )
  // The answer to the first try is lost. Trying again finds the same link and makes no second one.
  let lost = 0
  await ama.route('**/deliveries', async (r) => {
    if (r.request().method() !== 'POST' || lost++) return r.continue()
    await r.fetch()
    await r.abort()
  })
  await ama.click('dialog[open] button:has-text("Create link")')
  await ama.waitForSelector('dialog[open] [role=alert] >> text=DonLoft did not answer')
  await ama.click('dialog[open] button:has-text("Create link")')
  await ama.waitForSelector('dialog[open] >> text=Your link is ready')
  await shot(ama, 'send-ready')
  const link = await ama.inputValue('dialog[open] input[aria-label="Link"]')
  const [sent, ...others] = await deliveries()
  assert.equal(others.length, 0)
  assert.equal(link, `${WEB}/#delivery/${sent.token}`)
  await ama.click('dialog[open] >> text=Done')

  // On a phone, without an account.
  const visitor = async (viewport) => {
    const context = await browser.newContext({ viewport, deviceScaleFactor: SHOTS ? 2 : 1 })
    const page = await context.newPage()
    page.setDefaultTimeout(12000)
    page.on('pageerror', (e) => isFault(e) && errors.push('visitor: ' + e))
    page.on('console', (m) => {
      if (/Content Security Policy/i.test(m.text())) errors.push(m.text())
    })
    return page
  }
  const kofi = await visitor({ width: 390, height: 844 })
  await kofi.goto(link)
  await kofi.waitForSelector('h1:has-text("Finished work for the Harbour shop")')
  await kofi.waitForSelector('text=20 files')
  assert.equal(await kofi.locator('.dlv li').count(), 20)
  await kofi.waitForSelector('.dlv-look img')
  await fits(kofi, 'a delivery')
  await shot(kofi, 'delivery-phone')
  await kofi.setViewportSize({ width: 320, height: 640 })
  await fits(kofi, 'a delivery at 320 pixels')
  await kofi.addScriptTag({ path: createRequire(import.meta.url).resolve('axe-core/axe.min.js') })
  const problems = await kofi.evaluate(async () =>
    (
      await globalThis.axe.run(document, {
        runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
      })
    ).violations.map((v) => v.id + ': ' + v.nodes.map((n) => n.target).join(', ')),
  )
  assert.deepEqual(problems, [])
  await kofi.setViewportSize({ width: 390, height: 844 })
  await kofi.click('.dlv-open:has-text("Report 03.txt")')
  await kofi.waitForSelector('dialog[open] >> text=Contents of Report 03.txt')
  await kofi.keyboard.press('Escape')

  // One file, and all of them in one ZIP.
  const saved = async (page, press) => {
    const [file] = await Promise.all([page.waitForEvent('download'), press()])
    return { name: savedName(file), bytes: readFileSync(await file.path()) }
  }
  const one = await saved(kofi, () => kofi.click('button[aria-label="Download Report 04.txt"]'))
  assert.equal(one.name, 'Report 04.txt')
  assert.equal(one.bytes.toString(), 'Contents of Report 04.txt')
  const all = await saved(kofi, () => kofi.click('button:has-text("Download all")'))
  assert.equal(all.name, 'Finished work for the Harbour shop.zip')
  const inside = unzipSync(all.bytes)
  assert.deepEqual(Object.keys(inside).sort(), [...names].sort())
  assert.equal(Buffer.from(inside['Report 20.txt']).toString(), 'Contents of Report 20.txt')

  // The sender ends it while the page is still open: the page says so, and nothing is downloaded.
  await menu('Report 03.txt', 'Manage access')
  await shot(ama, 'send-manage')
  await ama.click('dialog[open] section[aria-label="Links you sent"] >> text="Withdraw"')
  await ama.waitForSelector('text=Withdrew the link to Finished work')
  await ama.click('dialog[open] >> text=Done')
  await kofi.click('button:has-text("Download all")')
  await kofi.waitForSelector('h1:has-text("Link unavailable")')
  assert.equal(await kofi.locator('text=Report 03.txt').count(), 0)

  // A password, and a limit of one person.
  const word = ['harbour', 7].join('-')
  const locked = await send({ password: word, maxDownloads: 1 })
  const esi = await visitor({ width: 1280, height: 800 })
  await esi.goto(`${WEB}/#delivery/${locked.token}`)
  await esi.waitForSelector('h1:has-text("This link has a password")')
  await esi.fill('input[type=password]', 'wrong-one')
  await esi.click('text=Open link')
  await esi.waitForSelector('text=That password is not right')
  await esi.fill('input[type=password]', word)
  await esi.click('text=Open link')
  await esi.waitForSelector('text=This link has a download limit')
  await shot(esi, 'delivery-limited')
  await saved(esi, () => esi.click('button[aria-label="Download Report 05.txt"]'))
  await saved(esi, () => esi.click('button:has-text("Download all")'))
  const late = await visitor({ width: 390, height: 844 })
  await late.goto(`${WEB}/#delivery/${locked.token}`)
  await late.fill('input[type=password]', word)
  await late.click('text=Open link')
  await late.waitForSelector('h1:has-text("Download limit reached")')

  // Somebody new: from Home to a link and to what the receiver sees, without looking for anything.
  const yaw = await person('yaw')
  await yaw.setViewportSize({ width: 390, height: 844 })
  await yaw.waitForSelector('h1:has-text("Welcome, yaw")')
  await shot(yaw, 'first-file')
  const [chooser] = await Promise.all([
    yaw.waitForEvent('filechooser'),
    yaw.click('button:has-text("Choose files")'),
  ])
  await chooser.setFiles([
    { name: 'First.txt', mimeType: 'text/plain', buffer: Buffer.from('My first file') },
  ])
  await yaw.click('dialog[open] button:has-text("Create link")')
  await yaw.waitForSelector('dialog[open] >> text=Your link is ready')
  const [theirs] = await Promise.all([
    yaw.waitForEvent('popup'),
    yaw.click('dialog[open] >> text=See what they see'),
  ])
  await theirs.waitForSelector('h1:has-text("First.txt")')
  await yaw.click('dialog[open] >> text=Done')
  await yaw.waitForSelector('h1:has-text("Welcome back, yaw")')
  assert.equal(await yaw.locator('text=Send your first file').count(), 0)

  // Somebody can report it, and can start sending files too.
  await esi.click('button:has-text("Report this link")')
  await esi.check('dialog[open] input[type=radio] >> nth=0')
  await esi.click('dialog[open] button:has-text("Send report")')
  await esi.click('dialog[open] footer >> text=Close')
  await esi.click('text=Send your own files like this')
  await esi.waitForSelector('text=Get started with DonLoft')

  // On a phone: one file with its three ways, and a sensitive one that only goes to named people.
  await ama.setViewportSize({ width: 320, height: 700 })
  await menu('Photo 1.jpg', 'Send')
  for (const way of ['Invite a person', 'Publish', 'Send a link']) {
    await ama.click(`dialog[open] .snd-ways >> text=${way}`)
    await ama.waitForSelector(`dialog[open] button[aria-pressed=true]:has-text("${way}")`)
    await fits(ama, way)
  }
  await shot(ama, 'send-phone')
  await call('POST', `/scopes/${scope}/client-pages`, {
    name: 'Harbour shop',
    sender: 'Ama Designs',
    days: 90,
  })
  await ama.check('dialog[open] label:has-text("Ask for approval") input')
  await ama.click('dialog[open] button:has-text("Create link")')
  await ama.waitForSelector('dialog[open] >> text=Your link is ready')
  await ama.selectOption('dialog[open] select', 'Harbour shop')
  await fits(ama, 'a link that was made')
  await ama.click('dialog[open] button:has-text("Add")')
  await ama.waitForSelector('dialog[open] >> text=On the page for Harbour shop.')
  await shot(ama, 'send-made-phone')
  const asked = (await ama.inputValue('dialog[open] input[aria-label="Link"]')).split('/').at(-1)
  await ama.click('dialog[open] >> text=Done')

  // The client approves it, the panel says so, and its receipt is one press away.
  await late.goto(`${WEB}/#delivery/${asked}`)
  const box = late.locator('section[aria-label="Your answer"]')
  await box.getByRole('button', { name: 'Approve' }).click()
  await box.getByLabel('Your name').fill('Kofi Mensah')
  await box.getByRole('button', { name: /^Approve th/ }).click()
  await box.getByText('Approved by Kofi Mensah').waitFor()
  await menu('Photo 1.jpg', 'Manage access')
  const row = ama.locator('dialog[open] section[aria-label="Links you sent"] article')
  await row.getByText('Approved', { exact: true }).waitFor()
  await fits(ama, 'links that were sent')
  await row.locator('a:has-text("Receipt")').first().click()
  await ama.waitForSelector('.receipt >> text=Approved by Kofi Mensah')
  await ama.goto(WEB + '/#private')
  await call(
    'PUT',
    `/scopes/${scope}/items/${files.find((f) => f.name === 'Photo 2.jpg').id}/sensitivity`,
    { kind: 'identity' },
    { 'If-Match': `"${files.find((f) => f.name === 'Photo 2.jpg').revision}"` },
  )
  await ama.reload()
  await menu('Photo 2.jpg', 'Send')
  await ama.waitForSelector('dialog[open] >> text=Invite someone')
  assert.equal(await ama.locator('dialog[open] .snd-ways').count(), 0)
  await ama.click('dialog[open] >> text=Done')
  // With others, it is left out and named.
  await menu('Photo 1.jpg', 'Select')
  await ama.click('.selection >> text=Select all')
  await ama.click('.selection button:has-text("Send")')
  await ama.click('dialog[open] button:has-text("Create link")')
  await ama.waitForSelector('dialog[open] [role=alert] >> text=Photo 2.jpg: marked as')
  await ama.click('dialog[open] >> text=Done')
  // Make private takes one file out of every link.
  await menu('Photo 1.jpg', 'Manage access')
  await ama.click('dialog[open] button:has-text("Make private")')
  await ama.click('dialog[open] button:has-text("Remove all")')
  await ama.waitForSelector('dialog[open] section[aria-label="Links you sent"]', {
    state: 'detached',
  })

  assert.deepEqual(errors, [])
  console.log(
    'Delivery journey passed: sent from the Send panel once although the answer was lost, 20 files on a phone, one file and all as a ZIP, ended while open, password, limit, report, a first file from Home, approval, receipt, client page.',
  )
} finally {
  await browser?.close()
  api.kill()
  web.close()
}
