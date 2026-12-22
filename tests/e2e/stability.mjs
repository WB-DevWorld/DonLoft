// The web app when things change or fail underneath it, against the built API in a real browser:
// a link whose file gets a new version while it is open.
// Run with `node --import tsx tests/e2e/stability.mjs`. Prerequisites: as workspace-files.mjs.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createReadStream, existsSync, mkdtempSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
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

  console.log('Stability journey passed: link moved on while open.')
} finally {
  await browser?.close()
  server.kill()
  web.close()
}
