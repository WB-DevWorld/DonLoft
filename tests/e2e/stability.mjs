/* global indexedDB, localStorage, location */
// The web app when things change or fail underneath it, against the built API in a real browser:
// a link whose file gets a new version while it is open, and files kept offline through a
// failed refresh, an unreadable shared list and a sign-out during the download.
// Run with `node --import tsx tests/e2e/stability.mjs`. Prerequisites: as workspace-files.mjs.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createReadStream, existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import { strFromU8, unzipSync } from 'fflate'
import { chromium } from 'playwright'
import { apiClient } from '../../lib/api.ts'

const API = 'http://127.0.0.1:8797'
const WEB_PORT = 8795
const WEB = `http://127.0.0.1:${WEB_PORT}`
const work = mkdtempSync(join(tmpdir(), 'donloft-stability-'))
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
  const entry = async (name) =>
    (await api.list(scope, { view: 'all' })).find((x) => x.name === name)
  const upload = (name, text) => api.upload(scope, new Blob([text]), { name, parentId: null })
  const edit = async (name, text) =>
    api.upload(scope, new Blob([text]), { replace: await entry(name) })

  browser = await chromium.launch()
  const visit = async () => {
    const page = await (await browser.newContext()).newPage()
    page.setDefaultTimeout(15000)
    return page
  }

  // A latest-version link opened before an edit and read after it shows one version, not two.
  await upload('poster.txt', 'poster draft one')
  const { token } = await api.setReview(scope, (await entry('poster.txt')).id, {
    mode: 'latest',
    days: 1,
    comments: false,
  })
  const guest = await visit()
  await guest.goto(`${WEB}/#review/${token}`)
  await guest.waitForSelector('text=16 B')
  await edit('poster.txt', 'poster draft two, longer')
  await guest.click('button:has-text("View file")')
  await guest.waitForSelector('text=poster draft two, longer')
  await guest.waitForSelector('text=24 B')
  assert.equal(await guest.locator('text=poster draft one').count(), 0)

  // Files kept offline, from the owner's workspace.
  const friend = apiClient({ base: API, person: 'friend' })
  const friendScope = (await friend.scopes())[0].id
  await friend.upload(friendScope, new Blob(['from a friend']), {
    name: 'shared.txt',
    parentId: null,
  })
  await friend.share(friendScope, (await friend.list(friendScope, { view: 'all' }))[0], 'owner')
  await upload('plan.txt', 'plan version one')
  const page = await visit()
  const toast = (text) => page.waitForSelector(`text=${text}`)
  const shown = (name) => page.waitForSelector(`button[aria-label="Open ${name}"]`)
  const ready = () => page.waitForSelector('text=Welcome back, owner')
  const show = (hash) => page.evaluate((h) => (location.hash = h), hash)
  const keep = async (name) => {
    await page.click(`button[aria-label="Actions for ${name}"]`)
    await page.click('.popup >> text="Make available offline"')
  }
  await page.goto(WEB + '/#signin')
  await page.fill('input', 'owner')
  await page.click('button:has-text("Continue")')
  await ready()
  await show('private')
  await keep('plan.txt')
  await toast('Kept on this device')
  await show('shared')
  await keep('shared.txt')
  await toast('Kept on this device')

  // The shared list can't be read for a moment, and the new version's copy fails to download.
  await edit('plan.txt', 'plan version two')
  const down = (r) => r.fulfill({ status: 503, body: '{}' })
  await page.route(API + '/v1/shared', down)
  await page.route(API + '/v1/**/content*', down)
  await page.goto(WEB + '/#offline')
  await page.reload()
  await shown('shared.txt')
  assert.equal(await page.locator('button[aria-label="Open plan.txt"]').count(), 0, 'not current')

  // Without a connection both still open; the edited file as the older version this device has.
  await page.route(API + '/**', (r) => r.abort())
  await page.reload()
  await toast('Showing your files from your last visit')
  await shown('shared.txt')
  await page.click('button[aria-label="Open plan.txt"]')
  await toast('plan version one')
  await page.keyboard.press('Escape')

  // Back online the copy catches up, and the next time offline it is the new version.
  await page.unroute(API + '/**')
  await page.unroute(API + '/v1/shared')
  await page.unroute(API + '/v1/**/content*')
  await page.reload()
  await shown('plan.txt')
  await page.route(API + '/**', (r) => r.abort())
  await page.reload()
  await page.click('button[aria-label="Open plan.txt"]')
  await toast('plan version two')
  await page.keyboard.press('Escape')
  await page.unroute(API + '/**')
  await page.reload()
  await shown('shared.txt')

  // An export holds earlier versions and what is inside trashed folders, not just what is listed.
  const old = await api.createFolder(scope, 'Old', null)
  await api.upload(scope, new Blob(['inside trash']), { name: 'inside.txt', parentId: old.id })
  await api.trash(scope, old)
  await show('storage')
  await page.click('button:has-text("Export workspace")')
  await page.check('dialog[open] label:has-text("Include items in Trash") input')
  const [saved] = await Promise.all([
    page.waitForEvent('download'),
    page.click('dialog[open] button:has-text("Download ZIP")'),
  ])
  const zip = unzipSync(readFileSync(await saved.path()))
  const texts = Object.fromEntries(
    Object.entries(zip)
      .filter(([name]) => name.endsWith('.txt'))
      .map(([name, data]) => [name, strFromU8(data)]),
  )
  assert.deepEqual(texts, {
    'Files/plan.txt': 'plan version two',
    'Files/poster.txt': 'poster draft two, longer',
    'Trash/Old/inside.txt': 'inside trash',
    'Versions/v1/Files/plan.txt': 'plan version one',
    'Versions/v1/Files/poster.txt': 'poster draft one',
  })

  // Signing out while a copy is downloading leaves nothing of the account on the device.
  let release
  const held = new Promise((r) => (release = r))
  await page.route(API + '/v1/**/content*', async (r) => {
    await held
    await r.continue()
  })
  await show('private')
  await keep('poster.txt')
  await page.click('button[aria-label="Account menu"]')
  await page.click('.popup >> text=Sign out')
  await page.click('dialog[open] button.primary')
  const answered = page.waitForResponse((r) => r.url().includes('/content'))
  release()
  await answered
  await page.waitForTimeout(500)
  const left = await page.evaluate(async () => {
    const db = await new Promise((ok, no) => {
      const open = indexedDB.open('donloft-review-v33')
      open.onsuccess = () => ok(open.result)
      open.onerror = () => no(open.error)
    })
    const keys = await new Promise((ok) => {
      const r = db.transaction('bytes').objectStore('bytes').getAllKeys()
      r.onsuccess = () => ok(r.result)
    })
    return { keys, pins: localStorage.getItem('donloft.offline') }
  })
  assert.deepEqual(left, { keys: [], pins: null })

  // Signed in through AccessLobby (played here by the test), then ended there: the files are hidden
  // and the sign-in page says what happened. A refused sign-in explains itself on the same page.
  const member = await visit()
  let ended = false
  const answer = (r, status, body) =>
    r.fulfill({
      status,
      contentType: 'application/json',
      headers: { 'Access-Control-Allow-Origin': WEB, 'Access-Control-Allow-Credentials': 'true' },
      body: JSON.stringify(body),
    })
  await member.route(API + '/auth/session', (r) =>
    answer(
      r,
      200,
      ended
        ? { mode: 'oidc', signedIn: false }
        : { mode: 'oidc', signedIn: true, name: 'owner', csrfToken: 'c' },
    ),
  )
  await member.route(API + '/v1/**', (r) =>
    ended
      ? answer(r, 401, { code: 'unauthenticated', message: 'Sign in to continue.' })
      : r.continue({ headers: { ...r.request().headers(), 'x-dev-person': 'owner' } }),
  )
  await member.goto(WEB + '/#private')
  await member.waitForSelector('button[aria-label="Open plan.txt"]')
  ended = true
  await member.click('button[aria-label="Actions for plan.txt"]')
  // The whole menu fits on the screen, its last action included.
  const lowest = await member.locator('.popup button').last().boundingBox()
  assert.ok(lowest.y + lowest.height <= member.viewportSize().height, 'the menu fits')
  await member.click('.popup >> text=/star/i')
  await member.waitForSelector('button:has-text("Continue with AccessLobby")')
  await member.waitForSelector('[role=status]:has-text("Your sign-in ended")')
  assert.equal(await member.locator('text=plan.txt').count(), 0, 'the files are hidden')
  await member.goto(WEB + '/?signin=setup#signin')
  await member.waitForSelector('[role=alert]:has-text("This is not about your account")')

  console.log(
    'Stability journey passed: link moved on while open, failed copy refresh, unreadable shared list, export, sign-out during a copy, sign-in ended elsewhere.',
  )
} finally {
  await browser?.close()
  server.kill()
  web.close()
}
