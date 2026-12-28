/* global location, document */
// End-to-end: a folder shared with one person to look at, to download from and to work in.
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
const work = mkdtempSync(join(tmpdir(), 'donloft-shared-'))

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
  const share = async (page) => {
    await go(page, 'private')
    await page.click('button[aria-label="Actions for Harbour"]')
    await page.click('.popup >> text=/^(Share|Manage access)$/')
  }
  const read = async (download) => {
    const chunks = []
    for await (const c of await (await download).createReadStream()) chunks.push(c)
    return Buffer.concat(chunks).toString()
  }

  // Ama makes a folder with a file and invites someone to look at it.
  const ama = await person('ama')
  await go(ama, 'private')
  await ama.click('button[aria-label="New folder"]')
  await ama.fill('dialog[open] input', 'Harbour')
  await ama.click('dialog[open] button:has-text("Create folder")')
  // Opened and filled at once, before the server answers: the file must land inside.
  await file(ama, 'Harbour').click()
  await ama.waitForSelector('h1:has-text("Harbour")')
  await add(ama, [['plan.txt', 'The plan']])
  await file(ama, 'plan.txt').waitFor()
  await share(ama)
  await ama.selectOption('select[aria-label="What they can do"]', 'Can view')
  await ama.waitForSelector('text=does not stop someone from copying what is on their screen')
  assert.equal(
    await ama.locator('dialog[open] section[aria-label="Review links"]').isVisible(),
    false,
  )
  await shot(ama, 'share-folder')
  await ama.click('dialog[open] >> text=The first person who opens the link')
  await ama.click('dialog[open] button:has-text("Create link")')
  const link = await ama.inputValue('dialog[open] input[aria-label="Invitation link"]')
  await ama.click('dialog[open] >> text=Done')

  // Kofi, on a phone, opens the folder and looks. Nothing there offers a download.
  const kofi = await person('kofi', { width: 390, height: 844 })
  await go(kofi, link.split('#')[1])
  await kofi.waitForSelector('text=What was shared with you is ready under Shared')
  await kofi.click('button[aria-label="Actions for Harbour"]')
  assert.equal(await kofi.locator('.popup >> text=Download').count(), 0)
  await kofi.keyboard.press('Escape')
  await file(kofi, 'Harbour').click()
  await kofi.waitForSelector('text=They were not shared for downloading')
  assert.equal(await kofi.locator('main button:has-text("Download")').count(), 0)
  await shot(kofi, 'shared-view-only')
  await file(kofi, 'plan.txt').click()
  await kofi.waitForSelector('dialog[open] >> text=The plan')
  await kofi.waitForSelector('dialog[open] >> text=View only')
  assert.equal(await kofi.locator('dialog[open] button[aria-label="Download"]').count(), 0)
  await kofi.click('button[aria-label="Close preview"]')
  await kofi.click('button[aria-label="Report plan.txt to DonLoft"]')
  await kofi.waitForSelector('dialog[open] >> text=/report/i')
  await kofi.keyboard.press('Escape')

  // Ama lets Kofi edit. The access is a new one, so Kofi opens the folder again.
  await share(ama)
  await ama.selectOption('select[aria-label="What kofi can do"]', 'Can edit')
  await ama.waitForSelector('text=kofi can edit now')
  await ama.click('dialog[open] >> text=Done')
  await go(kofi, 'shared')
  await kofi.reload()
  await file(kofi, 'Harbour').click()
  await kofi.click('main button[aria-label="New folder"]')
  await kofi.fill('dialog[open] input', 'Photos')
  await kofi.click('dialog[open] button:has-text("Create folder")')
  await file(kofi, 'Photos').click()
  await kofi.waitForSelector('h1:has-text("Photos")')
  await kofi.waitForSelector('text=Nothing here yet')
  const chooser = 'input[aria-label="Files to add to this shared folder"]'
  await kofi.setInputFiles(chooser, {
    name: 'a.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('A'),
  })
  await file(kofi, 'a.txt').waitFor()
  await kofi.setInputFiles(chooser, {
    name: 'a.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('B'),
  })
  await file(kofi, 'a (1).txt').waitFor()
  await kofi.click('button[aria-label="Rename a (1).txt"]')
  await kofi.fill('dialog[open] input', 'b.txt')
  await kofi.click('dialog[open] button:has-text("Save")')
  await file(kofi, 'b.txt').waitFor()
  await shot(kofi, 'shared-editor')
  const wide = await kofi.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  assert.ok(wide <= 0, 'the shared folder scrolls sideways on a phone')
  await kofi.click('.crumb button:has-text("Harbour")')
  await file(kofi, 'plan.txt').waitFor()
  const [picked] = await Promise.all([
    kofi.waitForEvent('filechooser'),
    kofi.click('button[aria-label="Upload a new version of plan.txt"]'),
  ])
  await picked.setFiles({ name: 'x.txt', mimeType: 'text/plain', buffer: Buffer.from('Plan two') })
  await kofi.waitForSelector('text=Updated plan.txt')
  const [one] = await Promise.all([
    kofi.waitForEvent('download'),
    kofi.click('button[aria-label="Download plan.txt"]'),
  ])
  assert.equal(await read(one), 'Plan two')
  const [zip] = await Promise.all([
    kofi.waitForEvent('download'),
    kofi.click('main button:has-text("Download all")'),
  ])
  assert.equal(zip.suggestedFilename(), 'Harbour.zip')
  assert.match(await read(zip), /Harbour\/Photos\/b\.txt/)

  // The files are Ama's, and the panel of one says who reaches it through the folder.
  await go(ama, 'private')
  await ama.reload()
  await file(ama, 'Harbour').click()
  await ama.click('button[aria-label="Actions for plan.txt"]')
  await ama.click('.popup >> text=/^(Share|Manage access)$/')
  await ama.waitForSelector('text=can edit, through “Harbour”')
  await shot(ama, 'inherited')
  await ama.click('dialog[open] >> text=Done')

  // Kofi gives it up.
  await kofi.click('main button:has-text("Remove from my list")')
  await kofi.click('dialog[open] button.danger')
  await kofi.waitForSelector('text=Removed Harbour from your list')
  await file(kofi, 'Harbour').waitFor({ state: 'detached' })
  await go(ama, 'activity')
  await ama.reload()
  await ama.waitForSelector('text=kofi gave up access to Harbour')

  // Ama's link gives nothing by itself: it opens the folder for Ama, and Kofi has to ask.
  await go(ama, 'private')
  await file(ama, 'Harbour').click()
  await ama.waitForSelector('h1:has-text("Harbour")')
  const id = (await ama.evaluate(() => location.hash)).split('/')[1]
  await share(ama)
  await ama.locator('button[aria-label="Copy the link for people with access"]').waitFor()
  await ama.click('dialog[open] >> text=Done')
  await go(ama, 'open/' + id)
  await ama.waitForSelector('h1:has-text("Harbour")')
  await go(kofi, 'open/' + id)
  await kofi.waitForSelector('dialog[open] >> text=You do not have access to what this link opens')
  await kofi.waitForSelector('dialog[open] >> text=kofi@example.com')
  await shot(kofi, 'ask-access')
  await kofi.fill('dialog[open] textarea', 'I closed it by mistake')
  await kofi.click('dialog[open] button:has-text("Send request")')
  await kofi.click('dialog[open] button:has-text("Done")')
  await go(ama, 'home')
  await ama.reload()
  await ama.waitForSelector('text=kofi is asking for access to Harbour')
  await shot(ama, 'asked-home')
  await ama.click('button:has-text("Answer")')
  await ama.waitForSelector('text=I closed it by mistake')
  await ama.selectOption('select[aria-label="What to give kofi"]', 'Can view')
  await shot(ama, 'asked')
  await ama.setViewportSize({ width: 320, height: 700 })
  assert.ok(
    (await ama.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )) <= 0,
    'the requests scroll sideways on a small phone',
  )
  await ama.setViewportSize({ width: 1280, height: 800 })
  await ama.click('button[aria-label="Give kofi access to Harbour"]')
  await ama.waitForSelector('text=kofi can view Harbour now')
  await go(kofi, 'open/' + id)
  await kofi.waitForSelector('text=They were not shared for downloading')
  // More than was given is a new question, and no is an answer too.
  await kofi.click('main button:has-text("Ask for more access")')
  await kofi.waitForSelector('dialog[open] >> text=You can view Harbour now')
  await kofi.selectOption('select[aria-label="What you want to do"]', 'Edit')
  await kofi.click('dialog[open] button:has-text("Send request")')
  await kofi.click('dialog[open] button:has-text("Done")')
  await go(ama, 'shared')
  await ama.reload()
  await ama.click('button[aria-label="Decline kofi, Harbour"]')
  await ama.waitForSelector('text=Declined. kofi is not told')
  await ama.waitForSelector('text=Asking for access', { state: 'detached' })

  assert.deepEqual(errors, [])
  console.log(
    'Shared folder journey passed: view only, editing, uploads, rename, new version, ZIP, inherited access, giving it up, asking for access.',
  )
} finally {
  await browser?.close()
  api.kill()
  web.close()
}
