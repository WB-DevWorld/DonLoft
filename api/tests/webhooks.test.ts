import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { createServer, type IncomingHttpHeaders } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, beforeEach, describe, test } from 'node:test'
import { Webhook } from 'standardwebhooks'
import { EVENT_GROUPS, eventWords } from '../../lib/webhooks.ts'
import { loadConfig } from '../src/config.ts'
import { checkWebhookUrl, isPublicAddress, MAX_ATTEMPTS, newSecret, post, pruneEvents, relayWebhooks, sign } from '../src/webhooks.ts'
import { EVENT_TYPES } from '../src/events.ts'
import { setup } from './helpers.ts'

interface Got {
  path: string
  headers: IncomingHttpHeaders
  body: string
  json: { type: string; timestamp: string; data: Record<string, any> }
}

/** A receiver on this machine. `answer` decides each status; undefined never answers. */
async function receiver() {
  const got: Got[] = []
  const state = { answer: (_: Got): number | undefined => 200, headers: {} as Record<string, string> }
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString()
      const g = { path: req.url!, headers: req.headers, body, json: JSON.parse(body) }
      got.push(g)
      const status = state.answer(g)
      if (status) res.writeHead(status, state.headers).end('ignored')
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  return {
    got,
    state,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    types: () => got.map((g) => g.json.type),
    close: () => {
      server.closeAllConnections()
      return new Promise((r) => server.close(r))
    },
  }
}

describe('webhook rules', () => {
  test('the web page offers every event once and has words for it', () => {
    assert.deepEqual(EVENT_GROUPS.flatMap((g) => g.types).sort(), [...EVENT_TYPES].sort())
    for (const t of EVENT_TYPES) assert.notEqual(eventWords(t), t)
  })

  test('the official Standard Webhooks library accepts our signatures and refuses a changed body', () => {
    const secret = newSecret()
    const at = Math.floor(Date.now() / 1000)
    const body = '{"type":"webhook.test"}'
    const headers = { 'webhook-id': 'evt-1', 'webhook-timestamp': String(at), 'webhook-signature': sign(secret, 'evt-1', at, body) }
    assert.deepEqual(new Webhook(secret).verify(body, headers), { type: 'webhook.test' })
    assert.throws(() => new Webhook(secret).verify('{"type":"entry.purged"}', headers))
    assert.throws(() => new Webhook(newSecret()).verify(body, headers))
  })

  test('only public addresses are allowed', () => {
    for (const a of ['93.184.216.34', '1.1.1.1', '172.32.0.1', '2606:4700:4700::1111']) assert.equal(isPublicAddress(a), true, a)
    for (const a of [
      '127.0.0.1', '10.0.0.5', '172.17.0.2', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255',
      '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::7f00:1', '2002:7f00:1::', '2001:db8::1', 'nonsense',
    ])
      assert.equal(isPublicAddress(a), false, a)
  })

  test('refuses addresses that are not a public HTTPS site', () => {
    assert.equal(checkWebhookUrl('https://Example.com/hook?k=1#x'), 'https://example.com/hook?k=1')
    for (const u of [
      'http://example.com/', 'ftp://example.com/', 'https://example.com:8443/', 'https://user:pw@example.com/', 'https://localhost/',
      'https://donloft-api/', 'https://db.internal/', 'https://127.0.0.1/', 'https://2130706433/', 'https://0x7f.1/', 'https://[::1]/',
      'https://[::ffff:10.0.0.1]/', 'https://10.0.0.1/', 'not a url',
    ])
      assert.throws(() => checkWebhookUrl(u), { code: 'invalid_url' }, u)
  })

  test('checks again when sending: a private address or a name that resolves to one is never called', async () => {
    const r = await receiver()
    const port = new URL(r.url).port
    for (const u of [`https://127.0.0.1:${port}/`, `https://localhost:${port}/`, `https://[::1]:${port}/`, r.url])
      assert.equal((await post(u, {}, '{}')).error, 'blocked_address', u)
    assert.equal(r.got.length, 0)
    await r.close()
  })

  test('gives up on a receiver that never answers and does not follow redirects', async () => {
    const r = await receiver()
    r.state.answer = () => undefined
    assert.deepEqual(await post(r.url, {}, '{}', { allowLocal: true, timeoutMs: 100 }), { ok: false, status: null, error: 'timeout', retryAfter: 0 })
    r.state.answer = () => 302
    r.state.headers = { location: `${r.url}/elsewhere` }
    assert.equal((await post(r.url, {}, '{}', { allowLocal: true })).error, 'redirect')
    assert.deepEqual(r.got.map((g) => g.path), ['/', '/'])
    await r.close()
    assert.equal((await post(r.url, {}, '{}', { allowLocal: true })).error, 'connection_failed')
  })

  test('local receivers are for tests only', () => {
    const env = { DONLOFT_AUTH_MODE: 'oidc', DONLOFT_WEBHOOKS_ALLOW_LOCAL: '1' }
    assert.equal(loadConfig(env).webhooksAllowLocal, true)
    assert.equal(loadConfig({ ...env, NODE_ENV: 'production' }).webhooksAllowLocal, false)
  })
})

describe('webhooks end to end', () => {
  let t: Awaited<ReturnType<typeof setup>>
  let r: Awaited<ReturnType<typeof receiver>>
  let scope: string
  let base: string
  let n = 0
  const call = (method: 'POST' | 'PATCH' | 'DELETE' | 'PUT', url: string, payload?: object, headers: Record<string, string> = {}, who = person) =>
    t.app.inject({ method, url, payload, headers: { 'x-dev-person': who, 'idempotency-key': randomUUID(), ...headers } })
  let person = ''
  const relay = () => relayWebhooks(t.db, { allowLocal: true })
  const makeDue = () => t.db.query(`UPDATE webhook_delivery SET next_attempt_at = now() WHERE state = 'pending'`)
  const add = async (body: object = {}) => {
    const x = await call('POST', `${base}/webhooks`, { url: r.url, ...body })
    assert.equal(x.statusCode, 201, x.body)
    return x.json() as { id: string; secret: string; state: string }
  }
  const hook = async (id: string) =>
    (await t.as(person).get(`${base}/webhooks`)).json().items.find((w: { id: string }) => w.id === id) as Record<string, any>
  const deliveries = async (id: string, q = '') => (await t.as(person).get(`${base}/webhooks/${id}/deliveries${q}`)).json().items as Record<string, any>[]
  const folder = async (name: string, parentId: string | null = null) => {
    const x = await call('POST', `${base}/folders`, { name, parentId })
    assert.equal(x.statusCode, 201, x.body)
    return x.json() as { id: string; revision: number }
  }
  const upload = async (name: string, text: string) => {
    const up = (await call('POST', `${base}/uploads`, { name, parentId: null, bytes: text.length })).json()
    const sha256 = createHash('sha256').update(text).digest('hex')
    await t.app.inject({
      method: 'PUT',
      url: `${base}/uploads/${up.id}/parts/1`,
      payload: Buffer.from(text),
      headers: { 'x-dev-person': person, 'x-part-sha256': sha256, 'content-type': 'application/octet-stream' },
    })
    const done = await call('POST', `${base}/uploads/${up.id}/complete`, { parts: [{ index: 1, bytes: text.length, sha256 }] })
    assert.equal(done.json().stage, 'ready', done.body)
    return done.json() as { fileId: string; versionId: string }
  }

  before(async () => {
    t = await setup({ webhooksAllowLocal: true })
  })
  after(() => t.close())
  beforeEach(async () => {
    // Each test gets its own person, scope and receiver, and starts with nothing waiting.
    await t.db.query('DELETE FROM webhook_endpoint')
    await r?.close()
    r = await receiver()
    person = `owner${++n}`
    scope = await t.as(person).scope()
    base = `/v1/scopes/${scope}`
  })
  after(() => r.close())

  test('a change reaches the receiver once, signed, with IDs and no names', async () => {
    const w = await add()
    const f = await folder('Secret plans')
    assert.deepEqual(await relay(), { delivered: 1, failed: 0 })
    const [g] = r.got
    assert.equal(g!.json.type, 'entry.created')
    assert.deepEqual(g!.json.data, { scopeId: scope, resourceId: f.id, revision: 1 })
    assert.ok(!g!.body.includes('Secret plans'))
    const h = g!.headers
    assert.equal(h['webhook-signature'], sign(w.secret, h['webhook-id'] as string, Number(h['webhook-timestamp']), g!.body))
    assert.ok(Math.abs(Date.now() / 1000 - Number(h['webhook-timestamp'])) < 10)
    await relay()
    assert.equal(r.got.length, 1, 'not sent again')
    const [d] = await deliveries(w.id)
    assert.equal(d!.state, 'delivered')
    assert.equal(d!.eventId, h['webhook-id'])
    assert.ok((await hook(w.id)).lastSuccessAt)
  })

  test('events from before the webhook, and other people\'s, are not sent', async () => {
    await folder('Earlier')
    await add()
    await t.as('stranger').post(`/v1/scopes/${await t.as('stranger').scope()}/folders`, { name: 'Theirs', parentId: null })
    await relay()
    assert.equal(r.got.length, 0)
    const left = await t.db.query('SELECT 1 FROM outbox WHERE delivered_at IS NULL')
    assert.equal(left.rowCount, 0, 'the queue is drained even with nobody listening')
  })

  test('a webhook gets only the event types it asked for', async () => {
    await add({ events: ['entry.trashed'] })
    const f = await folder('Box')
    await call('POST', `${base}/items/${f.id}/trash`, undefined, { 'if-match': '"1"' })
    await relay()
    assert.deepEqual(r.types(), ['entry.trashed'])
    assert.equal((await call('POST', `${base}/webhooks`, { url: r.url, events: ['entry.exploded'] })).statusCode, 400)
  })

  test('trashing, restoring and purging a folder names everything inside', async () => {
    const a = await folder('A')
    const b = await folder('B', a.id)
    await add()
    await call('POST', `${base}/items/${a.id}/trash`, undefined, { 'if-match': '"1"' })
    await call('POST', `${base}/items/${a.id}/restore`, {}, { 'if-match': '"2"' })
    await call('POST', `${base}/items/${a.id}/trash`, undefined, { 'if-match': '"3"' })
    await call('DELETE', `${base}/items/${a.id}`, undefined, { 'if-match': '"4"' })
    while ((await relay()).delivered);
    // Delivery order is not promised, revision order is.
    const seen = r.got.map((g) => g.json).sort((x, y) => x.data.revision - y.data.revision)
    assert.deepEqual(seen.map((g) => g.type), ['entry.trashed', 'entry.restored', 'entry.trashed', 'entry.purged'])
    for (const g of seen) {
      assert.deepEqual([...g.data.itemIds].sort(), [a.id, b.id].sort(), g.type)
      assert.equal(g.data.itemCount, 2)
      assert.equal(g.data.complete, true)
    }
  })

  test('uploads, sharing, review links and public pages are all reported', async () => {
    await add()
    const file = await upload('a.txt', 'hello')
    await t.as('reader').scope()
    const reader = (await t.db.query<{ id: string }>(`SELECT id FROM principal WHERE person_ref = 'dev:reader'`)).rows[0]!.id
    const grant = await call('POST', `${base}/items/${file.fileId}/grants`, { versionId: file.versionId, principalId: reader, role: 'downloader' }, { 'if-match': '"1"' })
    assert.equal(grant.statusCode, 201, grant.body)
    const gone = await call('DELETE', `${base}/items/${file.fileId}/access/${grant.json().id}`)
    assert.equal(gone.statusCode, 202, gone.body)
    await call('PUT', `${base}/items/${file.fileId}/publication`, { versionId: file.versionId })
    await call('PUT', `${base}/items/${file.fileId}/review-link`, { mode: 'approved', days: 1 })
    await call('DELETE', `${base}/items/${file.fileId}/publication`)
    // Nothing is published any more, so this ends nothing and says nothing.
    await call('DELETE', `${base}/items/${file.fileId}/publication`)
    while ((await relay()).delivered);
    assert.deepEqual(r.types().sort(), [
      'grant.created', 'grant.revoked', 'page.published', 'page.withdrawn', 'review.created', 'review.ended', 'version.created',
    ])
    const by = (type: string) => r.got.find((g) => g.json.type === type)!.json.data
    assert.deepEqual(by('version.created'), { scopeId: scope, resourceId: file.fileId, revision: 1, versionId: file.versionId, newFile: true, safety: 'unscanned' })
    assert.equal(by('grant.revoked').accessId, grant.json().id)
    assert.ok(r.got.every((g) => g.json.data.resourceId === file.fileId))
  })

  test('a failed delivery is retried with the same ID until it succeeds', async () => {
    const w = await add()
    r.state.answer = () => 500
    await folder('Retry me')
    assert.deepEqual(await relay(), { delivered: 0, failed: 1 })
    assert.deepEqual(await relay(), { delivered: 0, failed: 0 }, 'waits before trying again')
    const [d] = await deliveries(w.id)
    assert.equal(d!.state, 'pending')
    assert.equal(d!.lastStatus, 500)
    assert.equal(d!.lastError, 'http_error')
    const wait = Date.parse(d!.nextAttemptAt) - Date.parse(d!.lastAttemptAt)
    assert.ok(wait >= 5000 && wait < 10_000, String(wait))
    assert.equal((await hook(w.id)).failures, 1)
    r.state.answer = () => 204
    await makeDue()
    assert.deepEqual(await relay(), { delivered: 1, failed: 0 })
    assert.equal(r.got[0]!.headers['webhook-id'], r.got[1]!.headers['webhook-id'])
    assert.equal(r.got[0]!.body, r.got[1]!.body)
    assert.equal((await hook(w.id)).failures, 0)
  })

  test('Retry-After is respected', async () => {
    const w = await add()
    r.state.answer = () => 503
    r.state.headers = { 'retry-after': '3600' }
    await folder('Busy')
    await relay()
    const [d] = await deliveries(w.id)
    assert.ok(Date.parse(d!.nextAttemptAt) - Date.parse(d!.lastAttemptAt) >= 3_600_000)
  })

  test('after the last retry the webhook is switched off; switching on sends what waited', async () => {
    const w = await add()
    r.state.answer = () => 500
    await folder('One')
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      await makeDue()
      await relay()
    }
    assert.equal(r.got.length, MAX_ATTEMPTS)
    assert.equal((await deliveries(w.id, '?state=failed')).length, 1)
    const off = await hook(w.id)
    assert.equal(off.state, 'disabled')
    assert.equal(off.disabledReason, 'failing')

    await folder('Two')
    await relay()
    assert.equal(r.got.length, MAX_ATTEMPTS, 'nothing is sent while off')
    assert.equal((await call('POST', `${base}/webhooks/${w.id}/test`)).statusCode, 409)

    r.state.answer = () => 200
    const on = await call('PATCH', `${base}/webhooks/${w.id}`, { state: 'active' })
    assert.equal(on.json().state, 'active')
    assert.equal(on.json().disabledReason, undefined)
    assert.deepEqual(await relay(), { delivered: 1, failed: 0 })
    // The one given up on can be sent again by hand, once.
    const [failed] = await deliveries(w.id, '?state=failed')
    const again = () => call('POST', `${base}/webhooks/${w.id}/deliveries/${failed!.eventId}/retry`)
    assert.equal((await again()).statusCode, 202)
    await relay()
    assert.equal(r.got.at(-1)!.headers['webhook-id'], failed!.eventId)
    assert.equal((await again()).statusCode, 409)
  })

  test('one bad message does not switch off a webhook that is otherwise working', async () => {
    const w = await add()
    const bad = await folder('Bad')
    r.state.answer = (g) => (g.json.data.resourceId === bad.id ? 500 : 200)
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      if (i === 3) await folder('Good')
      await makeDue()
      await relay()
    }
    assert.equal((await deliveries(w.id, '?state=failed')).length, 1)
    assert.equal((await hook(w.id)).state, 'active')
  })

  test('410 Gone switches the webhook off at once', async () => {
    const w = await add()
    r.state.answer = () => 410
    await folder('Gone')
    await relay()
    const off = await hook(w.id)
    assert.equal(off.state, 'disabled')
    assert.equal(off.disabledReason, 'gone')
  })

  test('a paused webhook keeps its events, and a removed one stops', async () => {
    const w = await add()
    await call('PATCH', `${base}/webhooks/${w.id}`, { state: 'paused' })
    await folder('While paused')
    await relay()
    assert.equal(r.got.length, 0)
    await call('PATCH', `${base}/webhooks/${w.id}`, { state: 'active' })
    await relay()
    assert.equal(r.got.length, 1)
    await folder('Never sent')
    assert.equal((await call('DELETE', `${base}/webhooks/${w.id}`)).statusCode, 204)
    await relay()
    assert.equal(r.got.length, 1)
  })

  test('a broken receiver does not hold up another', async (c) => {
    const other = await receiver()
    // Also when the test fails: an open server would keep the run from ending.
    c.after(() => other.close())
    await add()
    await add({ url: other.url })
    r.state.answer = () => 500
    for (let i = 0; i < 12; i++) await folder(`F${i}`)
    await relay()
    assert.equal(other.got.length, 12)
    assert.equal(new Set(other.got.map((g) => g.headers['webhook-id'])).size, 12)
  })

  test('runs at the same time never send a delivery twice', async () => {
    await add()
    for (let i = 0; i < 12; i++) await folder(`F${i}`)
    await Promise.all([relay(), relay(), relay()])
    assert.equal(r.got.length, 12)
    assert.equal(new Set(r.got.map((g) => g.headers['webhook-id'])).size, 12)
  })

  test('a delivery whose worker died is taken again after its lease', async () => {
    const w = await add()
    await folder('Interrupted')
    await relay()
    await t.db.query(`UPDATE webhook_delivery SET state = 'pending', next_attempt_at = now() + interval '1 minute' WHERE endpoint_id = $1`, [w.id])
    await relay()
    assert.equal(r.got.length, 1, 'still leased')
    await makeDue()
    await relay()
    assert.equal(r.got.length, 2)
  })

  test('changing the secret signs with both until the overlap ends', async () => {
    const w = await add()
    const x = await call('POST', `${base}/webhooks/${w.id}/secret`, {})
    const fresh = x.json().secret as string
    assert.notEqual(fresh, w.secret)
    const signatures = async () => {
      await call('POST', `${base}/webhooks/${w.id}/test`)
      await relay()
      const g = r.got.at(-1)!
      assert.equal(g.json.type, 'webhook.test')
      const of = (s: string) => sign(s, g.headers['webhook-id'] as string, Number(g.headers['webhook-timestamp']), g.body)
      return { sent: g.headers['webhook-signature'], old: of(w.secret), new: of(fresh) }
    }
    let s = await signatures()
    assert.equal(s.sent, `${s.new} ${s.old}`)
    await t.db.query(`UPDATE webhook_endpoint SET previous_secret_until = now() - interval '1 second'`)
    s = await signatures()
    assert.equal(s.sent, s.new)
  })

  test('only the owner can see or change webhooks, and the secret is never listed', async () => {
    const w = await add()
    const list = await t.as(person).get(`${base}/webhooks`)
    assert.ok(!list.body.includes('whsec_'))
    // An editor of the scope is not enough.
    await t.as('editor').scope()
    await t.db.query(
      `INSERT INTO scope_binding (scope_id, principal_id, role) SELECT $1, id, 'editor' FROM principal WHERE person_ref = 'dev:editor'`,
      [scope],
    )
    for (const who of ['editor', 'stranger2']) {
      assert.equal((await t.as(who).get(`${base}/webhooks`)).statusCode, 404)
      assert.equal((await t.as(who).get(`${base}/webhooks/${w.id}/deliveries`)).statusCode, 404)
      for (const [m, p, b] of [
        ['POST', '', { url: r.url }], ['PATCH', `/${w.id}`, { state: 'paused' }], ['DELETE', `/${w.id}`, undefined],
        ['POST', `/${w.id}/secret`, {}], ['POST', `/${w.id}/test`, {}], ['POST', `/${w.id}/deliveries/${randomUUID()}/retry`, {}],
      ] as const)
        assert.equal((await call(m, `${base}/webhooks${p}`, b, {}, who)).statusCode, 404, `${who} ${m} ${p}`)
    }
    // Another scope's owner cannot reach it through their own scope.
    const theirs = `/v1/scopes/${await t.as('stranger2').scope()}/webhooks/${w.id}`
    assert.equal((await call('DELETE', theirs, undefined, {}, 'stranger2')).statusCode, 404)
  })

  test('creating twice with one key makes one webhook, and ten is the limit', async () => {
    const key = { 'idempotency-key': randomUUID() }
    const a = await call('POST', `${base}/webhooks`, { url: r.url }, key)
    const b = await call('POST', `${base}/webhooks`, { url: r.url }, key)
    assert.deepEqual(a.json(), b.json())
    for (let i = 0; i < 9; i++) await add()
    const over = await call('POST', `${base}/webhooks`, { url: r.url })
    assert.equal(over.statusCode, 409)
    assert.equal(over.json().code, 'too_many_webhooks')
  })

  test('old events are dropped with their delivery records', async () => {
    const w = await add()
    await folder('Old')
    await relay()
    await t.db.query(`UPDATE outbox SET delivered_at = now() - interval '31 days' WHERE scope_id = $1`, [scope])
    await folder('New')
    await relay()
    assert.equal(await pruneEvents(t.db), 1)
    assert.equal((await deliveries(w.id)).length, 1)
  })
})
