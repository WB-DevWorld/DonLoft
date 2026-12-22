import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, describe, test } from 'node:test'
import { pruneRateLimits, RateLimiter } from '../src/ratelimit.ts'
import { setup } from './helpers.ts'

describe('rate limiter', () => {
  const ready = setup()
  after(async () => (await ready).close())
  /** Pretend every current window has ended. */
  const endWindows = async () => (await ready).db.query(`UPDATE rate_limit SET reset_at = now() - interval '1 second'`)

  test('allows the limit per window, then asks to wait until the window ends', async () => {
    const { db } = await ready
    const l = new RateLimiter(db, 'one', 2, 60_000)
    assert.equal(await l.take('a'), 0)
    assert.equal(await l.take('a'), 0)
    const wait = await l.take('a')
    assert.ok(wait > 55 && wait <= 60, String(wait))
    assert.equal(await l.take('b'), 0, 'keys are separate')
    assert.equal(await new RateLimiter(db, 'two', 2, 60_000).take('a'), 0, 'limiters are separate')
    assert.equal(await new RateLimiter(db, 'off', 0, 1000).take('x'), 0, '0 turns it off')
  })

  test('copies of the API share one count', async () => {
    const { db, another } = await ready
    const other = another()
    const copies = [new RateLimiter(db, 'shared', 10, 60_000), new RateLimiter(other, 'shared', 10, 60_000)]
    const waits = await Promise.all(Array.from({ length: 30 }, (_, i) => copies[i % 2]!.take('a')))
    assert.equal(waits.filter((w) => w === 0).length, 10)
    await endWindows()
    assert.equal(await new RateLimiter(db, 'shared', 10, 60_000).take('a'), 0, 'a new window starts')
    await other.close()
  })

  test('a caller already refused is refused without asking the database', async () => {
    const { db } = await ready
    let asked = 0
    const l = new RateLimiter({ query: (...a) => (asked++, db.query(...a)) }, 'flood', 1, 60_000)
    for (let i = 0; i < 20; i++) await l.take('a')
    assert.equal(asked, 2)
  })

  test('ended windows are dropped', async () => {
    const { db } = await ready
    await endWindows()
    await new RateLimiter(db, 'live', 5, 60_000).take('a')
    await pruneRateLimits(db)
    const left = await db.query<{ key: string }>('SELECT key FROM rate_limit')
    assert.deepEqual(left.rows.map((r) => r.key), ['live:a'])
  })
})

describe('limits on the API', () => {
  const ready = setup({ rateLimitPerPerson: 5, rateLimitPerIp: 8, signInLimitPerIp: 2, maxOpenUploads: 2 })
  after(async () => (await ready).close())

  test('one person is limited, with Retry-After, and health checks are not counted', async () => {
    const t = await ready
    const me = t.as('busy')
    for (let i = 0; i < 5; i++) assert.equal((await me.get('/v1/scopes')).statusCode, 200)
    const r = await me.get('/v1/scopes')
    assert.equal(r.statusCode, 429)
    assert.equal(r.json().code, 'rate_limited')
    assert.ok(Number(r.headers['retry-after']) > 0)
    for (let i = 0; i < 5; i++) assert.equal((await t.app.inject({ url: '/health' })).statusCode, 200)
    // The address limit (8) is reached by now too: 6 counted requests above, 2 more fit.
    assert.equal((await t.as('other').get('/v1/scopes')).statusCode, 200)
    assert.equal((await t.as('other').get('/v1/scopes')).statusCode, 200)
    assert.equal((await t.as('other').get('/v1/scopes')).statusCode, 429, 'same address')
    const elsewhere = await t.app.inject({ url: '/v1/scopes', headers: { 'x-dev-person': 'other' }, remoteAddress: '10.0.0.9' })
    assert.equal(elsewhere.statusCode, 200, 'another address has its own allowance')
  })

  test('a scope can only have a few uploads open at once', async () => {
    const t = await ready
    const ip = '10.0.0.20'
    const call = (method: 'GET' | 'POST', url: string, payload?: object) =>
      t.app.inject({ method, url, payload, remoteAddress: ip, headers: { 'x-dev-person': 'uploader', 'idempotency-key': randomUUID() } })
    const scope = ((await call('GET', '/v1/scopes')).json() as { id: string }[])[0]!.id
    for (const n of [1, 2]) assert.equal((await call('POST', `/v1/scopes/${scope}/uploads`, { name: `f${n}.txt`, parentId: null, bytes: 3 })).statusCode, 201)
    const third = await call('POST', `/v1/scopes/${scope}/uploads`, { name: 'f3.txt', parentId: null, bytes: 3 })
    assert.equal(third.statusCode, 429)
    assert.equal(third.json().code, 'too_many_uploads')
  })
})
