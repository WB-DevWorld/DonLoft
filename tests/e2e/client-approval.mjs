/* global location, document, crypto, TextEncoder */
// End-to-end: a client without an account asks for changes, then approves the next version.
// Prerequisites: `npm run build` with NEXT_PUBLIC_API_URL=http://127.0.0.1:8797, `npm run build`
// in api/, and Playwright with Chromium. CI runs this in the e2e job.
import { spawn } from 'node:child_process'
import { createReadStream, existsSync, mkdtempSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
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
const work = mkdtempSync(join(tmpdir(), 'donloft-approval-'))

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
  const menu = async (page, name, action) => {
    await page.click(`button[aria-label="Actions for ${name}"]`)
    await page.click(`.popup >> text=${action}`)
  }
  const fits = async (page, what) => {
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    assert.ok(wide <= 0, what + ' scrolls sideways on a small phone')
  }

  const accessible = async (page, what) => {
    await page.addScriptTag({ path: createRequire(import.meta.url).resolve('axe-core/axe.min.js') })
    for (const colorScheme of ['dark', 'light']) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      const problems = await page.evaluate(async () =>
        (
          await globalThis.axe.run(document, {
            runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
          })
        ).violations.map((v) => v.id + ': ' + v.nodes.map((n) => n.target).join(', ')),
      )
      assert.deepEqual(problems, [], `${what}, ${colorScheme}`)
    }
  }

  // Ama sends a logo and asks for approval.
  const ama = await person('ama')
  await go(ama, 'private')
  await add(ama, [['logo.txt', 'First idea']])
  await file(ama, 'logo.txt').waitFor()
  await menu(ama, 'logo.txt', '/^Manage access$/')
  const links = ama.locator('dialog[open] section[aria-label="Review links"]')
  await links.getByLabel('Review version').selectOption('Follow edits')
  await links.getByText('Ask for approval').click()
  await shot(ama, 'approval-ask')
  await links.getByRole('button', { name: 'Create link' }).click()
  await links.getByText('Asks for approval').waitFor()
  const link = await links.locator('a[href*="#review/"]').evaluate((a) => a.href)

  // Kofi has no account. What they type is only called sent once the server has it.
  const kofi = await (
    await browser.newContext({
      viewport: { width: 320, height: 700 },
      deviceScaleFactor: SHOTS ? 2 : 1,
    })
  ).newPage()
  kofi.setDefaultTimeout(12000)
  kofi.on('pageerror', (e) => isFault(e) && errors.push('kofi: ' + e))
  await kofi.goto(link)
  const box = kofi.locator('section[aria-label="Your answer"]')
  await box.getByText('is waiting for your answer').waitFor()
  await box.getByRole('button', { name: 'Ask for changes' }).click()
  await fits(kofi, 'answering')
  await accessible(kofi, 'answering')
  await box.getByLabel('Your name').fill('Kofi Mensah')
  // Without words it says what is missing, instead of a grey button that says nothing.
  await box.getByRole('button', { name: 'Send request' }).click()
  assert.ok(await box.getByLabel('What should change?').evaluate((x) => x.validity.valueMissing))
  await box.getByLabel('What should change?').fill('  ')
  await box.getByRole('button', { name: 'Send request' }).click()
  await box.getByText('Write what should change.').waitFor()
  await box.getByLabel('What should change?').fill('A darker blue, please')
  await kofi.route('**/answers', (r) => r.abort())
  await box.getByRole('button', { name: 'Send request' }).click()
  await box.getByText('DonLoft did not answer').waitFor()
  assert.equal(await box.getByLabel('What should change?').inputValue(), 'A darker blue, please')
  await kofi.unroute('**/answers')
  if (SHOTS)
    await kofi.screenshot({ path: join(SHOTS, 'approval-answer-phone.png'), fullPage: true })
  await box.getByRole('button', { name: 'Send request' }).click()
  await box.getByText('Changes asked for by Kofi Mensah').waitFor()

  // Ama reads it, and sends the next version through the same link.
  await go(ama, 'home')
  await ama.reload()
  await ama.waitForSelector('.wt >> text=Kofi Mensah asks for changes to logo.txt')
  await ama.click('.wt >> text=Read answer')
  const said = ama.locator('dialog[open] section[aria-label="Answers from clients"]')
  await said.getByText('Changes asked for · v1').waitFor()
  await said.getByText('A darker blue, please').waitFor()
  await ama.click('dialog[open] >> text=Done')
  const entry = await ama.evaluate(async (base) => {
    const h = { 'x-dev-person': 'ama', 'Content-Type': 'application/json' }
    const get = async (p) => (await fetch(base + p, { headers: h })).json()
    const s = (await get('/v1/scopes')).find((x) => x.kind === 'personal').id
    const e = (await get(`/v1/scopes/${s}/items?query=logo`)).items[0]
    const data = new TextEncoder().encode('Darker idea')
    const sum = [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))]
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
    const post = async (p, body) =>
      (
        await fetch(`${base}/v1/scopes/${s}/uploads${p}`, {
          method: 'POST',
          headers: { ...h, 'Idempotency-Key': crypto.randomUUID() },
          body: JSON.stringify(body),
        })
      ).json()
    const u = await post('', { fileId: e.id, expectedRevision: e.revision, bytes: data.length })
    await fetch(`${base}/v1/scopes/${s}/uploads/${u.id}/parts/1`, {
      method: 'PUT',
      headers: {
        'x-dev-person': 'ama',
        'Content-Type': 'application/octet-stream',
        'X-Part-SHA256': sum,
      },
      body: data,
    })
    return post(`/${u.id}/complete`, { parts: [{ index: 1, bytes: data.length, sha256: sum }] })
  }, API)
  assert.ok(entry.fileId, JSON.stringify(entry))

  // Kofi's page still shows the first version: approving it now is refused, and the new one appears.
  await box.getByRole('button', { name: 'Approve' }).click()
  await box.getByRole('button', { name: 'Approve this version' }).click()
  await box.getByText('This link now shows a newer version').waitFor()
  await box.getByText('is waiting for your answer').waitFor()
  await box.getByRole('button', { name: 'Approve this version' }).click()
  await box.getByText('Approved by Kofi Mensah').waitFor()
  assert.equal(await box.getByRole('alert').count(), 0)

  await ama.reload()
  await menu(ama, 'logo.txt', '/^(Share|Manage access)$/')
  await said.getByText('Approved · v2').waitFor()
  // The dialog counts the same way, although nobody opened the file on this page.
  await links.getByText('Share v2 for viewing').waitFor()
  await said.getByText('The file has a newer version since.').waitFor()
  assert.equal(await said.locator('li').count(), 2)
  await accessible(ama, 'answers from clients')
  await said.scrollIntoViewIfNeeded()
  await shot(ama, 'approval-answers')
  await ama.setViewportSize({ width: 320, height: 700 })
  await fits(ama, 'answers from clients')

  assert.deepEqual(errors, [])
  console.log(
    'Client approval journey passed: changes asked without an account, no answer said to be sent before it was, a newer version is not approved by mistake, both answers kept.',
  )
} finally {
  await browser?.close()
  api.kill()
  web.close()
}
