/* global history, location, localStorage, indexedDB */
// End-to-end: team workspaces in connected mode, with three people from two organizations.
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
const work = mkdtempSync(join(tmpdir(), 'donloft-team-'))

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
      { id: 'other', name: 'Other Ltd', members: { zed: 'owner' } },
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
  const upload = async (page, name) => {
    await go(page, 'private')
    await page
      .locator('input[type=file]:not([webkitdirectory])')
      .first()
      .setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from('From ' + name) })
    await page.waitForSelector('text=Uploaded ' + name)
    await page.click('text=Clear finished')
    await page.waitForSelector('.trf-panel', { state: 'detached' })
  }
  const file = (page, name) => page.locator(`.tile-main[title="${name}"]`)
  const switchTo = async (page, name) => {
    await page.click('button.workspace')
    await page.click(`.popup >> text="${name}"`)
    await page.waitForSelector(`button.workspace:has-text("${name}")`)
    await go(page, 'private')
  }

  // Kojo is first: the organization has no workspace yet, and only its owner can open one.
  const kojo = await person('kojo', { width: 390, height: 844 })
  await upload(kojo, 'kojo-private.txt')
  await go(kojo, 'team')
  await kojo.waitForSelector('text=CETECH has no workspace yet')
  assert.equal(await kojo.locator('button:has-text("Open workspace")').count(), 0)

  // Ama opens it and adds a file, which belongs to CETECH.
  const ama = await person('ama')
  await upload(ama, 'ama-private.txt')
  await go(ama, 'team')
  await ama.waitForSelector('text=Open a workspace for CETECH')
  await shot(ama, 'team-create')
  await ama.click('button:has-text("Open workspace")')
  await ama.waitForSelector('h2:has-text("Members (1)")')
  await ama.click('button:has-text("Open team files")')
  await ama.waitForSelector('button.workspace:has-text("CETECH")')
  await upload(ama, 'plan.txt')
  assert.equal(await file(ama, 'ama-private.txt').count(), 0, 'personal files stay out')

  // Kojo asks to come in. Nothing of the team shows until Ama says so.
  await go(kojo, 'team')
  await kojo.click('button:has-text("Check again")')
  await kojo.waitForSelector('text=Waiting for approval')
  await shot(kojo, 'team-waiting-phone')
  await go(ama, 'team')
  await ama.waitForSelector('text=Waiting for you (1)')
  await shot(ama, 'team-approve')
  await ama.setViewportSize({ width: 390, height: 844 })
  await shot(ama, 'team-approve-phone')
  await ama.setViewportSize({ width: 1280, height: 800 })
  await ama.click('button[aria-label="Can view: kojo"]')
  await ama.waitForSelector('h2:has-text("Members (2)")')
  await kojo.click('button:has-text("Check again")')
  await kojo.click('button:has-text("Open team files")')
  await go(kojo, 'private')
  await file(kojo, 'plan.txt').waitFor()
  await kojo.waitForSelector('text=Everyone in the CETECH workspace can open these files')
  assert.equal(await file(kojo, 'kojo-private.txt').count(), 0)

  // A viewer sees who owns the file and who added it, and can't add or change anything.
  assert.equal(await kojo.locator('main button[aria-label="Upload"]').count(), 0)
  await kojo.click('button[aria-label="Actions for plan.txt"]')
  await kojo.click('.popup >> text="More"')
  await kojo.click('.popup >> text="Inspect file"')
  await kojo.click('.dlm-tabs >> text="Details"')
  await kojo.waitForSelector('text=CETECH · added by ama')
  await shot(kojo, 'file-owner-phone')
  await kojo.keyboard.press('Escape')
  // Closing takes a step out of the browser's history, which would end a reload at that moment.
  await kojo.waitForFunction(() => !history.state?.layers)
  await kojo.reload()
  await file(kojo, 'plan.txt').waitFor()
  await kojo.click('button[aria-label="Actions for plan.txt"]')
  await kojo.click('.popup >> text="Rename"')
  await kojo.waitForSelector('text=Ask a workspace manager for editing access')

  // Ama lets Kojo edit. Kojo's upload belongs to the team too, but sharing outside is Ama's.
  await ama.selectOption('select[aria-label="Access for kojo"]', 'editor')
  await ama.waitForSelector('text=kojo can edit files')
  await kojo.reload()
  await kojo.waitForSelector('main button[aria-label="Upload"]')
  await upload(kojo, 'report.txt')
  await file(kojo, 'report.txt').waitFor()
  await kojo.click('button[aria-label="Actions for report.txt"]')
  await kojo.click('.popup >> text=/Share|Manage access/')
  await kojo.fill('input[aria-label="Email address to invite"]', 'zed@example.com')
  await kojo.click('button:has-text("Create link")')
  await kojo.waitForSelector('text=Only this team’s managers can share files outside the team.')
  await ama.reload()
  await go(ama, 'private')
  await file(ama, 'report.txt').waitFor()
  await shot(ama, 'team-files')
  await ama.click('button[aria-label="Actions for report.txt"]')
  await ama.click('.popup >> text=/Share|Manage access/')
  await ama.waitForSelector('text=Added by kojo. Everyone in the workspace can open this file.')
  await shot(ama, 'team-share')
  await ama.keyboard.press('Escape')
  await go(ama, 'activity')
  await ama.waitForSelector('text=Gave kojo editing access')

  // Someone from another organization sees neither the workspace nor its files.
  const zed = await person('zed')
  await go(zed, 'team')
  await zed.waitForSelector('text=Open a workspace for Other Ltd')
  assert.ok(!(await zed.textContent('body')).includes('CETECH'))

  // Switching back and forth keeps each workspace's files apart.
  await switchTo(ama, 'Personal')
  await file(ama, 'ama-private.txt').waitFor()
  assert.equal(await file(ama, 'plan.txt').count(), 0)
  await switchTo(ama, 'CETECH')
  await file(ama, 'plan.txt').waitFor()

  // The team's file list never stays on the device.
  const kept = await kojo.evaluate(async () => {
    const out = [JSON.stringify(localStorage)]
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise((done, no) => {
        const r = indexedDB.open(name)
        r.onsuccess = () => done(r.result)
        r.onerror = () => no(r.error)
      })
      for (const store of db.objectStoreNames) {
        const all = await new Promise((done) => {
          const r = db.transaction(store).objectStore(store).getAll()
          r.onsuccess = () => done(r.result)
        })
        // A file object, or in WebKit's private windows its type and bytes (lib/blobs.ts).
        for (const x of all) {
          const blob = x instanceof Blob ? x : x.bytes && new Blob([x.bytes])
          out.push(blob ? await blob.text() : JSON.stringify(x))
        }
      }
      db.close()
    }
    return out.join('\n')
  })
  assert.ok(kept.includes('kojo-private.txt'), 'the personal list is kept for offline use')
  assert.ok(!kept.includes('plan.txt') && !kept.includes('report.txt'))

  // Ama removes Kojo: the workspace closes for Kojo, the report stays with CETECH.
  await go(ama, 'team')
  await ama.selectOption('select[aria-label="Access for kojo"]', 'declined')
  await ama.waitForSelector('dialog[open] >> text=loses access to the CETECH workspace')
  await ama.waitForSelector('dialog[open] >> text=/kojo looks after 1 file/')
  await shot(ama, 'team-remove')
  await ama.setViewportSize({ width: 390, height: 844 })
  await shot(ama, 'team-remove-phone')
  await ama.setViewportSize({ width: 1280, height: 800 })
  await ama.click('dialog[open] >> text="Remove access"')
  await ama.waitForSelector('text=Removed kojo')
  // Nobody was chosen yet, so the page keeps asking until someone is.
  await ama.waitForSelector('h2:has-text("Needs someone new")')
  await ama.selectOption('select[aria-label="Who takes over from kojo"]', { label: 'ama (you)' })
  await shot(ama, 'team-handover')
  await ama.setViewportSize({ width: 390, height: 844 })
  await shot(ama, 'team-handover-phone')
  await ama.setViewportSize({ width: 1280, height: 800 })
  await ama.click('button[aria-label="Hand over from kojo"]')
  await ama.waitForSelector('h2:has-text("Needs someone new")', { state: 'detached' })
  await kojo.keyboard.press('Escape')
  // Closing takes a step out of the browser's history, which would end a reload at that moment.
  await kojo.waitForFunction(() => !history.state?.layers)
  await kojo.reload()
  await go(kojo, 'private')
  await file(kojo, 'kojo-private.txt').waitFor()
  assert.equal(await file(kojo, 'plan.txt').count(), 0)
  await go(kojo, 'team')
  await kojo.waitForSelector('text=You don’t have access to this workspace')
  await go(ama, 'private')
  await ama.reload()
  await file(ama, 'report.txt').waitFor()
  await ama.click('button[aria-label="Actions for report.txt"]')
  await ama.click('.popup >> text=/^(Share|Manage access)$/')
  await ama.waitForSelector('text=Added by kojo. Looked after by You')
  await ama.click('dialog[open] >> text=Done')

  assert.deepEqual(errors, [])
  console.log(
    'Team journey passed: open a workspace, wait, approve, view only, edit, who owns what, outside sharing for managers, other organization, switching, nothing kept on the device, removal, handing over.',
  )
} finally {
  await browser?.close()
  api.kill()
  web.close()
}
