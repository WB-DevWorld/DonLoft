/* global location */
// End-to-end: department folders of a team in connected mode, with a manager and two members.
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
const WEB_PORT = 8793
const WEB = `http://127.0.0.1:${WEB_PORT}`
const work = mkdtempSync(join(tmpdir(), 'donloft-departments-'))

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
    DONLOFT_DEV_TEAMS: JSON.stringify([
      { id: 'cetech', name: 'CETECH', members: { ama: 'owner', kojo: 'member', esi: 'member' } },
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
  const add = async (page, name, where) => {
    if (where) await go(page, where)
    await page
      .locator('input[type=file]:not([webkitdirectory])')
      .first()
      .setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from('From ' + name) })
    await page.waitForSelector('text=Uploaded ' + name)
    await page.click('text=Clear finished')
    await page.waitForSelector('.trf-panel', { state: 'detached' })
  }
  const file = (page, name) => page.locator(`.tile-main[title="${name}"]`)

  // Ama opens the workspace. Kojo and Esi come in and can only view.
  const ama = await person('ama')
  await go(ama, 'team')
  await ama.click('button:has-text("Open workspace")')
  await ama.waitForSelector('h2:has-text("Members (1)")')
  await ama.click('button:has-text("Open team files")')
  await ama.waitForSelector('button.workspace:has-text("CETECH")')
  const kojo = await person('kojo')
  const esi = await person('esi', { width: 320, height: 640 })
  for (const p of [kojo, esi]) {
    await go(p, 'team')
    await p.waitForSelector('text=Waiting for approval')
  }
  await go(ama, 'team')
  await ama.click('button[aria-label="Can view: kojo"]')
  await ama.waitForSelector('text=kojo can view files')
  await ama.click('button[aria-label="Can edit: esi"]')
  await ama.waitForSelector('h2:has-text("Members (3)")')
  for (const p of [kojo, esi]) {
    await p.click('button:has-text("Check again")')
    await p.click('button:has-text("Open team files")')
    await p.waitForSelector('button.workspace:has-text("CETECH")', { state: 'attached' })
  }

  // A department for Kojo, who may edit there although not elsewhere.
  await ama.click('button:has-text("New department")')
  await ama.fill('dialog[open] input', 'Finance')
  await ama.selectOption('dialog[open] select[aria-label="Access for kojo"]', 'editor')
  await shot(ama, 'department-new')
  await ama.setViewportSize({ width: 320, height: 640 })
  await shot(ama, 'department-new-phone')
  await ama.setViewportSize({ width: 1280, height: 800 })
  await ama.click('dialog[open] >> text="Make department"')
  await ama.waitForSelector('text=Made the department Finance')
  await ama.waitForSelector('button[aria-label="Change who can open Finance"]')
  await shot(ama, 'department-team')
  await kojo.reload()
  await go(kojo, 'private')
  await kojo.waitForSelector('text=Everyone in the CETECH workspace can open these files, except')
  assert.equal(await kojo.locator('main button[aria-label="Upload"]').count(), 0)
  await shot(kojo, 'department-files')
  await file(kojo, 'Finance').click()
  await kojo.waitForSelector('text=Only the members of Finance and the workspace’s managers')
  await kojo.waitForSelector('main button[aria-label="Upload"]')
  await add(kojo, 'salaries.txt')
  await file(kojo, 'salaries.txt').waitFor()
  await shot(kojo, 'department-open')
  await kojo.click('button[aria-label="Actions for salaries.txt"]')
  await kojo.click('.popup >> text="Rename"')
  await kojo.fill('dialog[open] input', 'pay.txt')
  await kojo.click('dialog[open] button.primary')
  await file(kojo, 'pay.txt').waitFor()
  await kojo.click('button[aria-label="Actions for pay.txt"]')
  await kojo.click('.popup >> text=/Share|Manage access/')
  await kojo.waitForSelector(
    'text=Only the members of Finance and the managers can open this file.',
  )
  await kojo.keyboard.press('Escape')
  const inside = kojo.url()
  await go(kojo, 'private')
  await kojo.click('button[aria-label="Actions for Finance"]')
  await kojo.click('.popup >> text="More"')
  await kojo.waitForSelector('.popup >> text="Details & tags"')
  for (const no of ['Rename', 'Move', 'Move to Trash', 'Who can open it'])
    assert.equal(await kojo.locator(`.popup >> text="${no}"`).count(), 0, no)
  await kojo.keyboard.press('Escape')

  // For Esi, who may edit the rest of the workspace, none of it exists.
  const nothing = async () => {
    await esi.reload()
    for (const where of ['private', 'home', 'activity', 'trash', 'team']) {
      await go(esi, where)
      await esi.waitForTimeout(400)
      const seen = await esi.textContent('body')
      for (const word of ['Finance', 'pay.txt', 'salaries']) assert.ok(!seen.includes(word), where)
    }
    assert.equal(await esi.locator('h2:has-text("Departments")').count(), 0)
  }
  await nothing()
  await esi.goto(inside)
  await esi.reload()
  await esi.waitForSelector('.shell')
  await esi.waitForTimeout(800)
  assert.ok(!(await esi.textContent('body')).includes('pay.txt'), 'nor with its address')

  // An existing folder becomes one from its menu, and Esi loses it.
  await add(esi, 'offer.txt', 'private')
  await go(ama, 'private')
  await ama.reload()
  await ama.click('main button[aria-label="New folder"]')
  await ama.fill('dialog[open] input', 'Sales')
  await ama.click('dialog[open] button.primary')
  await file(ama, 'Sales').waitFor()
  await esi.reload()
  await file(esi, 'Sales').waitFor()
  await ama.click('button[aria-label="Actions for Sales"]')
  await ama.click('.popup >> text="More"')
  await ama.click('.popup >> text="Make a department"')
  await ama.waitForSelector('text=Everyone you leave out loses this folder when you save.')
  await ama.selectOption('dialog[open] select[aria-label="Access for kojo"]', 'viewer')
  await ama.click('dialog[open] >> text="Make department"')
  await ama.waitForSelector('text=Sales is a department now')
  await shot(ama, 'department-manager')
  await esi.reload()
  await file(esi, 'offer.txt').waitFor()
  assert.equal(await file(esi, 'Sales').count(), 0)

  // Kojo may only look into that one.
  await kojo.reload()
  await file(kojo, 'Sales').click()
  await kojo.waitForSelector('text=Only the members of Sales')
  assert.equal(await kojo.locator('main button[aria-label="Upload"]').count(), 0)

  // Taking Kojo out closes Finance at once, and opening it shows it to everyone.
  await go(ama, 'team')
  await ama.click('button[aria-label="Change who can open Finance"]')
  await ama.selectOption('dialog[open] select[aria-label="Access for kojo"]', 'none')
  await ama.waitForSelector('dialog[open] >> text=/kojo will lose this folder/')
  await shot(ama, 'department-change')
  await ama.click('dialog[open] >> text="Save"')
  await ama.waitForSelector('text=Saved who can open Finance')
  await kojo.reload()
  await go(kojo, 'private')
  await file(kojo, 'Sales').waitFor()
  assert.equal(await file(kojo, 'Finance').count(), 0)
  await ama.click('button[aria-label="Change who can open Finance"]')
  await ama.click('dialog[open] >> text="Open to the whole team"')
  await ama.click('dialog[open] >> text="Open to everyone"')
  await ama.waitForSelector('text=The whole team can open Finance')
  await esi.reload()
  await file(esi, 'Finance').click()
  await file(esi, 'pay.txt').waitFor()

  assert.deepEqual(errors, [])
  console.log(
    'Department journey passed: make one, edit inside it only, unseen by a colleague in lists and by address, made from a folder, view only, taking someone out, opening it to everyone.',
  )
} finally {
  await browser?.close()
  api.kill()
  web.close()
}
