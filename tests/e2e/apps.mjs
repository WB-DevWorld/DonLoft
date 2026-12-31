/* global location */
// End-to-end: giving a file to a connected app, against a small stand-in for AccessLobby.
// Prerequisites: `npm run build` with NEXT_PUBLIC_API_URL=http://127.0.0.1:8797, `npm run build`
// in api/, and Playwright with Chromium. CI runs this in the e2e job.
import { spawn } from 'node:child_process'
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { createReadStream, existsSync, mkdtempSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { browserType, isFault } from './browser.mjs'
import { donloft } from '../../kit/src/index.ts'
import { cspWithApi } from '../../scripts/csp.mjs'

// Where to put screenshots, when asked for.
const SHOTS = process.env.E2E_SHOTS
const API = 'http://127.0.0.1:8797'
const WEB_PORT = 8792
const WEB = `http://127.0.0.1:${WEB_PORT}`
const LOBBY_PORT = 8791
const LOBBY = `http://127.0.0.1:${LOBBY_PORT}`
const SITE_PORT = 8790
const SITE = `http://127.0.0.1:${SITE_PORT}`
const work = mkdtempSync(join(tmpdir(), 'donloft-apps-'))

// AccessLobby's part: it signs the app in and says that it may read here.
const APP = randomUUID()
let access = 'read'
const signer = generateKeyPairSync('rsa', { modulusLength: 2048 })
const appKey = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const b64 = (v) => Buffer.from(JSON.stringify(v)).toString('base64url')
function appToken() {
  const iat = Math.floor(Date.now() / 1000)
  const azp = 'machine-' + APP
  const claims = {
    iss: LOBBY,
    aud: 'accesslobby-machine',
    azp,
    jti: randomUUID(),
    iat,
    exp: iat + 300,
  }
  const text = `${b64({ alg: 'RS256', kid: 'k1', typ: 'JWT' })}.${b64(claims)}`
  return `${text}.${sign('RSA-SHA256', Buffer.from(text), signer.privateKey).toString('base64url')}`
}
const lobby = createServer((req, res) => {
  const json = (body) =>
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  const { pathname } = new URL(req.url, LOBBY)
  if (pathname === '/.well-known/openid-configuration')
    return json({ issuer: LOBBY, jwks_uri: LOBBY + '/jwks', token_endpoint: LOBBY + '/token' })
  if (pathname === '/jwks') {
    const key = signer.publicKey.export({ format: 'jwk' })
    return json({ keys: [{ ...key, kid: 'k1', alg: 'RS256', use: 'sig' }] })
  }
  if (pathname === '/token') return json({ access_token: appToken(), expires_in: 300 })
  if (pathname === '/v1/machine-entry')
    return json({
      contract: 'accesslobby.machine-entry.v0.1',
      identity: { id: APP, expiresAt: new Date(Date.now() + 200 * 86400000).toISOString() },
      application: { clientId: 'donloft-test', access },
    })
  res.writeHead(404).end()
}).listen(LOBBY_PORT, '127.0.0.1')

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

// The app's own site: a button that asks for a file, and the page people come back to.
let askFor
const site = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, SITE)
  if (pathname === '/kit.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript' })
    return createReadStream('kit/dist/browser.js').pipe(res)
  }
  if (pathname === '/ask') {
    const pick = await askFor()
    return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(pick))
  }
  const script =
    pathname === '/done'
      ? 'document.title = JSON.stringify(finishPick())'
      : `document.querySelector('button').onclick = async () => {
           const done = await openPicker(async () => (await fetch('/ask')).json())
           document.querySelector('p').textContent = 'Picker: ' + done.result
         }`
  res
    .writeHead(200, { 'Content-Type': 'text/html' })
    .end(
      `<title>Tool Tracker</title><button>Attach from DonLoft</button><p></p><script type="module">import { openPicker, finishPick } from '/kit.js'\n${script}</script>`,
    )
}).listen(SITE_PORT, '127.0.0.1')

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
    DONLOFT_APP_DEVELOPERS: '*',
    DONLOFT_OIDC_ISSUER: LOBBY,
    DONLOFT_OIDC_CLIENT_ID: 'donloft-test',
    DONLOFT_OIDC_REDIRECT_URI: WEB + '/auth/callback',
    DONLOFT_ACCESSLOBBY_API: LOBBY,
    DONLOFT_SITE_URL: WEB,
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
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: SHOTS ? 2 : 1,
  })
  const page = await context.newPage()
  page.setDefaultTimeout(12000)
  page.on('pageerror', (e) => isFault(e) && errors.push(String(e)))
  page.on('console', (m) => {
    if (/Content Security Policy/i.test(m.text())) errors.push(m.text())
  })
  const go = (where) => page.evaluate((h) => (location.hash = h), where)
  const shot = async (name) => {
    if (!SHOTS) return
    // Let the last message go, so it doesn't cover the page.
    await page.waitForSelector('.toast', { state: 'detached' })
    await page.screenshot({ path: join(SHOTS, name + '.png') })
  }
  await page.goto(WEB + '/#signin')
  await page.fill('input', 'ama')
  await page.click('button:has-text("Continue")')
  await page.waitForSelector('text=/Welcome( back)?, ama/')
  await go('private')
  await page
    .locator('input[type=file]:not([webkitdirectory])')
    .first()
    .setInputFiles({ name: 'receipt.txt', mimeType: 'text/plain', buffer: Buffer.from('Paid') })
  await page.waitForSelector('text=Uploaded receipt.txt')
  await page.click('text=Clear finished')
  await page.waitForSelector('.trf-panel', { state: 'detached' })

  // Nothing is connected, and nothing looks as if it were.
  await go('apps')
  await page.waitForSelector('text=No app is connected yet')
  for (const name of ['Matlao', 'MindMesh', 'ResearchFlow'])
    assert.equal(await page.locator(`main >> text=${name}`).count(), 0)
  await shot('apps-none')
  const menuFor = async (choice) => {
    await go('private')
    await page.click('button[aria-label="Actions for receipt.txt"]')
    await page.click('.popup >> text="More"')
    await page.click(`.popup >> text="${choice}"`)
  }
  await menuFor('Give to an app')
  await page.waitForSelector('dialog[open] >> text=No app is connected yet')
  await page.click('dialog[open] >> text="Open Apps"')

  // Connected by its owner, but the app itself has never signed in.
  await page.click('button:has-text("Connect an app")')
  await page.click('button:has-text("Connect an app")')
  await page.fill('dialog[open] input >> nth=0', 'Tool Tracker')
  await page.fill('dialog[open] input >> nth=1', APP)
  await page.click('dialog[open] button.primary')
  await page.waitForSelector('text=Waiting for the app')
  await go('apps')
  await page.waitForSelector('text=Not connected yet')
  assert.equal(await page.locator('button:has-text("Choose a file")').count(), 0)
  await shot('apps-waiting')

  // The app signs in, and gets a file.
  const kit = () =>
    donloft({
      url: API,
      issuer: LOBBY,
      appId: APP,
      privateKey: appKey.privateKey.export({ type: 'pkcs8', format: 'pem' }),
    })
  const app = kit()
  assert.deepEqual(await app.received(), [])
  await go('home')
  await go('apps')
  // A file that is not there yet is uploaded in the list, and is then the one being given.
  await page.click('button:has-text("Choose a file")')
  await page.setInputFiles('dialog[open] input[type=file]', {
    name: 'quote.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Quote'),
  })
  await page.waitForSelector('dialog[open] form b:has-text("quote.txt")')
  await page.click('dialog[open] button:has-text("Cancel")')
  await page.click('button:has-text("Choose a file")')
  await page.click('.picker-files button:has-text("receipt.txt")')
  await page.fill('dialog[open] input[maxlength="160"]', 'Receipt for the drill')
  await shot('apps-give')
  await page.click('dialog[open] button:has-text("Give to Tool Tracker")')
  await page.waitForSelector('text=Tool Tracker can now download receipt.txt')
  await page.waitForSelector('text=Not downloaded yet')
  const [file] = await app.received()
  assert.equal(file.note, 'Receipt for the drill')
  assert.equal(await (await app.receive(file.id)).text(), 'Paid')
  await go('home')
  await go('apps')
  await page.waitForSelector('.ap-log >> text=/^Downloaded .* Until/')
  await shot('apps-given')
  await page.setViewportSize({ width: 390, height: 844 })
  await shot('apps-given-phone')
  const wide = await page.evaluate('document.documentElement.scrollWidth')
  assert.ok(wide <= 390, 'the page fits a phone')
  await page.setViewportSize({ width: 1280, height: 800 })

  // The file no longer passes as private, and Manage access can stop the app too.
  await menuFor('Manage access')
  await page.waitForSelector('dialog[open] >> text=Tool Tracker · Receipt for the drill')
  await page.click('dialog[open] section[aria-label="App access"] button:has-text("Stop")')
  await page.waitForSelector('dialog[open] section[aria-label="App access"]', { state: 'detached' })
  await page.click('dialog[open] button:has-text("Done")')
  await go('apps')
  await page.waitForSelector('.ap-log >> text=/Stopped/')
  await assert.rejects(app.receive(file.id), { status: 404 })

  // From the file's menu, then stopped on the Apps page.
  await menuFor('Give to an app')
  await page.click('dialog[open] button:has-text("Give to Tool Tracker")')
  await page.waitForSelector('text=Tool Tracker can now download receipt.txt')
  assert.equal((await app.received()).length, 1)
  await go('apps')
  await page.click('button[aria-label="Stop Tool Tracker from downloading receipt.txt"]')
  await page.waitForSelector('text=Tool Tracker can’t download receipt.txt any more')
  assert.deepEqual(await app.received(), [])

  // Make private stops the app as well.
  await menuFor('Give to an app')
  await page.click('dialog[open] button:has-text("Give to Tool Tracker")')
  await page.waitForSelector('text=Tool Tracker can now download receipt.txt')
  assert.equal((await app.received()).length, 1)
  await menuFor('Manage access')
  await page.click('dialog[open] button:has-text("Make private")')
  await page.click('dialog[open] button:has-text("Remove all")')
  await page.waitForSelector('text=Removed all access to receipt.txt')
  for (let i = 0; (await app.received()).length; i++) {
    assert.ok(i < 40, 'the app can still download the file')
    await new Promise((r) => setTimeout(r, 100))
  }
  await page.click('dialog[open] button:has-text("Done")')
  await go('activity')
  await page.waitForSelector('text=Gave receipt.txt to Tool Tracker')

  // The app asks for a file from its own site, once its owner has said what that site is.
  await assert.rejects(app.askForFile({ returnUrl: SITE + '/done' }), { code: 'website_needed' })
  await go('developers')
  await page.click('button:has-text("Edit")')
  await page.fill('dialog[open] input[type=url]', SITE + '/')
  await page.click('dialog[open] button.primary')
  await page.waitForSelector('text=App saved')
  let picked
  askFor = async () =>
    (picked = await app.askForFile({
      note: 'Receipt for Drill 12',
      accept: ['text/plain'],
      record: { type: 'drill', id: '12', label: 'Drill 12', url: SITE + '/tools/12' },
      returnUrl: SITE + '/done',
    }))
  const start = (await app.events({ from: 'end' })).cursor
  const theirs = await context.newPage()
  theirs.setDefaultTimeout(12000)
  await theirs.goto(SITE)
  const openPicker = async () => {
    const [w] = await Promise.all([context.waitForEvent('page'), theirs.click('button')])
    w.setDefaultTimeout(12000)
    w.on('pageerror', (e) => isFault(e) && errors.push(String(e)))
    await w.waitForSelector('h1:has-text("Choose a file for Tool Tracker")')
    return w
  }
  // Going back gives nothing.
  let picker = await openPicker()
  assert.ok(await picker.isDisabled('button:has-text("Give to Tool Tracker")'))
  await picker.click('button:has-text("Back to Tool Tracker")')
  await theirs.waitForSelector('text=Picker: cancelled')
  assert.equal((await app.pick(picked.id)).state, 'open')

  // A file uploaded in the picker is chosen at once.
  picker = await openPicker()
  await picker.waitForSelector('text=receipt.txt')
  await picker.setInputFiles('input[type=file]', {
    name: 'invoice.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Invoice'),
  })
  await picker.waitForSelector('text=as it is now, with your name')
  assert.ok(await picker.isChecked('label:has-text("invoice.txt") input'))
  if (SHOTS) {
    await picker.setViewportSize({ width: 520, height: 720 })
    await picker.screenshot({ path: join(SHOTS, 'pick.png') })
    await picker.setViewportSize({ width: 390, height: 844 })
    await picker.screenshot({ path: join(SHOTS, 'pick-phone.png') })
  }
  await picker.setViewportSize({ width: 320, height: 640 })
  const narrow = await picker.evaluate('document.documentElement.scrollWidth')
  assert.ok(narrow <= 320, 'the picker fits a small phone')
  await picker.click('button:has-text("Give to Tool Tracker")')
  await theirs.waitForSelector('text=Picker: given')
  if (!picker.isClosed()) await picker.waitForEvent('close')
  const answer = await app.pick(picked.id)
  assert.equal(answer.state, 'given')
  assert.equal(await (await app.receive(answer.receivedId)).text(), 'Invoice')
  assert.equal((await app.links({ record: '12' }))[0].receivedId, answer.receivedId)
  // The app hears of it without a webhook, within a few seconds.
  const heard = []
  let cursor = start
  for (let i = 0; !heard.length; i++) {
    assert.ok(i < 40, 'the event did not come')
    // Events of the seconds before the start may come too; only this pick's count.
    cursor = await app.catchUp(cursor, (e) => {
      if (e.data.pickId) heard.push([e.type, e.data.pickId])
    })
    if (!heard.length) await new Promise((r) => setTimeout(r, 500))
  }
  assert.deepEqual(heard, [['handoff.created', picked.id]])

  // An answered request is over, and says so.
  await go('pick/' + picked.id)
  await page.waitForSelector('text=A file was already given for this request.')
  await go('pick/' + randomUUID())
  await page.waitForSelector('text=This request is not available')

  // The record shows on the Apps page, and before the file is deleted.
  await page.goto('about:blank')
  await page.goto(WEB + '/#apps')
  await page.waitForSelector('.ap-log a:has-text("Drill 12")').catch(async (e) => {
    console.error(page.url(), await page.innerText('body'))
    throw e
  })
  assert.equal(
    await page.getAttribute('.ap-log a:has-text("Drill 12")', 'href'),
    SITE + '/tools/12',
  )
  await go('private')
  await page.click('button[aria-label="Actions for invoice.txt"]')
  await page.click('.popup >> text="Move to Trash"')
  await page.waitForSelector('dialog[open] >> text=An app still uses what you are deleting')
  await page.waitForSelector(
    'dialog[open] li:has-text("Tool Tracker: invoice.txt, used for Drill 12")',
  )
  await shot('trash-warning')
  await page.click('dialog[open] button:has-text("Move to Trash")')
  for (let i = 0; (await app.received()).length; i++) {
    assert.ok(i < 40, 'the app can still download the file')
    await new Promise((r) => setTimeout(r, 100))
  }

  // The app keeps the files of two shops apart, and its owner sees how much each uses.
  await go('developers')
  const spaces = page.locator('button:has-text("Shops and customers")')
  await spaces.click()
  await page.waitForSelector('text=This app keeps all its files together')
  // To store files it needs Read and change; a new sign-in asks AccessLobby again.
  access = 'write'
  const shops = kit()
  const [north, south] = [shops.space('north', 'North shop'), shops.space('south', 'South shop')]
  const photo = await north.put('return-1.txt', 'x'.repeat(2048))
  await south.put('return-1.txt', 'y')
  await assert.rejects(south.get(photo.fileId, photo.versionId), { status: 404 })
  await spaces.click()
  await spaces.click()
  await page.waitForSelector(
    '.dev-details div:has(dt:text-is("North shop")) dd:has-text("2 KB of")',
  )
  await page.waitForSelector('.dev-details dt:text-is("South shop")')
  await shot('app-spaces')

  assert.deepEqual(errors, [])
  console.log(
    'Apps journey passed: none connected, waiting, give a file, the app downloads it, stopped from Manage access, from Apps and by Make private, history, the app asks for a file, the picker, the event, the record, the warning before Trash, and separate storage for each shop.',
  )
} finally {
  await browser?.close()
  api.kill()
  web.close()
  site.close()
  lobby.close()
}
