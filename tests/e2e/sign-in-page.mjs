/* global Event, navigator, window */
// The sign-in page when the server refuses or does not answer: the button always works, the page
// says what is wrong, and it recovers by itself. The site and the API share one address here, with
// a password in front as on staging, and the page comes from the copy the browser kept.
// Run with `node tests/e2e/sign-in-page.mjs`. It needs the built site (as workspace-files.mjs), and
// plays the API itself.
import assert from 'node:assert/strict'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, resolve } from 'node:path'
import { browserType } from './browser.mjs'

const SITE = 'http://127.0.0.1:8797'
const root = resolve('out')
const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
}
const password = 'Basic ' + Buffer.from('staging:secret').toString('base64')
let locked = false,
  down = false,
  cut = false,
  seen = []
const site = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, SITE).pathname)
  seen.push(path)
  if (locked && req.headers.authorization !== password)
    return res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="restricted"' }).end()
  if (path === '/auth/session') {
    if (cut) return req.socket.destroy()
    if (down) return res.writeHead(503).end()
    res.writeHead(200, { 'Content-Type': 'application/json' })
    return res.end('{"mode":"oidc","signedIn":false}')
  }
  // Another account: AccessLobby signs the browser out and sends it back to /server/.
  if (req.url === '/auth/login?intent=switch')
    return res.writeHead(302, { Location: '/server/' }).end()
  if (path === '/auth/login') return res.writeHead(302, { Location: '/accesslobby' }).end()
  if (path === '/accesslobby') return res.end('AccessLobby')
  let p = resolve(root, '.' + path)
  if (!p.startsWith(root)) return res.writeHead(403).end()
  if (existsSync(p) && statSync(p).isDirectory()) p = join(p, 'index.html')
  if (!existsSync(p)) return res.writeHead(404).end()
  res.writeHead(200, { 'Content-Type': types[extname(p)] ?? 'application/octet-stream' })
  createReadStream(p).pipe(res)
})
await new Promise((done) => site.listen(8797, '127.0.0.1', done))

let browser
try {
  browser = await browserType.launch()
  const context = await browser.newContext()
  const page = await context.newPage()
  page.setDefaultTimeout(15000)
  const button = page.locator('button:has-text("Continue with AccessLobby")')
  const alert = page.locator('.entry [role=alert]')

  // An earlier signed-in visit left a copy of the site in the browser.
  await page.goto(SITE + '/#signin')
  await page.evaluate(async () => {
    await navigator.serviceWorker.register('/sw.js')
    await navigator.serviceWorker.ready
    if (!navigator.serviceWorker.controller)
      await new Promise((done) =>
        navigator.serviceWorker.addEventListener('controllerchange', done, { once: true }),
      )
  })

  // Later the browser no longer has the site's password. The page still opens, from the copy.
  locked = true
  seen = []
  await page.reload()
  await alert.filter({ hasText: 'This site has its own password' }).waitFor()
  assert.ok(!seen.includes('/'), 'the page came from the copy the browser kept')
  assert.ok(await button.isEnabled(), 'the button works when the server refused')
  assert.equal(await page.locator('text=could not reach its server').count(), 0)

  // Pressing it opens the sign-in address, where a browser asks for that password.
  await context.setHTTPCredentials({ username: 'staging', password: 'secret' })
  await button.click()
  await page.waitForURL(SITE + '/accesslobby')

  // A server in trouble is named as that, and the page recovers when the person comes back to it.
  down = true
  await page.goto(SITE + '/#signin')
  await alert.filter({ hasText: 'not working properly right now' }).waitFor()
  await button.click()
  await alert.filter({ hasText: 'not working properly right now' }).waitFor()
  await button.and(page.locator(':enabled')).waitFor()
  assert.equal(new URL(page.url()).hash, '#signin', 'nobody is sent to a server in trouble')
  down = false
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await alert.waitFor({ state: 'detached' })

  // The same when the connection breaks off without an answer.
  cut = true
  await page.reload()
  await alert.filter({ hasText: 'did not answer' }).waitFor()
  assert.ok(await button.isEnabled(), 'the button works without an answer')
  cut = false
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await alert.waitFor({ state: 'detached' })
  await button.click()
  await page.waitForURL(SITE + '/accesslobby')

  // An account without access can be changed for another one, and only then is that offered.
  await page.goto(SITE + '/#signin')
  await button.waitFor()
  assert.equal(await page.locator('a:has-text("Use another account")').count(), 0)
  await page.goto(SITE + '/?signin=denied#signin')
  await alert.filter({ hasText: 'does not have access to DonLoft yet' }).waitFor()
  await page.click('a:has-text("Use another account")')
  await page.waitForURL(SITE + '/#signin')
  await button.waitFor()
  assert.equal(await page.locator('a:has-text("Use another account")').count(), 0)
  console.log(
    'Sign-in page: password in front, server in trouble, no answer, another account. All good.',
  )
} finally {
  await browser?.close()
  site.closeAllConnections()
  site.close()
}
