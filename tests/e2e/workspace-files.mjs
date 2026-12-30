/* global navigator, localStorage, FormData, File, EventTarget */
// End-to-end: the main workspace in connected mode against the built API, in a real browser.
// Prerequisites: `npm run build` with NEXT_PUBLIC_API_URL=http://127.0.0.1:8797, `npm run build`
// in api/, and Playwright with Chromium. CI runs this in the e2e job.
import { spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { createReadStream, existsSync, mkdtempSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { browserType, isFault, ownAnswers } from './browser.mjs'
import { cspWithApi } from '../../scripts/csp.mjs'
import { journeyStorage } from './storage-edge.mjs'

// A part goes through the server, or straight to storage when E2E_S3_ENDPOINT is set.
const THIRD_PART = /\/parts\/3$|[?&]partNumber=3(&|$)/
const partOf = (q) => {
  const url = new URL(q.url())
  return url.searchParams.get('partNumber') ?? url.pathname.split('/').at(-1)
}

const API = 'http://127.0.0.1:8797'
const WEB_PORT = 8796
const WEB = `http://127.0.0.1:${WEB_PORT}`
// One red pixel.
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
  'base64',
)
const work = mkdtempSync(join(tmpdir(), 'donloft-e2e-'))
const storage = await journeyStorage(WEB)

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
    'Content-Security-Policy': cspWithApi(API, storage.url),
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
    DONLOFT_WEBHOOKS_ALLOW_LOCAL: '1',
    DONLOFT_APP_DEVELOPERS: '*',
    ...storage.env,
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
  writeFileSync(join(work, 'note.txt'), 'Hello DonLoft v1\n')
  writeFileSync(join(work, 'note2.txt'), 'Hello DonLoft v2 edited\n')
  const who = 'workspace'
  const H = { 'X-Dev-Person': who }
  const scope = (await (await fetch(API + '/v1/scopes', { headers: H })).json())[0].id
  const server = async (view = 'all') =>
    (await (await fetch(`${API}/v1/scopes/${scope}/items?view=${view}`, { headers: H })).json())
      .items
  const until = async (check, what) => {
    for (let i = 0; i < 40; i++) {
      if (await check()) return
      await new Promise((r) => setTimeout(r, 250))
    }
    throw new Error('Timed out waiting for ' + what)
  }

  browser = await browserType.launch()
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, ...ownAnswers })
  const errors = []
  page.on('pageerror', (e) => isFault(e) && errors.push(String(e)))
  page.on('console', (m) => {
    if (/Content Security Policy/i.test(m.text())) errors.push(m.text())
  })
  // The list re-renders when the server answers, which can close an open menu: retry.
  const menu = async (name, item) => {
    for (let attempt = 0; ; attempt++) {
      try {
        await page.click(`button[aria-label="Actions for ${name}"]`, { timeout: 10000 })
        // The menu can open a moment after the click.
        await page.waitForSelector('.popup')
        await (await page.$('.popup >> text="More"'))?.click()
        await page.click(`.popup >> text="${item}"`, { timeout: 3000 })
        return
      } catch (e) {
        if (attempt === 3) throw e
        await page.keyboard.press('Escape')
        await page.waitForTimeout(500)
      }
    }
  }

  // Sign in (test names on this server), then make a folder and upload a file.
  await page.goto(WEB + '/#signin')
  await page.fill('input', who)
  await page.click('button:has-text("Continue")')
  await page.waitForSelector(`text=/Welcome( back)?, ${who}/`)
  await page.click('button:has-text("Create folder")')
  await page.fill('dialog[open] input', 'Clients')
  await page.click('dialog[open] button.primary')
  await until(async () => (await server()).some((x) => x.name === 'Clients'), 'the folder')
  await page.evaluate("location.hash = 'private'")
  await page
    .locator('input[type=file]:not([webkitdirectory])')
    .first()
    .setInputFiles(join(work, 'note.txt'))
  await page.waitForSelector('text=Uploaded note.txt')
  assert.ok((await server()).some((x) => x.name === 'note.txt' && x.bytes === 17))

  // Star, rename and move.
  await menu('note.txt', 'Add to Starred')
  await until(async () => (await server('starred')).length === 1, 'the star')
  await menu('note.txt', 'Rename')
  await page.fill('dialog[open] input', 'notes final.txt')
  await page.click('dialog[open] button.primary')
  await until(async () => (await server()).some((x) => x.name === 'notes final.txt'), 'rename')
  await menu('notes final.txt', 'Move')
  await page.click('dialog[open] >> text=Clients')
  await page.click('dialog[open] button.primary')
  const folder = (await server()).find((x) => x.name === 'Clients')
  await until(
    async () => (await server()).some((x) => x.parentId === folder.id),
    'the move into Clients',
  )

  // Trash and restore, from Starred.
  await page.evaluate("location.hash = 'starred'")
  await menu('notes final.txt', 'Move to Trash')
  await page.click('dialog[open] button.danger, dialog[open] button.primary')
  await until(async () => (await server('trash')).length === 1, 'trash')
  await page.evaluate("location.hash = 'trash'")
  await menu('notes final.txt', 'Restore')
  await until(async () => (await server('trash')).length === 0, 'restore')

  // Preview, a second version, history and restoring the first version.
  await page.evaluate("location.hash = 'private'")
  await page.click('text=Clients')
  // In the list: the message "Restored notes final.txt" may still be on the screen.
  await page.click('main >> text=notes final.txt')
  await page.waitForSelector('text=Hello DonLoft v1')
  await page.click('button[aria-label="Version history"]')
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.click('text=Upload new version'),
  ])
  await chooser.setFiles(join(work, 'note2.txt'))
  await page.waitForSelector('text=Updated notes final.txt')
  await page.click('text=notes final.txt')
  await page.waitForSelector('text=Hello DonLoft v2 edited')
  await page.click('button[aria-label="Version history"]')
  await page.click('.pv-versions button >> nth=1')
  await page.waitForSelector('text=Hello DonLoft v1')
  // Shown at once; the version gets its real ID, and is read again, when the list has loaded.
  const restored = page.waitForResponse((r) => r.url().includes('/versions?') && r.ok())
  await page.click('text=Restore this version')
  await page.waitForSelector('text=Restored as a new version')
  await restored
  const [dl] = await Promise.all([
    page.waitForEvent('download'),
    page.click('button[aria-label="Download"]'),
  ])
  const chunks = []
  for await (const c of await dl.createReadStream()) chunks.push(c)
  assert.equal(Buffer.concat(chunks).toString(), 'Hello DonLoft v1\n')
  await page.keyboard.press('Escape')

  // Delete forever from Trash.
  await page.evaluate("location.hash = 'private'")
  await menu('Clients', 'Move to Trash')
  await page.click('dialog[open] button.danger, dialog[open] button.primary')
  await until(async () => (await server('trash')).length === 1, 'folder in trash')
  await page.evaluate("location.hash = 'trash'")
  // Enter held on a menu entry opens the question. It must not press anything in it as well.
  await page.click('button[aria-label="Actions for Clients"]')
  await page.waitForSelector('.popup')
  await (await page.$('.popup >> text="More"'))?.click()
  await page.locator('.popup >> text="Delete forever"').focus()
  const pressed = () => page.evaluate('window.pressed')
  await page.evaluate(
    "window.pressed = 0; document.addEventListener('click', () => window.pressed++, true)",
  )
  for (let i = 0; i < 15; i++) {
    await page.keyboard.down('Enter')
    await page.waitForTimeout(40)
  }
  await page.keyboard.up('Enter')
  assert.equal(await pressed(), 1)
  await page.click('dialog[open] button.danger')
  await until(async () => (await server('trash')).length === 0, 'delete forever')
  assert.deepEqual(await server(), [])

  // Copy a file, then share the copy with an invitation link.
  await page.evaluate("location.hash = 'private'")
  await page
    .locator('input[type=file]:not([webkitdirectory])')
    .first()
    .setInputFiles(join(work, 'note.txt'))
  await page.waitForSelector('text=Uploaded note.txt')
  await menu('note.txt', 'Copy')
  // The copy is shown at once and gets its real ID when the list is read again.
  const listed = page.waitForResponse((r) => r.url().includes('view=all') && r.ok())
  await page.click('dialog[open] button.primary')
  await listed
  await until(async () => (await server()).some((x) => x.name === 'note (1).txt'), 'the copy')
  await menu('note (1).txt', 'Manage access')
  await page.click('dialog[open] >> text=The first person who opens the link')
  await page.fill('dialog[open] input[aria-label="Your own note for this link"]', 'Friend')
  await page.click('dialog[open] >> text=Create link')
  const link = await page.inputValue('dialog[open] input[aria-label="Invitation link"]')
  assert.match(link, /#invite\/[A-Za-z0-9_-]{30,}$/)
  await page.waitForSelector('dialog[open] >> text=the first person with the link')
  // A review link for this version with comments, readable without signing in.
  await page.check('dialog[open] section[aria-label="Review links"] input[type=checkbox]')
  await page.click('dialog[open] section[aria-label="Review links"] >> text=Create link')
  await until(async () => (await server()).some((x) => x.review), 'the review link')
  const review = (await server()).find((x) => x.review).review
  const reviewUrl = WEB + '/#review/' + review.token
  // The panel shows the server's link once it settles.
  await page.waitForSelector(`dialog[open] a[href$="#review/${review.token}"]`)
  // A second link on the same file, with a note, a password and one download.
  await page.click('dialog[open] >> text=Note, password and download limit')
  await page.fill('dialog[open] input[placeholder^="Who this link is for"]', 'Printer')
  await page.fill('dialog[open] input[placeholder^="At least 6"]', 'blue door')
  await page.fill('dialog[open] input[placeholder="No limit"]', '1')
  await page.click('dialog[open] >> text=Create another link')
  await page.waitForSelector(
    'dialog[open] article[aria-label=Printer] >> text=0 of 1 download used',
  )
  const manage = async () =>
    (
      await (
        await fetch(
          `${API}/v1/scopes/${scope}/items/${(await server()).find((x) => x.review).id}/review-links`,
          { headers: H },
        )
      ).json()
    ).items
  const locked = (await manage()).find((l) => l.label === 'Printer')
  assert.equal((await manage()).length, 2)
  if (process.env.E2E_SHOTS)
    await page
      .locator('dialog[open] section[aria-label="Review links"]')
      .screenshot({ path: join(process.env.E2E_SHOTS, 'review-links.png') })
  await page.click('dialog[open] >> text=Done')
  // Publish the file's public page.
  await menu('note (1).txt', 'Send')
  await page.click('dialog[open] .snd-ways >> text=Publish')
  await page.click('dialog[open] button:has-text("Publish v1")')
  await until(async () => (await server()).some((x) => x.publication), 'the public page')
  const publication = (await server()).find((x) => x.publication).publication
  const publicUrl = WEB + '/#public/' + publication.id
  await page.waitForSelector(`dialog[open] a[href="${API}/p/${publication.id}"]`)
  // How the page is found and shown: closed until the owner says otherwise.
  const pageForm = page.locator('dialog[open] form[aria-label="Public page settings"]')
  assert.equal(await pageForm.locator('input[type=checkbox]').isChecked(), false)
  await pageForm.locator('text=Title and description').click()
  await pageForm.locator('input').first().fill('A note for everyone')
  await pageForm.locator('input[type=checkbox]').check()
  await pageForm.locator('select').selectOption('On any website')
  await pageForm.locator('text=Save page settings').click()
  await pageForm.locator(`textarea[readonly]`).waitFor()
  assert.ok(
    (await pageForm.locator('textarea[readonly]').inputValue()).includes(
      `src="${API}/embed/${publication.id}"`,
    ),
  )
  if (process.env.E2E_SHOTS)
    await pageForm.screenshot({ path: join(process.env.E2E_SHOTS, 'page-settings.png') })
  await page.click('dialog[open] >> text=Done')

  // Make private ends everything at once, an invitation nobody has accepted yet included.
  const original = (await server()).find((x) => x.name === 'note.txt').id
  const invites = async () =>
    (
      await (
        await fetch(`${API}/v1/scopes/${scope}/items/${original}/invites`, { headers: H })
      ).json()
    ).items
  await menu('note.txt', 'Send')
  await page.click('dialog[open] .snd-ways >> text=Publish')
  await page.click('dialog[open] button:has-text("Publish v1")')
  await until(
    async () => (await server()).some((x) => x.id === original && x.publication),
    'the second public page',
  )
  await page.click('dialog[open] >> text=Done')
  await menu('note.txt', 'Manage access')
  await page.click('dialog[open] >> text=The first person who opens the link')
  await page.click('dialog[open] >> text=Create link')
  await until(async () => (await invites()).some((i) => i.state === 'pending'), 'the invitation')
  await page.click('dialog[open] button:has-text("Make private")')
  await page.click('dialog[open] button:has-text("Remove all")')
  await until(
    async () =>
      !(await server()).find((x) => x.id === original).publication &&
      !(await invites()).some((i) => i.state === 'pending'),
    'everything to end',
  )
  await page.click('dialog[open] >> text=Done')

  // A private note on the copy, from the preview's comment panel.
  const threads = async () =>
    (await (await fetch(`${API}/v1/scopes/${scope}/threads`, { headers: H })).json()).items
  await page.click('text=note (1).txt')
  await page.click('button[aria-label="Annotate and comment"]')
  await page.fill('textarea[aria-label="Version comment"]', 'Private: check the price')
  await page.click('button:has-text("Post")')
  await until(async () => (await threads()).length === 1, 'the private note')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')

  // A collection of the original file, published as a gallery link.
  const list = async (what) =>
    (await (await fetch(`${API}/v1/scopes/${scope}/${what}`, { headers: H })).json()).items
  await page.evaluate("location.hash = 'collections'")
  await page.click('button:has-text("New collection")')
  await page.fill('input[placeholder="Summer lookbook"]', 'Lookbook')
  await page.click('button[aria-label="Select note.txt"]')
  await page.click('button:has-text("Review & publish")')
  await page.click('button:has-text("Publish collection")')
  await until(async () => (await list('collections')).some((c) => c.published), 'the gallery')
  const galleryUrl = WEB + '/#gallery/' + (await list('collections'))[0].published.token

  // Files from the phone's share menu: the service worker keeps them, and the person says where to.
  // Only Android's Chromium browsers offer this, and in WebKit this page has no service worker.
  if (browserType.name() === 'chromium') {
    const fromPhone = () =>
      page.evaluate(async () => {
        await navigator.serviceWorker.ready
        const form = new FormData()
        form.append('files', new File(['from the gallery'], 'gallery.jpg', { type: 'image/jpeg' }))
        form.append('files', new File(['a clip'], 'clip.mp4', { type: 'video/mp4' }))
        await fetch('/share', { method: 'POST', body: form })
      })
    await fromPhone()
    const share = async (button) => {
      await page.goto(WEB + '/?shared=1')
      await page.waitForSelector('dialog[open]:has-text("These 2 files")')
      assert.equal(new URL(page.url()).search, '')
      await page.click(`dialog[open] button:has-text("${button}")`)
    }
    await share('Save files')
    const arrived = async () =>
      (await server()).filter((x) => ['gallery.jpg', 'clip.mp4'].includes(x.name))
    await until(async () => (await arrived()).length === 2, 'the shared files')
    assert.equal(await page.evaluate(() => caches.has('donloft-shared')), false)
    const discard = async () => {
      for (const x of await arrived())
        await fetch(`${API}/v1/scopes/${scope}/items/${x.id}/trash`, {
          method: 'POST',
          headers: { ...H, 'If-Match': `"${x.revision}"`, 'Idempotency-Key': randomUUID() },
        })
    }
    await discard()
    // The same again, and straight on to a link to both.
    await fromPhone()
    await share('Save and send a link')
    await page.waitForSelector('dialog[open]:has-text("2 items")')
    await page.click('dialog[open] button[aria-label="Close"]')
    await discard()
    await page.reload()
  }

  // The owner's own upload: paused, the page closed, the file chosen again, and only the rest sent.
  // With less data on a mobile network a large one waits, and "Upload now" goes ahead.
  const network = await browser.newContext(ownAnswers)
  await network.addInitScript(() => {
    const c = Object.assign(new EventTarget(), { type: 'wifi', saveData: false })
    Object.defineProperty(navigator, 'connection', { value: c })
    localStorage.setItem('donloft.server.person', 'traveller')
  })
  const road = await network.newPage()
  await road.goto(WEB + '/#private')
  const picker = 'input[aria-label="Upload files"]'
  await road.waitForSelector(picker, { state: 'attached' })
  writeFileSync(join(work, 'trip.mov'), randomBytes(20 * 1024 * 1024))
  await road.route(THIRD_PART, (route) => route.abort())
  await road.setInputFiles(picker, join(work, 'trip.mov'))
  await road.waitForSelector('text=Waiting for the connection')
  await road.click('button[aria-label="Pause trip.mov"]')
  await road.waitForSelector('.trf-status:has-text("Paused at 80%")')
  await road.unroute(THIRD_PART)
  await road.reload()
  await road.waitForSelector('text=Choose the original file to continue')
  const rest = []
  const sees = (q) => q.method() === 'PUT' && rest.push(partOf(q))
  road.on('request', sees)
  await road.setInputFiles('input[aria-label="Choose original file"]', [])
  const [choosing] = await Promise.all([
    road.waitForEvent('filechooser'),
    road.click('button[aria-label="Choose original file trip.mov"]'),
  ])
  await choosing.setFiles(join(work, 'trip.mov'))
  await road.waitForSelector('text=Saved to DonLoft')
  assert.deepEqual(rest, ['3'])
  await road.evaluate(() => {
    localStorage.setItem('dl33-data', 'less')
    navigator.connection.type = 'cellular'
  })
  writeFileSync(join(work, 'road.mov'), randomBytes(11 * 1024 * 1024))
  await road.setInputFiles(picker, join(work, 'road.mov'))
  await road.waitForSelector('text=Waiting for Wi-Fi')
  assert.deepEqual(rest, ['3'])
  await road.click('button[aria-label="Upload now road.mov"]')
  await road.waitForSelector('.trf-row:has-text("road.mov") >> text=Saved to DonLoft')
  // A large file says its size before it is fetched.
  const fetched = []
  road.on('request', (q) => q.url().includes('/content') && fetched.push(q.url()))
  await road.locator('main >> text=road.mov').first().click()
  await road.waitForSelector('dialog[open] button:has-text("Open 11 MB")')
  assert.deepEqual(fetched, [])
  await road.click('dialog[open] button:has-text("Open 11 MB")')
  await until(async () => fetched.length > 0, 'the file itself')
  await network.close()

  // A file request: an upload-only link into a new folder.
  await page.evaluate("location.hash = 'requests'")
  await page.click('button:has-text("New request")')
  await page.fill('dialog[open] input[placeholder="Campaign photos"]', 'Campaign photos')
  await page.click('dialog[open] button:has-text("Create request")')
  await until(async () => (await list('requests')).some((r) => r.token), 'the request')
  const request = (await list('requests'))[0]
  const dropUrl = WEB + '/#drop/' + request.token
  await until(async () => (await server()).some((x) => x.id === request.folderId), 'its folder')

  // The history comes from the server.
  await page.evaluate("location.hash = 'activity'")
  await page.waitForSelector('text=Created file request “Campaign photos”')
  await page.waitForSelector('text=Published collection “Lookbook”')
  await page.waitForSelector('text=Deleted Clients forever')

  // Someone who may not connect apps sees the ID that whoever runs DonLoft needs.
  const closed = async (route) => {
    const answer = await route.fetch()
    await route.fulfill({ response: answer, json: { ...(await answer.json()), mayConnect: false } })
  }
  await page.route('**/v1/apps', closed)
  await page.evaluate("location.hash = 'developers'")
  const me = await (await fetch(API + '/v1/me', { headers: H })).json()
  await page.waitForSelector('code:has-text("' + me.principalId + '")')
  assert.equal(await page.locator('button:has-text("Connect an app")').count(), 0)
  await page.unroute('**/v1/apps', closed)
  await page.evaluate("location.hash = 'activity'")
  await page.waitForSelector('text=Created file request “Campaign photos”')

  // An app's storage, from the Developers page: connect, see its details, switch it off and on.
  await page.goto(WEB + '/#developers')
  await page.waitForSelector('text=No apps yet')
  await page.click('button:has-text("Connect an app")')
  await page.fill('dialog[open] input >> nth=0', 'Tool Tracker')
  await page.fill('dialog[open] input >> nth=1', 'not an ID')
  await page.click('dialog[open] button.primary')
  await page.waitForSelector('text=Enter the app’s ID from AccessLobby')
  const appId = randomUUID()
  await page.fill('dialog[open] input >> nth=1', 'machine-' + appId)
  await page.click('dialog[open] button.primary')
  await page.waitForSelector('text=Waiting for the app')
  await page.waitForSelector('dd:has-text("' + appId + '")')
  const connectedApp = async () =>
    (await (await fetch(API + '/v1/apps', { headers: H })).json()).items[0]
  assert.equal((await connectedApp()).accessLobbyId, appId)
  await page.click('button:has-text("Switch off")')
  await page.click('dialog[open] button.danger')
  await page.waitForSelector('text=Everything it stored is kept')
  assert.equal((await connectedApp()).state, 'off')
  await page.click('button:has-text("Switch on")')
  await page.waitForSelector('text=Waiting for the app')
  await page.click('section[aria-label="Tool Tracker"] >> button:has-text("Webhooks")')
  await page.waitForSelector('text=No webhooks yet')
  await page.click('summary:has-text("Practice a handoff")')
  await page.waitForSelector('text=Request builder')
  await page.goto(WEB + '/#home')

  // A webhook, from Settings: add, test, a real change, trouble and recovery, pause, remove.
  const hooked = []
  let answer = 200
  // Slower than the page looks for news, so it must keep looking while a message is being sent.
  let delay = 3000
  const receiver = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      hooked.push(JSON.parse(body).type)
      setTimeout(() => res.writeHead(answer).end(), delay)
    })
  })
  await new Promise((done) => receiver.listen(0, '127.0.0.1', done))
  const address = `http://127.0.0.1:${receiver.address().port}/donloft`
  await page.click('button[aria-label="Settings"]')
  await page.click('dialog[open] button:has-text("Webhooks")')
  await page.waitForSelector('text=No webhooks yet')
  await page.click('button:has-text("Add webhook")')
  await page.fill('dialog[open] input[type=url]', address)
  await page.click('dialog[open] >> text=Only some')
  await page.click('dialog[open] button.primary')
  await page.waitForSelector('text=Choose at least one kind of change')
  await page.click('dialog[open] >> text=Files and folders')
  await page.click('dialog[open] button.primary')
  const secret = await page.inputValue('input[aria-label="Signing secret"]')
  assert.match(secret, /^whsec_/)
  await page.click('button:has-text("I saved it")')
  await page.click('button:has-text("Send a test")')
  await page.waitForSelector('.wh-log >> text=Received', { timeout: 20000 })
  assert.deepEqual(hooked, ['webhook.test'])
  answer = 500
  await page.click('button:has-text("Send a test")')
  await page.waitForSelector('text=The app answered with error 500', { timeout: 20000 })
  await page.waitForSelector('text=Having trouble')
  answer = 200
  delay = 0
  await page.click('button:has-text("Pause")')
  await page.waitForSelector('text=Changes are kept for up to 30 days')
  await page.click('button:has-text("Switch on")')
  await until(async () => hooked.length >= 3, 'the retried test message')
  await fetch(`${API}/v1/scopes/${scope}/folders`, {
    method: 'POST',
    headers: { ...H, 'Content-Type': 'application/json', 'Idempotency-Key': 'hooked' },
    body: JSON.stringify({ name: 'Hooked', parentId: null }),
  })
  await until(async () => hooked.at(-1) === 'entry.created', 'the message about the folder')
  await page.reload()
  await page.waitForSelector('text=last received')
  assert.equal(await page.locator('text=' + secret).count(), 0)
  await page.click('.wh-card button:has-text("Remove")')
  await page.click('dialog[open] button.danger')
  await page.waitForSelector('text=No webhooks yet')
  receiver.close()

  // Storage and plan pages count what the server holds.
  await page.evaluate("location.hash = 'billing'")
  await page.waitForSelector('text=Free during early access')
  await page.waitForSelector('text=5 GB per file')

  // Keep a file on this device, then open DonLoft while its server is unreachable.
  await page.evaluate("location.hash = 'private'")
  await menu('note.txt', 'Make available offline')
  await page.waitForSelector('text=Kept on this device')
  await page.route(API + '/**', (r) => r.abort())
  await page.reload()
  await page.waitForSelector('text=Showing your files from your last visit')
  await page.click('text=note.txt')
  await page.waitForSelector('text=Hello DonLoft v1')
  await page.keyboard.press('Escape')
  await menu('note.txt', 'Add to Starred')
  await page.waitForSelector('text=You’re offline')
  await page.unroute(API + '/**')
  await page.reload()
  await page.waitForSelector('.shell >> text=note.txt')
  assert.equal(await page.locator('text=Showing your files from your last visit').count(), 0)

  // Sign out returns to the website and the next visit asks to sign in.
  await page.click('button[aria-label="Account menu"]')
  await page.click('.popup >> text=Sign out')
  await page.click('dialog[open] button.primary')
  // An address set before that is put back by the page on its way there, in WebKit.
  await page.waitForSelector('text=Get started free')
  await page.goto(WEB + '/#private')
  await page.waitForSelector('text=Test name')

  // Anyone can open the review link and the public page without signing in.
  for (const [url, title] of [
    [reviewUrl, 'note (1).txt'],
    [publicUrl, 'A note for everyone'],
  ]) {
    await page.goto(url)
    await page.waitForSelector(`h1:has-text("${title}")`)
    await page.click('.front-ctas button.fbtn >> nth=0')
    await page.waitForSelector('text=Hello DonLoft v1')
  }
  // The same page as plain HTML, and inside another website.
  await page.goto(`${API}/p/${publication.id}`)
  await page.waitForSelector('h1:has-text("A note for everyone")')
  assert.equal(await page.getAttribute('meta[name=robots]', 'content'), 'index, follow')
  const elsewhere = createServer((_req, res) =>
    res
      .setHeader('Content-Type', 'text/html')
      .end(`<iframe src="${API}/embed/${publication.id}" width="600" height="400"></iframe>`),
  )
  await new Promise((done) => elsewhere.listen(0, '127.0.0.1', done))
  await page.goto(`http://127.0.0.1:${elsewhere.address().port}/`)
  await page.frameLocator('iframe').locator('h1:has-text("A note for everyone")').waitFor()
  await page.goto('about:blank')
  elsewhere.close()
  // The link with a password asks for it, tells a wrong one, and lets one browser download.
  await page.goto(WEB + '/#review/' + locked.token)
  await page.waitForSelector('text=This link has a password')
  assert.equal(await page.locator('text=note (1).txt').count(), 0)
  await page.fill('.recipient-password input', 'red door')
  await page.click('text=Open link')
  await page.waitForSelector('text=That password is not right.')
  if (process.env.E2E_SHOTS)
    await page.screenshot({ path: join(process.env.E2E_SHOTS, 'link-password.png') })
  await page.fill('.recipient-password input', 'blue door')
  await page.click('text=Open link')
  await page.waitForSelector('text=Viewing the file counts as a download')
  assert.equal((await manage()).find((l) => l.id === locked.id).downloads, 0)
  await page.click('.front-ctas button.fbtn >> nth=0')
  await page.waitForSelector('text=Hello DonLoft v1')
  await page.reload()
  await page.click('.front-ctas button.fbtn >> nth=0')
  await page.waitForSelector('text=Hello DonLoft v1')
  assert.equal((await manage()).find((l) => l.id === locked.id).downloads, 1)
  const other = await browser.newContext()
  const late = await other.newPage()
  await late.goto(WEB + '/#review/' + locked.token)
  await late.fill('.recipient-password input', 'blue door')
  await late.click('text=Open link')
  await late.waitForSelector('text=Download limit reached')
  await other.close()
  // The reviewer comments through the link and never sees the owner's private note.
  await page.goto(reviewUrl)
  await page.click('button:has-text("View and comment")')
  await page.click('button[aria-label="Annotate and comment"]')
  await page.fill('textarea[aria-label="Version comment"]', 'Please fix the date')
  await page.click('button:has-text("Post")')
  await until(
    async () => (await threads()).some((t) => t.room && t.messages[0].author === 'reviewer'),
    'the reviewer comment',
  )
  await page.waitForSelector('text=Please fix the date')
  assert.equal(await page.locator('text=Private: check the price').count(), 0)

  // The gallery opens without signing in.
  await page.goto(galleryUrl)
  await page.waitForSelector('text=Lookbook')
  await page.waitForSelector('text=note.txt')

  // Anyone with the request link can send a file; it lands in the owner's folder.
  await page.goto(dropUrl)
  await page.waitForSelector('text=Campaign photos')
  await page.setInputFiles('input[aria-label="Select request files"]', join(work, 'note2.txt'))
  // The last answer is lost on the way back; the page asks again and never delivers it twice.
  await page.route(
    '**/links/drop/*/uploads/*/complete',
    async (route) => {
      await route.fetch()
      await route.abort()
    },
    { times: 1 },
  )
  await page.click('button:has-text("Send file")')
  await page.waitForSelector('text=Files received')
  await until(
    async () =>
      (await server()).some((x) => x.parentId === request.folderId && x.name === 'note2.txt'),
    'the received file',
  )
  assert.equal((await server()).filter((x) => x.parentId === request.folderId).length, 1)

  // A large file loses its connection on the last part. After the page was closed, choosing the
  // file again sends only what is missing.
  await page.click('button:has-text("Send more files")')
  writeFileSync(join(work, 'film.mov'), randomBytes(20 * 1024 * 1024))
  await page.setInputFiles('input[aria-label="Select request files"]', join(work, 'film.mov'))
  await page.route(THIRD_PART, (route) => route.abort())
  await page.click('button:has-text("Send file")')
  await page.waitForSelector('text=Waiting for the connection')
  await page.click('button:has-text("Stop")')
  await page.waitForSelector('[role="alert"]:has-text("Press Send to carry on")')
  await page.unroute(THIRD_PART)
  await page.reload()
  await page.setInputFiles('input[aria-label="Select request files"]', join(work, 'film.mov'))
  const sentParts = []
  const count = (q) => q.method() === 'PUT' && sentParts.push(partOf(q))
  page.on('request', count)
  await page.click('button:has-text("Send file")')
  await page.waitForSelector('text=Files received')
  page.off('request', count)
  assert.deepEqual(sentParts, ['3'])
  const film = (await server()).find((x) => x.name === 'film.mov')
  assert.equal(film.bytes, 20 * 1024 * 1024)

  // The friend opens the link, signs in and finds the file under Shared.
  await page.goto(link.replace(/^https?:\/\/[^/]+/, WEB))
  await page.fill('input', 'friend')
  await page.click('button:has-text("Continue")')
  await page.waitForSelector('text=What was shared with you is ready under Shared')
  await page.waitForSelector('text=note (1).txt')
  await page.click('text=note (1).txt')
  await page.waitForSelector('text=Hello DonLoft v1')

  // The owner says where a version came from; the public page and the export carry it.
  await page.goto('about:blank')
  writeFileSync(join(work, 'poster.png'), PIXEL)
  await page.goto(WEB + '/')
  await page.evaluate("localStorage.setItem('donloft.server.person', 'about-owner')")
  await page.goto('about:blank')
  await page.goto(WEB + '/#private')
  await page.waitForSelector('h1:has-text("Private")')
  await page.setInputFiles(
    'input[type="file"][multiple]:not([webkitdirectory])',
    join(work, 'poster.png'),
  )
  await page.locator('main >> text=poster.png').first().click()
  await page.click('button[aria-label="File details"]')
  await page.click('button:has-text("Add source and description")')
  await page.selectOption('.ab-panel select', 'licensed')
  await page.click('.ab-panel button:has-text("Save")')
  await page.waitForSelector('.ab-panel [role="alert"]:has-text("Name who to credit")')
  await page.selectOption('.ab-panel select', 'ai')
  await page.fill('.ab-panel textarea', 'A small red square')
  await page.keyboard.press('Escape')
  assert.equal(await page.inputValue('.ab-panel textarea'), 'A small red square')
  await page.click('.ab-panel button:has-text("Save")')
  await page.waitForSelector('.ab-panel dd:has-text("Made with AI")')
  await page.waitForSelector('img[alt="A small red square (made with AI)"]')
  const O = { 'X-Dev-Person': 'about-owner' }
  const own = (await (await fetch(API + '/v1/scopes', { headers: O })).json())[0].id
  const poster = (
    await (await fetch(`${API}/v1/scopes/${own}/items?view=all`, { headers: O })).json()
  ).items.find((x) => x.name === 'poster.png')
  const published = await (
    await fetch(`${API}/v1/scopes/${own}/items/${poster.id}/publication`, {
      method: 'PUT',
      headers: { ...O, 'Content-Type': 'application/json', 'Idempotency-Key': 'about-page' },
      body: JSON.stringify({ versionId: poster.versionId }),
    })
  ).json()
  await page.goto('about:blank')
  await page.goto(WEB + '/#public/' + published.id)
  await page.waitForSelector('.recipient-about:has-text("Made with AI")')
  await page.goto(`${API}/p/${published.id}`)
  // The picture has loaded, not only its frame.
  await page.waitForFunction("document.querySelector('figure img')?.naturalWidth > 0")
  if (process.env.E2E_SHOTS)
    await page.screenshot({ path: join(process.env.E2E_SHOTS, 'public-page.png') })
  await page.goto(WEB + '/#public/' + published.id)
  await page.click('text=View file')
  await page.waitForSelector('.ab-note:has-text("Made with AI")')
  if (process.env.E2E_SHOT) await page.screenshot({ path: process.env.E2E_SHOT })

  // An example from the website becomes a real file of one's own.
  await page.goto(WEB + '/#save/example-0')
  await page.click('button:has-text("Save to Private")')
  await page.waitForSelector('text=Saved Coastline.jpg to Personal / Private')
  await page.reload()
  await page.waitForSelector('.tile-main[title="Coastline.jpg"]')

  storage.check()
  assert.deepEqual(errors, [])
  console.log(
    'Workspace journey passed: sign in, folder, upload, star, rename, move, trash, restore, preview, versions, download, delete forever, copy, invitation link, review link, public page, review comments, gallery, file request, activity, connected app, webhook, offline, shared download, sign out, about a version.',
  )
} finally {
  await browser?.close()
  api.kill()
  web.close()
  storage.close()
}
