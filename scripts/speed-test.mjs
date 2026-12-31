/* global document, performance, PerformanceObserver, requestAnimationFrame, window */
// How long people wait after each main step, on a phone with a slow connection.
// It makes its own API, database and files, and removes them. Never point it at a shared server.
//   NEXT_PUBLIC_API_URL=http://127.0.0.1:8793 npm run build && npm --prefix api run build
//   npm install --no-save playwright@1.63.0 && node scripts/speed-test.mjs
// SPEED_ROUNDS (default 5) visits; SPEED_VISITORS (default 0) other people using DonLoft meanwhile;
// SPEED_USED=1 a workspace with years of trash, old versions, ended links and answered comments;
// SPEED_DATABASE_URL a PostgreSQL database on this computer, empty; SPEED_CHECK=1 fails above a limit.
// Targets and results: docs/ops/speed.md.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { chromium } from 'playwright'
import { age } from './used-workspace.mjs'

const WEB_PORT = 8793
const API_PORT = 8794
const WEB = `http://127.0.0.1:${WEB_PORT}`
const API = `http://127.0.0.1:${API_PORT}`
const ROUNDS = Number(process.env.SPEED_ROUNDS ?? 5)
const VISITORS = Number(process.env.SPEED_VISITORS ?? 0)
const database = process.env.SPEED_DATABASE_URL ?? ''
const USED = Boolean(process.env.SPEED_USED)
if (USED && !database) throw new Error('SPEED_USED needs SPEED_DATABASE_URL.')
if (database && !['127.0.0.1', 'localhost', '::1'].includes(new URL(database).hostname))
  throw new Error('SPEED_DATABASE_URL must be on this computer. Other servers are refused.')
/** A phone with a slow connection, as in docs/quality/EXPERIENCE-STANDARD.md. */
const SLOW = { offline: false, latency: 150, downloadThroughput: 200_000, uploadThroughput: 93_750 }
const work = mkdtempSync(join(tmpdir(), 'donloft-speed-'))

// The site and the API at one address, compressed, as Caddy serves them.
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
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
}
const packed = new Map()
const agent = new http.Agent({ keepAlive: true })
const web = http
  .createServer((req, res) => {
    const { pathname } = new URL(req.url, WEB)
    if (/^\/(v1|auth|health)(\/|$)/.test(pathname)) {
      const { method, headers } = req
      const to = http.request(
        { agent, host: '127.0.0.1', port: API_PORT, method, path: req.url, headers },
        (r) => {
          const text = /json|text/.test(r.headers['content-type'] ?? '') && method === 'GET'
          if (!text) return res.writeHead(r.statusCode, r.headers) && r.pipe(res)
          const got = []
          r.on('data', (d) => got.push(d))
          r.on('end', () => {
            const body = gzipSync(Buffer.concat(got))
            const rest = { ...r.headers }
            delete rest['content-length']
            res.writeHead(r.statusCode, {
              ...rest,
              'content-encoding': 'gzip',
              'content-length': body.length,
            })
            res.end(body)
          })
        },
      )
      to.on('error', () => res.writeHead(502).end())
      return req.pipe(to)
    }
    let p = resolve(root, '.' + decodeURIComponent(pathname))
    if (!p.startsWith(root)) return res.writeHead(403).end()
    if (existsSync(p) && statSync(p).isDirectory()) p = join(p, 'index.html')
    if (!existsSync(p)) return res.writeHead(404).end()
    const small = /\.(html|js|css|svg|json|txt)$/.test(p)
    if (!packed.has(p)) packed.set(p, small ? gzipSync(readFileSync(p)) : readFileSync(p))
    res.writeHead(200, {
      'Content-Type': types[extname(p)] ?? 'application/octet-stream',
      'Cache-Control': pathname.startsWith('/_next/static/') ? 'max-age=31536000' : 'no-cache',
      ...(small ? { 'Content-Encoding': 'gzip' } : {}),
    })
    res.end(packed.get(p))
  })
  .listen(WEB_PORT, '127.0.0.1')

const api = spawn(process.execPath, ['dist/main.js'], {
  cwd: 'api',
  env: {
    ...process.env,
    PORT: String(API_PORT),
    HOST: '127.0.0.1',
    DONLOFT_AUTH_MODE: 'dev',
    DONLOFT_CORS_ORIGINS: WEB,
    DONLOFT_DATA_DIR: join(work, 'pg'),
    DONLOFT_STORAGE_DIR: join(work, 'objects'),
    DATABASE_URL: database,
    DONLOFT_RATE_LIMIT_PER_PERSON: '1000000000',
    DONLOFT_RATE_LIMIT_PER_IP: '1000000000',
  },
  stdio: ['ignore', 'ignore', 'inherit'],
})

/** One request to the API by this person, straight to it and at full speed. */
const as =
  (person) =>
  async (method, path, body, headers = {}) => {
    const raw = Buffer.isBuffer(body)
    const r = await fetch(API + '/v1' + path, {
      method,
      headers: {
        ...(person ? { 'X-Dev-Person': person } : {}),
        ...(method === 'GET' ? {} : { 'Idempotency-Key': randomUUID() }),
        ...(body ? { 'Content-Type': raw ? 'application/octet-stream' : 'application/json' } : {}),
        ...headers,
      },
      body: raw ? body : body && JSON.stringify(body),
    })
    assert.ok(r.ok, `${method} ${path}: ${r.status}`)
    return r.status === 204 ? undefined : r.json()
  }
async function upload(call, scope, name, bytes, parentId = null) {
  const s = `/scopes/${scope}/uploads`
  const up = await call('POST', s, { name, parentId, bytes: bytes.length })
  const parts = []
  for (let i = 1; i <= up.partCount; i++) {
    const part = bytes.subarray((i - 1) * up.partSize, i * up.partSize)
    const sha256 = createHash('sha256').update(part).digest('hex')
    await call('PUT', `${s}/${up.id}/parts/${i}`, part, { 'X-Part-SHA256': sha256 })
    parts.push({ index: i, bytes: part.length, sha256 })
  }
  return call('POST', `${s}/${up.id}/complete`, { parts })
}
const text = (name) => Buffer.from(`${name}\n` + 'A line of an ordinary document. '.repeat(40))
const photo = readFileSync('public/media/coast.jpg')
/** Ten folders of 20 files and 30 files beside them, three of them photos: an ordinary workspace. */
async function fill(person) {
  const call = as(person)
  const [{ id: scope }] = await call('GET', '/scopes')
  const files = []
  for (let f = 0; f < 10; f++) {
    const folder = await call('POST', `/scopes/${scope}/folders`, {
      name: `Client ${String(f).padStart(2, '0')}`,
      parentId: null,
    })
    for (let i = 0; i < 20; i++)
      files.push([`Job ${f}-${String(i).padStart(2, '0')}.txt`, undefined, folder.id])
  }
  for (let i = 0; i < 27; i++) files.push([`Report ${String(i).padStart(2, '0')}.txt`])
  for (let i = 0; i < 3; i++)
    files.push([`Photo ${i}.jpg`, Buffer.concat([photo, Buffer.from([i])])])
  for (const [name, bytes, parent] of files)
    await upload(call, scope, name, bytes ?? text(name), parent)
  return { call, scope }
}

/** Other people: each opens DonLoft and looks around, with a pause of 2 to 6 seconds in between. */
let quiet = false
const waits = []
async function visitor(person) {
  const call = as(person)
  const [{ id: scope }] = await call('GET', '/scopes')
  const s = '/scopes/' + scope
  await upload(call, scope, 'mine.txt', text(person))
  for (let n = 0; !quiet; n++) {
    const t = performance.now()
    if (n % 3 === 0)
      await Promise.all(
        [
          '/me',
          '/scopes',
          s + '/items?limit=200&view=all',
          s + '/items?limit=200&view=trash',
          s + '/collections',
          s + '/requests',
          s + '/threads?resolved=false',
          s + '/activity',
          s + '/usage',
          '/shared',
          '/waiting',
        ].map((p) => call('GET', p)),
      )
    else if (n % 3 === 1) await upload(call, scope, `note ${n}.txt`, photo)
    else await call('GET', s + '/items?limit=200&view=all&query=note')
    waits.push(performance.now() - t)
    await new Promise((r) => setTimeout(r, 2000 + Math.random() * 4000))
  }
}

const results = new Map()
const note = (step, kind, ms, limit) => {
  if (!results.has(step)) results.set(step, { kind, limit, times: [], answers: [] })
  results.get(step).times.push(ms)
}
/** 3 of 4 visits are at least this fast: the measure Google uses for its limits. */
const most = (list) => [...list].sort((a, b) => a - b)[Math.ceil(list.length * 0.75) - 1]

let browser
try {
  for (let i = 0; ; i++) {
    if (
      await fetch(API + '/health').then(
        (r) => r.ok,
        () => false,
      )
    )
      break
    assert.ok(i < 100, 'The API did not start')
    await new Promise((r) => setTimeout(r, 300))
  }
  const { scope } = await fill('ama')
  if (USED) {
    const { default: pg } = await import('../api/node_modules/pg/lib/index.js')
    const db = new pg.Client({ connectionString: database })
    await db.connect()
    await age(db, scope)
    await db.end()
  }
  browser = await chromium.launch()
  const phone = async (person) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 3,
      isMobile: true,
      hasTouch: true,
      serviceWorkers: 'block',
    })
    await context.addInitScript(
      ([who, home]) => {
        if (who) window.localStorage.setItem('donloft.server.person', who)
        // What the last visit left on this phone (lib/opening.ts).
        if (home) window.localStorage.setItem('donloft.signed', home)
        window.largest = 0
        window.slowest = 0
        new PerformanceObserver((l) =>
          l.getEntries().forEach((e) => (window.largest = e.startTime)),
        ).observe({ type: 'largest-contentful-paint', buffered: true })
        // How long the screen takes to answer a press, whatever the network does.
        new PerformanceObserver((l) =>
          l.getEntries().forEach((e) => {
            if (e.interactionId) window.slowest = Math.max(window.slowest, e.duration)
          }),
        ).observe({ type: 'event', durationThreshold: 16, buffered: true })
        /** Time from the next press, or from now, until `find` is on the screen. */
        window.until = (find, press) => {
          window.took = new Promise((done, fail) => {
            setTimeout(() => fail(Error('Not seen: ' + JSON.stringify(find))), 30_000)
            const look = (from) => {
              const step = () => {
                const all = [...document.querySelectorAll(find.css)].filter(
                  (e) =>
                    e.getClientRects().length &&
                    (!find.text || e.textContent.includes(find.text)) &&
                    (e.tagName !== 'IMG' || (e.complete && e.naturalWidth)),
                )
                if (find.gone ? !all.length : all.length >= (find.count ?? 1))
                  requestAnimationFrame(() => done(performance.now() - from))
                else requestAnimationFrame(step)
              }
              step()
            }
            if (!press) return look(performance.now())
            window.addEventListener('pointerdown', (e) => look(e.timeStamp), {
              capture: true,
              once: true,
            })
          })
        }
      },
      [person, person && scope + '+'],
    )
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    const cdp = await context.newCDPSession(page)
    await cdp.send('Network.enable')
    await cdp.send('Network.emulateNetworkConditions', SLOW)
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
    return page
  }
  /** Press, and wait for the result. `seen` is a CSS selector, or { css, text, count, gone }. */
  const press = async (page, step, button, seen, { limit = 1000, kind = 'press' } = {}) => {
    const find = typeof seen === 'string' ? { css: seen } : seen
    const place = typeof button === 'string' ? page.locator(button).first() : button
    await place.scrollIntoViewIfNeeded()
    await page.evaluate((f) => {
      window.slowest = 0
      window.until(f, true)
    }, find)
    await place.click()
    const ms = await page.evaluate(() => window.took)
    await page.waitForTimeout(400)
    if (step) {
      note(step, kind, ms, limit)
      results.get(step).answers.push(await page.evaluate(() => window.slowest))
    }
  }
  /** Open an address with nothing on the device yet. */
  const open = async (page, step, address, seen) => {
    await page.goto(WEB + address, { waitUntil: 'commit' })
    await page.waitForSelector(seen)
    await page.waitForTimeout(2500)
    note(step, 'open', await page.evaluate(() => window.largest), 2500)
  }
  const others = Array.from({ length: VISITORS }, (_, i) => visitor('visitor' + i))

  for (let round = 0; round < ROUNDS; round++) {
    await steps({ round, phone, press, open })
    process.stderr.write(`round ${round + 1} of ${ROUNDS}\n`)
  }
  quiet = true
  await Promise.all(others)

  const s = (ms) => (ms / 1000).toFixed(2)
  console.log('| Step | Target | 3 of 4 visits within | Slowest | Screen answers within |')
  console.log('| --- | --- | --- | --- | --- |')
  const slow = []
  for (const [step, r] of results) {
    const at = most(r.times)
    if (at > r.limit) slow.push(`${step}: ${s(at)} s, the limit is ${s(r.limit)} s`)
    console.log(
      `| ${step} | ${s(r.limit)} s | ${at > r.limit ? '**' + s(at) + ' s**' : s(at) + ' s'} | ${s(Math.max(...r.times))} s | ${r.answers.length ? s(most(r.answers)) + ' s' : ''} |`,
    )
  }
  if (VISITORS)
    console.log(
      `\n${VISITORS} other people: ${waits.length} steps, 95 in 100 answered within ${s([...waits].sort((a, b) => a - b)[Math.floor(waits.length * 0.95)])} s.`,
    )
  if (process.env.SPEED_CHECK) assert.deepEqual(slow, [])
} finally {
  await browser?.close()
  api.kill()
  web.close()
  agent.destroy()
  rmSync(work, { recursive: true, force: true })
}

async function steps({ round, phone, press, open }) {
  const page = await phone('ama')
  const tile = (name) => `.tile-main[title="${name}"]`
  const dialog = (text) => ({ css: 'dialog[open]', text })
  const gone = { css: 'dialog[open]', gone: true }
  await open(page, 'Open DonLoft, signed in', '/', '.shell h1')
  await page.waitForTimeout(1500)
  await press(page, 'Go to my files', '.bottom-dock button:has-text("Files")', tile('Client 03'))
  await press(page, 'Open a folder', tile('Client 03'), tile('Job 3-05.txt'))
  await press(page, 'Go back to all files', '.crumb >> text=Private', tile('Client 03'))
  await press(
    page,
    'Open a document',
    tile('Report 01.txt'),
    dialog('A line of an ordinary document'),
  )
  await press(page, 'Close it', 'dialog[open] button[aria-label="Close preview"]', gone)
  await press(page, 'Open a photo', tile('Photo 1.jpg'), 'dialog[open] .pv-photo img')
  await page.keyboard.press('Escape')

  // Search: names are on the phone already, words inside the files are asked from the server.
  await press(
    page,
    '',
    'button[aria-label="Search"]',
    'input[aria-label="Search files and folders"]',
  )
  await page.evaluate((f) => window.until(f), { css: tile('Job 7-13.txt') })
  await page.fill('input[aria-label="Search files and folders"]', 'Job 7-13')
  note('Search by name', 'press', await page.evaluate(() => window.took), 1000)
  await page.click('button[aria-label="Close search"]')
  await page.evaluate("location.hash = 'private'")

  // Uploading: the page answers at once, and a small file is in the list soon after.
  await page.waitForSelector(tile('Client 03'))
  const files = 'input[type=file][multiple]:not([webkitdirectory])'
  const small = (name) => ({ name, mimeType: 'text/plain', buffer: text(name) })
  await page.evaluate((f) => window.until(f), { css: '.trf-panel' })
  await page.setInputFiles(files, small(`Note ${round}.txt`))
  note('Add a file: it is on its way', 'press', await page.evaluate(() => window.took), 1000)
  await page.evaluate((f) => window.until(f), { css: tile(`Note ${round}.txt`) })
  note('Add a small file: it is in the list', 'press', await page.evaluate(() => window.took), 2000)
  await page.waitForTimeout(3000)
  const ten = Array.from({ length: 10 }, (_, i) => small(`Set ${round}-${i}.txt`))
  await page.evaluate((f) => window.until(f), {
    css: `.tile-main[title^="Set ${round}-"]`,
    count: 10,
  })
  await page.setInputFiles(files, ten)
  note(
    'Add ten small files: all in the list',
    'press',
    await page.evaluate(() => window.took),
    10_000,
  )
  await page.waitForTimeout(3000)

  const menu = async (step, name, action, seen) => {
    await press(
      page,
      step ? 'Open the menu of a file' : '',
      `button[aria-label="Actions for ${name}"]`,
      '.popup',
    )
    const row = page.locator(`.popup >> text="${action}"`)
    if (!(await row.count())) await page.click('.popup >> text="More"')
    await press(page, step, row, seen)
  }
  await menu('Send a file: the panel opens', `Note ${round}.txt`, 'Send', {
    css: 'dialog[open] button',
    text: 'Create link',
  })
  await press(
    page,
    'Send a file: the link is ready',
    'dialog[open] button:has-text("Create link")',
    dialog('Your link is ready'),
  )
  const link = await page.inputValue('dialog[open] input[aria-label="Link"]')
  await press(page, '', 'dialog[open] >> text=Done', gone)
  await menu('Rename: the window opens', `Note ${round}.txt`, 'Rename', 'dialog[open] input')
  await page.fill('dialog[open] input', `Letter ${round}.txt`)
  await press(
    page,
    'Rename: the new name shows',
    'dialog[open] button.primary',
    tile(`Letter ${round}.txt`),
  )
  await menu('Star a file', `Set ${round}-1.txt`, 'Add to Starred', { css: '.popup', gone: true })
  await menu('', `Set ${round}-0.txt`, 'Move to Trash', dialog('Move to Trash?'))
  await press(page, 'Move to Trash: it is gone', 'dialog[open] button:has-text("Move to Trash")', {
    css: tile(`Set ${round}-0.txt`),
    gone: true,
  })
  await press(
    page,
    'See what I sent',
    '.bottom-dock button:has-text("Sent")',
    tile(`Letter ${round}.txt`),
  )
  await press(page, 'See file requests', '.bottom-dock button:has-text("Requests")', {
    css: 'h1',
    text: 'Requests',
  })

  // Somebody without an account opens what was sent.
  const guest = await phone('')
  await open(
    guest,
    'Open a link with files, no account',
    new URL(link).hash.replace(/^/, '/'),
    '.dlv li',
  )
  await press(guest, 'Open the file in it', '.dlv-open', dialog('A line of an ordinary document'))
  await guest.context().close()
  await page.context().close()
}
