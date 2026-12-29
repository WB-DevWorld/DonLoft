/* global document, location */
// End-to-end: closing a DonLoft account and changing one's mind (docs/closing-an-account.md). What
// happens when the time is over is tested in api/tests/account.test.ts.
// Prerequisites: `npm run build` with NEXT_PUBLIC_API_URL=http://127.0.0.1:8797, `npm run build`
// in api/, and Playwright with Chromium. CI runs this in the e2e job.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createReadStream, existsSync, mkdtempSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { browserType, isFault, ownAnswers } from './browser.mjs'
import { cspWithApi } from '../../scripts/csp.mjs'

// Where to put screenshots, when asked for.
const SHOTS = process.env.E2E_SHOTS
const API = 'http://127.0.0.1:8797'
const WEB_PORT = 8796
const WEB = `http://127.0.0.1:${WEB_PORT}`
const work = mkdtempSync(join(tmpdir(), 'donloft-account-'))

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
      { id: 'harbour', name: 'Harbour', members: { ama: 'owner' } },
    ]),
  },
  stdio: ['ignore', 'ignore', 'inherit'],
})
const ask = (method, path, body) =>
  fetch(API + '/v1' + path, {
    method,
    headers: {
      'x-dev-person': 'ama',
      ...(method === 'POST' && { 'idempotency-key': randomUUID() }),
      ...(body && { 'content-type': 'application/json' }),
    },
    body: body && JSON.stringify(body),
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
    ...ownAnswers,
    viewport: { width: 1280, height: 860 },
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
    await page.waitForSelector('.toast', { state: 'detached' })
    await page.screenshot({ path: join(SHOTS, name + '.png') })
  }
  const fits = async () =>
    assert.equal(
      await page.evaluate(() =>
        [document.documentElement, document.querySelector('dialog[open]')].some(
          (e) => e && e.scrollWidth > e.clientWidth + 1,
        ),
      ),
      false,
      'nothing is wider than the screen',
    )
  const dialog = page.locator('dialog[open]')
  const notice = page.getByRole('region', { name: 'Your account is closing' })

  await ask('POST', '/team/workspace')
  await page.goto(WEB + '/#signin')
  await page.fill('input', 'ama')
  await page.click('button:has-text("Continue")')
  await page.waitForSelector('text=/Welcome( back)?, ama/')
  await go('private')
  await page
    .locator('input[type=file]:not([webkitdirectory])')
    .first()
    .setInputFiles({ name: 'letter.txt', mimeType: 'text/plain', buffer: Buffer.from('Dear') })
  await page.waitForSelector('text=Uploaded letter.txt')
  await page.click('text=Clear finished')
  await page.waitForSelector('.trf-panel', { state: 'detached' })
  const own = (await (await ask('GET', '/scopes')).json()).find((x) => x.kind === 'personal').id
  const [file] = (await (await ask('GET', `/scopes/${own}/items`)).json()).items
  const link = await (
    await ask('PUT', `/scopes/${own}/items/${file.id}/publication`, {
      versionId: file.versionId,
    })
  ).json()
  const visitor = async () => (await fetch(`${API}/v1/links/${link.id}`)).status
  assert.equal(await visitor(), 200)

  // What ends and what stays, before anything happens.
  await go('settings')
  await dialog.getByRole('button', { name: 'Close your DonLoft account' }).click()
  await dialog.getByText('1 file (4 B)').waitFor()
  await dialog.getByText('You leave Harbour.').waitFor()
  await dialog.getByText('Your AccessLobby account.').waitFor()
  await shot('close-account')
  await dialog.getByRole('button', { name: 'Close my account' }).click()
  assert.equal(await notice.count(), 0, 'the box has to be ticked first')
  await page.setViewportSize({ width: 320, height: 640 })
  await fits()
  await shot('close-account-phone')
  await page.setViewportSize({ width: 1280, height: 860 })

  // No answer: the dialog says so, and nothing on the screen has changed.
  await dialog.getByRole('checkbox').check()
  await page.route('**/v1/account/closing', (r) => r.abort())
  await dialog.getByRole('button', { name: 'Close my account' }).click()
  await dialog.getByRole('alert').waitFor()
  assert.equal(await notice.count(), 0)
  await page.unroute('**/v1/account/closing')
  await dialog.getByRole('button', { name: 'Close my account' }).click()
  await notice.waitFor()
  await dialog.waitFor({ state: 'detached' })
  assert.equal(await visitor(), 404, 'nobody else can open the file')
  await shot('account-closing')

  // It is still so after a reload; the files can be read and taken away, and nothing else.
  await page.reload()
  await notice.waitFor()
  await go('storage')
  await page
    .getByRole('button', { name: /^Export/ })
    .first()
    .click()
  await dialog.getByText('1 file · 1 version').waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('heading', { name: 'Copy to your own storage' }).waitFor()
  await page.setViewportSize({ width: 320, height: 640 })
  await fits()
  await shot('account-closing-phone')
  await page.setViewportSize({ width: 1280, height: 860 })
  await go('private')
  await page.getByRole('heading', { name: 'Private' }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Upload', exact: true }).count(), 0)

  // Changing one's mind brings back what was shared.
  await notice.getByRole('button', { name: 'Keep my account' }).click()
  await page.waitForSelector('text=Your account stays open')
  await notice.waitFor({ state: 'detached' })
  assert.equal(await visitor(), 200)
  await go('settings')
  await dialog.getByRole('button', { name: 'Close your DonLoft account' }).waitFor()
  assert.deepEqual(errors, [])
  console.log('ok: an account was closing, and was kept after all')
} finally {
  await browser?.close()
  api.kill()
  web.close()
}
