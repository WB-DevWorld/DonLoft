/* global document, Event, indexedDB, localStorage, location, window */
// The web app when things change or fail underneath it, against the built API in a real browser:
// a link whose file gets a new version while it is open, and files kept offline through a
// failed refresh and a sign-out during the download, invitations by email, a withdrawal that waits
// for the devices that opened the file, and a restore that shares nothing by itself.
// Run with `node --import tsx tests/e2e/stability.mjs`. Prerequisites: as workspace-files.mjs.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createReadStream, existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { createServer as createMailServer } from 'node:net'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import { strFromU8, unzipSync } from 'fflate'
import { browserType, ownAnswers } from './browser.mjs'
import { apiClient } from '../../lib/api.ts'

const sharp = createRequire(resolve('api/package.json'))('sharp')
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
// A mail server that keeps what it is given.
const letters = []
const mail = createMailServer((c) => {
  let letter
  c.write('220 test\r\n')
  c.on('error', () => {})
  c.on('data', (b) => {
    for (const line of b.toString().split('\r\n').slice(0, -1))
      if (letter) {
        if (line !== '.') {
          letter.push(line)
          continue
        }
        letters.push(letter.join('\n').replace(/=\n/g, '').replace(/=3D/g, '='))
        letter = undefined
        c.write('250 ok\r\n')
      } else if (line === 'DATA') {
        letter = []
        c.write('354 go\r\n')
      } else c.write('250 ok\r\n')
  })
})
await new Promise((done) => mail.listen(0, '127.0.0.1', done))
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
    DONLOFT_SITE_URL: WEB,
    DONLOFT_SMTP_HOST: '127.0.0.1',
    DONLOFT_SMTP_PORT: String(mail.address().port),
    DONLOFT_SMTP_TLS: 'none',
    DONLOFT_EMAIL_FROM: 'DonLoft <hello@donloft.test>',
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

  browser = await browserType.launch()
  const visit = async () => {
    const page = await (await browser.newContext(ownAnswers)).newPage()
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

  // A large file goes to disk from the API itself: Safari would keep the page's own copy in memory.
  const film = Buffer.alloc(40 * 1024 ** 2, 'film')
  await api.upload(scope, new Blob([film]), { name: 'film.bin', parentId: null })
  const link = await api.setReview(scope, (await entry('film.bin')).id, {
    mode: 'latest',
    days: 1,
    comments: false,
  })
  await guest.goto(`${WEB}/#review/${link.token}`)
  const [large] = await Promise.all([
    guest.waitForEvent('download'),
    guest.click('button:has-text("Download")'),
  ])
  assert.ok(large.url().startsWith(`${API}/v1/links/${link.token}/content`), large.url())
  assert.equal(large.suggestedFilename(), 'film.bin')
  assert.ok(film.equals(readFileSync(await large.path())), 'the large file came whole')

  // Files kept offline, from the owner's workspace.
  const friend = apiClient({ base: API, person: 'friend' })
  const friendScope = (await friend.scopes())[0].id
  await friend.upload(friendScope, new Blob(['from a friend']), {
    name: 'shared.txt',
    parentId: null,
  })
  const theirs = (await friend.list(friendScope, { view: 'all' }))[0]
  const given = await friend.share(friendScope, theirs, 'owner')
  await upload('plan.txt', 'plan version one')
  const page = await visit()
  const toast = (text) => page.waitForSelector(`text=${text}`)
  const shown = (name) => page.waitForSelector(`.tile-main[title="${name}"]`)
  const ready = () => page.waitForSelector('text=/Welcome( back)?, owner/')
  const show = (hash) => page.evaluate((h) => (location.hash = h), hash)
  const keep = async (name) => {
    await page.click(`button[aria-label="Actions for ${name}"]`)
    await page.click('.popup >> text="More"')
    await page.click('.popup >> text="Make available offline"')
  }
  await page.goto(WEB + '/#signin')
  await page.fill('input', 'owner')
  await page.click('button:has-text("Continue")')
  await ready()
  await show('private')
  await keep('plan.txt')
  await toast('Kept on this device')
  // Files from others open, and are never kept.
  await show('shared')
  await page.click('.tile-main[title="shared.txt"]')
  await toast('from a friend')
  await page.keyboard.press('Escape')
  await page.click('button[aria-label="Actions for shared.txt"]')
  await page.waitForSelector('.popup >> text="Download"')
  assert.equal(await page.locator('.popup >> text="Make available offline"').count(), 0)
  await page.keyboard.press('Escape')

  // The shared list can't be read for a moment, and the new version's copy fails to download.
  await edit('plan.txt', 'plan version two')
  const down = (r) => r.fulfill({ status: 503, body: '{}' })
  await page.route(API + '/v1/shared', down)
  await page.route(API + '/v1/**/content*', down)
  await page.goto(WEB + '/#shared')
  await page.reload()
  await shown('shared.txt')
  await show('offline')
  await page.waitForSelector('text=Files others share with you cannot be kept')
  assert.equal(await page.locator('.tile-main[title="plan.txt"]').count(), 0, 'not current')

  // Without a connection both still open; the edited file as the older version this device has.
  await page.route(API + '/**', (r) => r.abort())
  await page.reload()
  await toast('Showing your files from your last visit')
  await show('private')
  await page.click('.tile-main[title="plan.txt"]')
  await toast('plan version one')
  await page.keyboard.press('Escape')

  // Back online the copy catches up, and the next time offline it is the new version.
  await page.unroute(API + '/**')
  await page.unroute(API + '/v1/shared')
  await page.unroute(API + '/v1/**/content*')
  await show('offline')
  await page.reload()
  await shown('plan.txt')
  await page.route(API + '/**', (r) => r.abort())
  await page.reload()
  await page.click('.tile-main[title="plan.txt"]')
  await toast('plan version two')
  await page.keyboard.press('Escape')
  await page.unroute(API + '/**')
  await show('shared')
  await page.reload()
  await shown('shared.txt')

  const until = async (what, check) => {
    for (let i = 0; !(await check()); i++) {
      if (i > 40) throw new Error('Never happened: ' + what)
      await new Promise((r) => setTimeout(r, 250))
    }
  }
  // The friend withdraws the file. Coming back to one tab clears the other one as well, and only
  // then does the friend see that this browser let go.
  const second = await page.context().newPage()
  await second.goto(WEB + '/#shared')
  await second.click('.tile-main[title="shared.txt"]')
  await second.waitForSelector('text=from a friend')
  assert.equal((await friend.revoke(friendScope, theirs.id, given.id)).state, 'pending')
  const waiting = async () =>
    (await friend.access(friendScope, theirs.id)).find((x) => x.id === given.id).waitingDevices
  assert.equal(await waiting(), 1)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await until('the browser let go', async () => (await waiting()) === 0)
  for (const tab of [page, second]) assert.equal(await tab.locator('text=shared.txt').count(), 0)
  assert.equal(await second.locator('text=from a friend').count(), 0, 'the open preview closed')
  await second.close()

  // An invitation by email opens for its address only.
  const shot = async (name) => {
    const dir = process.env.E2E_SHOTS
    if (!dir) return
    const size = page.viewportSize()
    await page.setViewportSize({ width: 1280, height: 1300 })
    await page.screenshot({ path: join(dir, name + '.png') })
    await page.setViewportSize({ width: 320, height: 1500 })
    await page.screenshot({ path: join(dir, name + '-320.png') })
    const wide = await page.evaluate(() => {
      const d = document.querySelector('dialog[open]')
      return d.scrollWidth - d.clientWidth
    })
    assert.ok(wide <= 0, name + ' scrolls sideways on a small phone')
    await page.setViewportSize(size)
  }
  const plan = await entry('plan.txt')
  const share = async () => {
    await show('private')
    await page.click('button[aria-label="Actions for plan.txt"]')
    await page.click('.popup >> text=/^(Share|Manage access)$/')
  }
  await share()
  await page.fill('dialog[open] input[aria-label="Email address to invite"]', 'friend@example.com')
  await page.click('dialog[open] >> text=Send invitation')
  await page.waitForSelector('dialog[open] >> text=only this email can open it')
  await shot('invite')
  await until('the invitation email', () => letters.length === 1)
  assert.match(letters[0], /To: friend@example\.com/)
  const invitation = /http:\/\/127\S+#invite\/[\w-]+/.exec(letters[0])[0]
  assert.equal(
    invitation,
    await page.inputValue('dialog[open] input[aria-label="Invitation link"]'),
  )
  const follow = async (name) => {
    const tab = await visit()
    await tab.goto(invitation)
    await tab.fill('input', name)
    await tab.click('button:has-text("Continue")')
    return tab
  }
  const stranger = await follow('stranger')
  await stranger.waitForSelector('dialog[open] >> text=This invitation is for someone else')
  await stranger.waitForSelector('dialog[open] >> text=stranger@example.com')
  await stranger.close()
  const reader = await follow('friend')
  await reader.waitForSelector('text=What was shared with you is ready under Shared')
  await reader.click('.tile-main[title="plan.txt"]')
  await reader.waitForSelector('text=plan version two')
  await reader.keyboard.press('Escape')

  // Removing the person waits for their browser, which answers when they sign out there.
  await page.click('dialog[open] >> text=Done')
  await share()
  await page.click('dialog[open] button[aria-label="Remove friend"]')
  await page.waitForSelector('dialog[open] >> text=withdrawn, waiting for 1 device')
  await shot('withdrawn')
  await reader.click('button[aria-label="Account menu"]')
  await reader.click('.popup >> text=Sign out')
  await reader.click('dialog[open] button.primary')
  await until('the reader let go', async () =>
    (await api.access(scope, plan.id)).every((x) => !x.waitingDevices),
  )
  await page.click('dialog[open] >> text=Check again')
  await page.waitForSelector('dialog[open] section[aria-label="Withdrawn"]', { state: 'detached' })
  await page.click('dialog[open] >> text=Done')

  // Trash ends sharing for good; restoring offers it again and shares nothing by itself.
  const { token: open } = await api.invite(
    scope,
    plan.id,
    { versionId: plan.versionId },
    { anyone: true },
  )
  await friend.claimInvite(open)
  const active = async () =>
    (await api.access(scope, plan.id)).filter((x) => x.state === 'active').length
  assert.equal(await active(), 1)
  await api.trash(scope, await entry('plan.txt'))
  await show('trash')
  await page.reload()
  await page.click('button[aria-label="Actions for plan.txt"]')
  await page.click('.popup >> text=Restore')
  await page.waitForSelector('dialog[open] >> text=Restored for you only')
  await shot('restored')
  assert.equal(await active(), 0)
  await page.click('dialog[open] button[aria-label="Share again: friend, plan.txt"]')
  await page.waitForSelector('text=Everything is shared again')
  assert.equal(await active(), 1)
  await page.click('dialog[open] >> text=Done')
  await show('private')
  await keep('plan.txt')
  await toast('Kept on this device')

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
  await member.waitForSelector('.tile-main[title="plan.txt"]')
  ended = true
  await member.click('button[aria-label="Actions for plan.txt"]')
  await member.click('.popup >> text="More"')
  // The whole menu fits on the screen, its last action included.
  const lowest = await member.locator('.popup button').last().boundingBox()
  assert.ok(lowest.y + lowest.height <= member.viewportSize().height, 'the menu fits')
  await member.click('.popup >> text=/star/i')
  await member.waitForSelector('button:has-text("Continue with AccessLobby")')
  await member.waitForSelector('[role=status]:has-text("Your sign-in ended")')
  assert.equal(await member.locator('text=plan.txt').count(), 0, 'the files are hidden')
  await member.goto(WEB + '/?signin=setup#signin')
  await member.waitForSelector('[role=alert]:has-text("This is not about your account")')

  // Only pictures near the screen are fetched. A photo comes in a size the server made, never whole,
  // however large it is; a picture without sizes comes whole, with "Use less data" only when small.
  // Settings has an address of its own.
  const gallery = apiClient({ base: API, person: 'gallery' })
  const pictures = (await gallery.scopes())[0].id
  const dot = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  )
  for (let i = 0; i < 60; i++)
    await gallery.upload(pictures, new Blob([dot], { type: 'image/png' }), {
      name: `dot-${String(i).padStart(2, '0')}.png`,
      parentId: null,
    })
  // A drawing gets no sizes. Two photos do; one is over the 8 MB that a list may read whole.
  const drawing = `<svg xmlns="http://www.w3.org/2000/svg"><!--${'x'.repeat(400 * 1024)}--></svg>`
  await gallery.upload(pictures, new Blob([drawing], { type: 'image/svg+xml' }), {
    name: 'a-drawing.svg',
    parentId: null,
  })
  const grain = Buffer.alloc(2000 * 1500 * 3)
  for (let i = 0, n = 1; i < grain.length; i++) grain[i] = n = (n * 48271) % 2147483647
  const raw = { raw: { width: 2000, height: 1500, channels: 3 } }
  const big = await sharp(grain, raw).png({ compressionLevel: 0 }).toBuffer()
  assert.ok(big.length > 8 * 1024 * 1024)
  await gallery.upload(pictures, new Blob([big], { type: 'image/png' }), {
    name: 'a-large.png',
    parentId: null,
  })
  const looking = await (await browser.newContext(ownAnswers)).newPage()
  const fetched = []
  const small = []
  looking.on('request', (r) => {
    if (r.method() !== 'GET') return
    if (/\/versions\/[^/]+\/content/.test(r.url())) fetched.push(r.url())
    if (/\/versions\/[^/]+\/renditions\//.test(r.url())) small.push(r.url())
  })
  /** How wide the picture in a tile really is; 0 while it has none. */
  const wide = (name) =>
    looking
      .locator(`.tile-main[title="${name}"] img`)
      .evaluate((i) => i.decode().then(() => i.naturalWidth))
  await looking.goto(WEB + '/#signin')
  await looking.fill('input', 'gallery')
  await looking.click('button:has-text("Continue")')
  await looking.waitForSelector('text=/Welcome( back)?, gallery/')
  await looking.goto(WEB + '/#private')
  await looking.waitForSelector('.tile-main[title="a-drawing.svg"] img')
  // Its sizes may still be in the making; the page looks again by itself.
  await looking.waitForSelector('.tile-main[title="a-large.png"] img', { timeout: 60_000 })
  assert.equal(await wide('a-large.png'), 360, 'the small size, not the original')
  await looking.waitForTimeout(500)
  const photo = (await gallery.list(pictures, { view: 'all' })).find(
    (x) => x.name === 'a-large.png',
  )
  assert.ok(!fetched.some((u) => u.includes(photo.id)), 'the large original is never fetched')
  assert.ok(small.some((u) => u.includes(photo.id)))
  const n = fetched.length
  assert.ok(n > 0 && n < 45, `only pictures near the screen are fetched: ${n}`)
  await looking.goto(WEB + '/#settings')
  await looking.waitForSelector('dialog[open] >> text=Use less data')
  assert.equal(new URL(looking.url()).hash, '#home', 'Settings opens over Home')
  await looking.click('[role=switch][aria-label="Use less data"]')
  await looking.waitForSelector('[aria-label="Use less data"][aria-checked=true]')
  await looking.goto(WEB + '/#private')
  await looking.reload()
  await looking.waitForSelector('.tile-main[title^="dot-"] img')
  await looking.waitForTimeout(500)
  assert.equal(await looking.locator('.tile-main[title="a-drawing.svg"] img').count(), 0)
  await looking.waitForSelector('.tile-main[title="a-large.png"] img')

  console.log(
    'Stability journey passed: link moved on while open, failed copy refresh, unreadable shared list, withdrawal across tabs, invitation by email, private restore, export, sign-out during a copy, sign-in ended elsewhere, pictures fetched when seen, less data.',
  )
} finally {
  await browser?.close()
  server.kill()
  web.close()
  mail.close()
}
