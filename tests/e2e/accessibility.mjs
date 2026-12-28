/* global window, document, localStorage, location */
// Accessibility ratchet (WCAG 2.2 A and AA rules of axe-core) on the main screens, signed out and
// signed in, at desktop and phone widths, against the built API in a real browser.
// Known problems are listed in tests/e2e/a11y-baseline.json: a new kind of problem, or more of a
// known one, fails the run; fewer passes and prints a reminder to lower the baseline.
// `node tests/e2e/accessibility.mjs --update` rewrites the baseline (only when it went down).
// Prerequisites: as tests/e2e/workspace-files.mjs.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  createReadStream,
  existsSync,
  mkdtempSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import { browserType } from './browser.mjs'
import { cspWithApi } from '../../scripts/csp.mjs'
import { demoWords } from '../demoWords.mjs'

const API = 'http://127.0.0.1:8797'
const WEB_PORT = 8795
const WEB = `http://127.0.0.1:${WEB_PORT}`
const work = mkdtempSync(join(tmpdir(), 'donloft-a11y-'))
const baselineFile = 'tests/e2e/a11y-baseline.json'
const update = process.argv.includes('--update')
const axeSource = readFileSync(
  createRequire(import.meta.url).resolve('axe-core/axe.min.js'),
  'utf8',
)

const root = resolve('out')
const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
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
    DONLOFT_OPERATORS: 'a11y-desktop,a11y-phone',
    DONLOFT_CORS_ORIGINS: WEB,
    DONLOFT_DATA_DIR: join(work, 'pg'),
    DONLOFT_STORAGE_DIR: join(work, 'objects'),
    DATABASE_URL: process.env.E2E_DATABASE_URL ?? '',
    DONLOFT_DEV_TEAMS: JSON.stringify(
      ['desktop', 'phone'].map((x) => ({
        id: x,
        name: 'Long organization name ' + x,
        members: { ['a11y-' + x]: 'owner', ['colleague-' + x]: 'member' },
      })),
    ),
    DONLOFT_APP_DEVELOPERS: '*',
  },
  stdio: ['ignore', 'ignore', 'inherit'],
})

/** Nothing on a connected site may describe the browser preview, in text or in a control's name. */
async function sayTheTruth(page) {
  const lines = await page.evaluate(() => [
    document.title,
    document.querySelector('meta[name=description]')?.content ?? '',
    ...document.body.innerText.split('\n'),
    ...[...document.querySelectorAll('[aria-label],[title],[placeholder]')].flatMap((el) =>
      ['aria-label', 'title', 'placeholder'].map((a) => el.getAttribute(a) ?? ''),
    ),
  ])
  for (const line of new Set(lines))
    if (demoWords.test(line)) {
      failed = true
      console.error(`NEW  ${page.url()}: speaks of the browser preview: "${line.slice(0, 120)}"`)
    }
}

/** axe can't be injected as a file under the page's policy, so it runs through evaluate. */
async function scan(page) {
  await sayTheTruth(page)
  await page.evaluate(axeSource)
  const result = await page.evaluate(() =>
    window.axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
    }),
  )
  const counts = {}
  for (const v of result.violations) {
    counts[v.id] = v.nodes.length
    if (process.env.A11Y_DETAIL)
      for (const n of v.nodes.slice(0, 4))
        console.log(v.id, n.html.slice(0, 120), n.any[0]?.message)
  }
  return counts
}

let browser
let failed = false
try {
  for (let i = 0; ; i++) {
    try {
      if ((await fetch(API + '/health')).ok) break
    } catch {}
    if (i > 60) throw new Error('The API did not start')
    await new Promise((r) => setTimeout(r, 500))
  }
  browser = await browserType.launch()
  const found = {}
  for (const [width, height, label] of [
    [1280, 800, 'desktop'],
    [390, 844, 'phone'],
  ]) {
    const context = await browser.newContext({ viewport: { width, height } })
    const page = await context.newPage()
    const screens = [
      ['welcome', async () => page.goto(WEB + '/')],
      ...[
        ['tour', 'Ready to try it?'],
        ['collection', 'Coast Studio'],
        ['plans', 'Start free with DonLoft'],
        ['help-center', 'How can we help?'],
        ['integrations', 'Choose what each app can use'],
        ['solutions/teams', 'Give work its own space'],
      ].map(([route, text]) => [
        route,
        async () => {
          await page.goto(WEB + '/#' + route)
          await page.waitForSelector(`text=${text}`)
          await page.evaluate(() =>
            document.querySelectorAll('details').forEach((d) => (d.open = true)),
          )
        },
      ]),
      ['sign-in', async () => page.goto(WEB + '/#signin')],
      [
        'workspace',
        async () => {
          await page.goto(WEB + '/#signin')
          await page.fill('input', 'a11y-' + label)
          await page.click('button:has-text("Continue")')
          // The sign-in page says "Welcome back" too: the name shows that signing in finished.
          await page.waitForSelector(`text=/Welcome( back)?, a11y-${label}/`)
        },
      ],
      [
        'webhooks',
        async () => {
          await page.goto(WEB + '/#webhooks')
          await page.click('button:has-text("Add webhook")')
          await page.fill(
            'dialog[open] input[type=url]',
            'https://example.com/' + 'long'.repeat(20),
          )
          await page.click('dialog[open] button.primary')
          await page.click('button:has-text("Pause")')
          await page.click('button:has-text("Show messages")')
          await page.waitForSelector('text=No messages in the last 30 days')
          await page.waitForSelector('text=Changes are kept')
        },
      ],
      ...[
        ['operations', 'Everything is working'],
        ['limits', 'For every workspace without a plan'],
        ['weeks', 'What people do each week'],
        ['placement', 'One storage is set up'],
        ['costs', 'What was sent out'],
        ['profit', 'What each workspace costs'],
        ['reports', 'Nothing is blocked'],
        ['support', 'Find what a customer asks about'],
        ['records', 'Who did what, newest first'],
        ['billing', 'Stored on average'],
      ].map(([route, text]) => [
        route,
        async () => {
          await page.goto(WEB + '/#' + route)
          await page.waitForSelector(`text=${text}`)
        },
      ]),
      [
        'team',
        async () => {
          await page.goto(WEB + '/#team')
          await page.click('button:has-text("Open workspace")')
          await page.waitForSelector('h2:has-text("Members (1)")')
          // A colleague opens DonLoft and waits to be let in.
          await fetch(API + '/v1/team', { headers: { 'X-Dev-Person': 'colleague-' + label } })
          await page.reload()
          await page.waitForSelector('text=Waiting for you (1)')
        },
      ],
      [
        'connected app',
        async () => {
          await page.goto(WEB + '/#developers')
          await page.click('button:has-text("Connect an app")')
          await page.fill('dialog[open] input >> nth=0', 'Tool Tracker')
          await page.fill('dialog[open] input >> nth=1', randomUUID())
          await page.click('dialog[open] button.primary')
          await page.waitForSelector('text=Waiting for the app')
          await page.click('summary:has-text("Practice a handoff")')
        },
      ],
      ['server page', async () => page.goto(WEB + '/server/')],
      ['guide', async () => page.goto(WEB + '/guides/developers/')],
      ['terms', async () => page.goto(WEB + '/legal/terms/')],
      ['privacy', async () => page.goto(WEB + '/legal/privacy/')],
    ]
    for (const [name, open] of screens) {
      await open()
      await page.waitForLoadState('networkidle')
      found[`${label} ${name}`] = await scan(page)
    }
    // An empty workspace hides most of what people use: the same with files, dialogs open, and dark.
    await page.goto(WEB + '/#private')
    await page
      .locator('input[type=file]:not([webkitdirectory])')
      .first()
      .setInputFiles(
        ['A supplier agreement with a rather long name.txt', 'b.csv'].map((name) => ({
          name,
          mimeType: name.endsWith('csv') ? 'text/csv' : 'text/plain',
          buffer: Buffer.from('a,b\n1,2'),
        })),
      )
    await page.waitForSelector('.tile-main[title="b.csv"]')
    await page.waitForSelector('.toast', { state: 'detached' })
    const settle = () => page.waitForTimeout(250)
    // Colours do not depend on the width, so dark is read once.
    for (const theme of label === 'desktop' ? ['light', 'dark'] : ['light']) {
      if (theme === 'dark') {
        await page.evaluate(() => localStorage.setItem('dl33-dark', 'yes'))
        await page.reload()
        await page.waitForSelector('html[data-mode="dark"] .tile-main')
      }
      const look = async (what) => {
        await settle()
        found[`${label} ${theme} ${what}`] = await scan(page)
      }
      for (const route of [
        'private',
        'home',
        'shared',
        'trash',
        'collections',
        'requests',
        'media',
        'storage',
        'activity',
      ]) {
        await page.evaluate((h) => (location.hash = h), route)
        await look(route + ' with files')
      }
      await page.evaluate(() => (location.hash = 'private'))
      await settle()
      await page.click('button[aria-label="Actions for b.csv"]')
      await look('file menu')
      await page.keyboard.press('Escape')
      for (const item of [
        'Send',
        'Manage access',
        'Inspect file',
        'Details & tags',
        'Move',
        'Versions',
        'Move to Trash',
      ]) {
        await page.click('button[aria-label="Actions for b.csv"]')
        await page.click('.popup >> text="More"')
        await page.click(`.popup >> text="${item}"`)
        await page.waitForSelector('dialog[open]')
        await look(item)
        const wide = await page.evaluate(() => {
          const d = document.querySelector('dialog[open]')
          return d.scrollWidth - d.clientWidth
        })
        if (wide > 0) {
          failed = true
          console.error(`NEW  ${label} ${item}: the dialog scrolls sideways by ${wide}px`)
        }
        while (await page.locator('dialog[open]').count()) {
          await page.keyboard.press('Escape')
          await settle()
        }
      }
      const closing = async (what, ready) => {
        await page.evaluate(() => (location.hash = 'settings'))
        await page.click('dialog[open] >> text=Close your DonLoft account')
        await page.waitForSelector('dialog[open] >> ' + ready)
        await look(what)
      }
      const apps = async (state) => {
        const ask = (path, init) =>
          fetch(API + '/v1' + path, {
            ...init,
            headers: { 'x-dev-person': 'a11y-' + label, 'content-type': 'application/json' },
          })
        for (const app of (await (await ask('/apps')).json()).items)
          await ask('/apps/' + app.id, { method: 'PATCH', body: JSON.stringify({ state }) })
      }
      await closing('close account, app still on', 'text=Open Developers')
      await page.keyboard.press('Escape')
      await apps('off')
      await closing('close account', 'input[type=checkbox]')
      await page.check('dialog[open] input[type=checkbox]')
      await page.click('dialog[open] button.danger')
      await page.click('text=Keep my account', { trial: true })
      await look('account closing')
      await page.click('text=Keep my account')
      await page.waitForSelector('text=Your account stays open')
      await apps('on')
      await page.evaluate(() => (location.hash = 'private'))
    }
    // Nothing may push the page sideways on the narrowest phones (WCAG 1.4.10, reflow at 320px).
    if (label === 'phone') {
      await page.setViewportSize({ width: 320, height: 640 })
      for (const path of [
        '/',
        '/#signin',
        '/#webhooks',
        '/#team',
        '/#operations',
        '/#limits',
        '/#costs',
        '/#profit',
        '/#billing',
        '/#developers',
        '/server/',
        '/legal/terms/',
        '/legal/privacy/',
      ]) {
        await page.goto(WEB + path)
        await page.waitForLoadState('networkidle')
        const wide = await page.evaluate(() => document.documentElement.scrollWidth)
        if (wide > 320) {
          failed = true
          console.error(`NEW  320px ${path}: the page is ${wide}px wide`)
        }
      }
    }
    // Closing a dialog with Escape returns the keyboard to the control that opened it.
    else {
      await page.goto(WEB + '/#private')
      await page
        .locator('input[type=file]:not([webkitdirectory])')
        .first()
        .setInputFiles({ name: 'focus.txt', mimeType: 'text/plain', buffer: Buffer.from('hi') })
      await page.waitForSelector('text=Uploaded focus.txt')
      const opener = async (what, name) => {
        await page.waitForSelector('dialog[open]')
        await page.keyboard.press('Escape')
        await page.waitForSelector('dialog[open]', { state: 'detached' })
        await page.waitForTimeout(100)
        const now = await page.evaluate(() => {
          const el = document.activeElement
          return el?.getAttribute('aria-label') ?? el?.getAttribute('title')
        })
        if (now === name) return
        failed = true
        console.error(`NEW  focus after closing ${what}: on ${now ?? 'nothing'}, not "${name}"`)
      }
      await page.focus('.tile-main[title="focus.txt"]')
      await page.keyboard.press('Enter')
      await opener('a preview', 'focus.txt')
      await page.focus('button[aria-label="Actions for focus.txt"]')
      await page.keyboard.press('Enter')
      await page.click('.popup >> text="Rename"')
      await opener('Rename from a menu', 'Actions for focus.txt')
    }
    await context.close()
  }

  const baseline = existsSync(baselineFile) ? JSON.parse(readFileSync(baselineFile, 'utf8')) : {}
  let lower = false
  for (const [screen, rules] of Object.entries(found)) {
    const known = baseline[screen] ?? {}
    for (const [rule, n] of Object.entries(rules)) {
      if (n > (known[rule] ?? 0)) {
        failed = true
        console.error(`NEW  ${screen}: ${rule} on ${n} element(s), baseline ${known[rule] ?? 0}`)
      } else if (n < known[rule]) lower = true
    }
    for (const rule of Object.keys(known)) if (!(rule in rules)) lower = true
  }
  for (const [screen, rules] of Object.entries(found))
    console.log(`${screen}: ${Object.keys(rules).length ? JSON.stringify(rules) : 'no problems'}`)
  if (update && !failed) {
    writeFileSync(baselineFile, JSON.stringify(found, null, 2) + '\n')
    console.log('Baseline rewritten.')
  } else if (lower)
    console.log('Fewer problems than the baseline: run with --update to lock that in.')
  if (failed) console.error('Accessibility got worse. Fix the new problems above.')
  else console.log('Accessibility ratchet passed.')
} finally {
  await browser?.close()
  api.kill()
  web.close()
}
if (failed) process.exit(1)
