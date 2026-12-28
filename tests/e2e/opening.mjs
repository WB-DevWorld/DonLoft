/* global document, localStorage, requestAnimationFrame, window */
// End-to-end: what each kind of visitor downloads, and a workspace too large for one answer.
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

const API = 'http://127.0.0.1:8797'
const WEB_PORT = 8791
const WEB = `http://127.0.0.1:${WEB_PORT}`
const work = mkdtempSync(join(tmpdir(), 'donloft-opening-'))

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
    DONLOFT_RATE_LIMIT_PER_PERSON: '100000',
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
  // 230 folders inside one folder and one after them in the top folder: more than one page of the list.
  const H = { 'X-Dev-Person': 'ama', 'Content-Type': 'application/json' }
  const [{ id: scope }] = await (await fetch(API + '/v1/scopes', { headers: H })).json()
  const folder = async (name, parentId = null) => {
    const r = await fetch(`${API}/v1/scopes/${scope}/folders`, {
      method: 'POST',
      headers: { ...H, 'Idempotency-Key': name },
      body: JSON.stringify({ name, parentId }),
    })
    assert.equal(r.status, 201)
    return (await r.json()).id
  }
  const parent = await folder('Archive')
  for (let i = 0; i < 230; i++) await folder('Job ' + String(i).padStart(3, '0'), parent)
  await folder('Zebra')

  browser = await browserType.launch()
  const appFiles = /'(\/_next\/[^']+)'\.split/
    .exec(await (await fetch(WEB + '/')).text())[1]
    .split(' ')
  const faults = []
  /** Open an address as somebody new to this browser, and keep what it asked for. */
  async function visit(path, person) {
    const context = await browser.newContext({ serviceWorkers: 'block' })
    const page = await context.newPage()
    page.setDefaultTimeout(15000)
    page.on('pageerror', (e) => isFault(String(e)) && faults.push(String(e)))
    const asked = []
    page.on('request', (r) => asked.push(new URL(r.url()).pathname))
    if (person)
      await page.addInitScript((p) => localStorage.setItem('donloft.server.person', p), person)
    // Said at any moment, even for one frame.
    await page.addInitScript(() => {
      window.said = new Set()
      const look = () => {
        for (const h of document.querySelectorAll('h1'))
          if (h.checkVisibility()) window.said.add(h.textContent)
        requestAnimationFrame(look)
      }
      requestAnimationFrame(look)
    })
    return {
      page,
      asked,
      go: () => page.goto(WEB + path),
      said: () => page.evaluate(() => [...window.said]),
    }
  }
  const gotApp = (asked) => appFiles.some((f) => asked.includes(f))
  const gotPictures = (asked) =>
    asked.filter((f) => f.startsWith('/alpine') || f.startsWith('/media/'))

  // A visitor reads the website without the app, and gets it when signing in.
  const visitor = await visit('/')
  await visitor.go()
  await visitor.page.waitForSelector('.alps3 h1')
  await visitor.page.click('nav[aria-label="Website"] >> text=Plans')
  await visitor.page.waitForSelector('text=Start free with DonLoft.')
  await visitor.page.waitForTimeout(500)
  assert.ok(!gotApp(visitor.asked), 'A visitor of the website downloaded the app')
  await visitor.page.click('text="Sign in"')
  await visitor.page.waitForSelector('text=Test name')
  assert.ok(gotApp(visitor.asked))

  // Each page of the website has its own address, works without the app, and leads back to it.
  const reader = await visit('/plans/')
  await reader.go()
  await reader.page.waitForSelector('text=Start free with DonLoft.')
  await reader.page.click('nav[aria-label="Website"] >> text=Solutions')
  await reader.page.click('.front-pop >> text=Teams & businesses')
  await reader.page.waitForURL(WEB + '/solutions/teams/')
  await reader.page.waitForSelector('text=Give work its own space.')
  await reader.page.click('footer >> text=Help center')
  await reader.page.waitForURL(WEB + '/help-center/')
  await reader.page.fill('input[aria-label="Search help"]', 'withdraw')
  await reader.page.click('summary >> text=How do I take back a link?')
  await reader.page.waitForSelector('text=select Withdraw next to the link')
  await reader.page.goBack()
  await reader.page.waitForSelector('text=Give work its own space.')
  assert.ok(!gotApp(reader.asked), 'A page of the website downloaded the app')
  await reader.page.click('text="Sign in"')
  await reader.page.waitForURL(WEB + '/#signin')
  await reader.page.waitForSelector('text=Test name')
  // An address of the app that was put after a page's address still opens the app.
  await reader.page.goto(WEB + '/tour/#signin')
  await reader.page.waitForURL(WEB + '/#signin')
  await reader.page.waitForSelector('text=Test name')
  // The old address of a page still shows it.
  await reader.page.goto(WEB + '/#help-center')
  await reader.page.waitForSelector('text=How can we help?')

  // Someone signed in sees neither the website nor the sign-in page, and downloads no picture of it.
  const own = await visit('/', 'ama')
  await own.page.route(/view=all&cursor=/, async (r) => {
    await new Promise((done) => setTimeout(done, 1500))
    await r.continue()
  })
  await own.go()
  await own.page.waitForSelector('text=Showing your first files')
  await own.page.evaluate("location.hash = 'private'")
  // The top folder is complete at once.
  await own.page.waitForSelector('text=Archive')
  await own.page.waitForSelector('text=Zebra')
  await own.page.waitForSelector('text=Showing your first files', { state: 'detached' })
  await own.page.waitForSelector('text=Archive')
  assert.deepEqual(gotPictures(own.asked), [])
  for (const h of await own.said())
    assert.ok(/^(Welcome back, ama|Private)$/.test(h), 'Shown while opening: ' + h)
  // The last ones of the list are there too.
  await own.page.click('text=Archive')
  await own.page.waitForSelector('text=Job 229')

  // Each answer the page asks for early is used, not asked again.
  const early = own.asked.filter((p) => p === '/auth/session' || p === '/v1/me')
  assert.deepEqual(early.sort(), ['/auth/session', '/v1/me'])

  // A file added while the rest of the workspace is still on its way stays in the list.
  const file = (name) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(name) })
  const picker = 'input[type="file"][multiple]:not([webkitdirectory])'
  const quick = await visit('/#private', 'esi')
  await quick.go()
  await quick.page.setInputFiles(picker, file('first.txt'))
  await quick.page.waitForSelector('main >> text=first.txt')
  let answer
  const held = new Promise((r) => (answer = r))
  await quick.page.route(
    '**/v1/scopes/*/collections',
    async (r) => {
      await held
      await r.continue()
    },
    { times: 1 },
  )
  await quick.page.reload()
  await quick.page.waitForSelector('main >> text=first.txt')
  await quick.page.setInputFiles(picker, file('second.txt'))
  await quick.page.waitForSelector('.tile-main[title="second.txt"]')
  const late = quick.page.waitForResponse('**/v1/scopes/*/collections')
  answer()
  await late
  await quick.page.waitForTimeout(500)
  assert.equal(await quick.page.locator('.tile-main[title="second.txt"]').count(), 1)

  // A part that cannot be downloaded says so, and the rest of the page stays.
  const weak = await visit('/#home', 'ama')
  await weak.page.route('**/_next/static/chunks/**', (r) =>
    [...appFiles].includes(new URL(r.request().url()).pathname) ||
    r.request().url().includes('/app/') ||
    !weak.opened
      ? r.continue()
      : r.abort(),
  )
  // Its parts are not fetched in advance here, so the first use has to.
  await weak.page.addInitScript(() => (window.requestIdleCallback = () => 0))
  await weak.go()
  await weak.page.waitForSelector('text=Welcome back, ama')
  weak.opened = true
  await weak.page.evaluate("location.hash = 'team'")
  await weak.page.waitForSelector('text=This part of DonLoft did not load')
  assert.ok(await weak.page.locator('.sidebar').count())
  assert.deepEqual(faults, [])
  console.log(
    'Opening journey passed: the website without the app, each page at its own address, the app without the website, first files of a large workspace.',
  )
} finally {
  await browser?.close()
  api.kill()
  web.close()
}
