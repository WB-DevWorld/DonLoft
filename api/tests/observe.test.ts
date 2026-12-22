import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { connect } from 'node:net'
import { test } from 'node:test'
import { buildApp } from '../src/app.ts'
import { loadConfig } from '../src/config.ts'
import type { Db } from '../src/db.ts'
import { scrub } from '../src/observe.ts'
import { memoryStore } from '../src/storage.ts'
import { setup } from './helpers.ts'

type Line = Record<string, unknown> & { err?: Record<string, unknown> }

/** The app with its log captured, over a real test database unless one is given. */
async function observed(over: { db?: Db; metrics?: boolean } = {}) {
  const s = over.db ? null : await setup()
  const config = { ...loadConfig({ DONLOFT_AUTH_MODE: 'dev' }), metrics: over.metrics ?? true }
  let text = ''
  const app = buildApp({ db: over.db ?? s!.db, config, store: memoryStore() }, { logger: { write: (l) => void (text += l) } })
  await app.ready()
  return {
    app,
    db: over.db ?? s!.db,
    text: () => text,
    lines: () => text.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as Line),
    close: async () => {
      await app.close()
      await s?.close()
    },
  }
}

const brokenDb = (e: Error): Db => {
  const fail = () => Promise.reject(e)
  return { query: fail, tx: fail, exec: fail, close: async () => {} }
}

test('scrub cuts names, addresses, tokens and signed links, and keeps the rest', () => {
  assert.equal(scrub(`ENOENT: no such file, open '/data/objects/pay.pdf'`), 'ENOENT: no such file, open [value]')
  assert.equal(scrub(`cannot read "Jane's "final" pay.pdf"`), 'cannot read [value]')
  assert.equal(scrub('no account for jane@example.com here'), 'no account for [email] here')
  assert.equal(
    scrub('GET https://key:secret@files.example.com/b/pay.pdf?X-Amz-Signature=abc failed'),
    'GET https://files.example.com/[cut] failed',
  )
  assert.equal(scrub('postgres://donloft:pw@db/donloft'), 'postgres://db/[cut]')
  assert.equal(scrub(`session ${'aB3_'.repeat(11)} ended`), 'session [id] ended')
  assert.equal(scrub('connect ECONNREFUSED 10.0.0.4:5432'), 'connect ECONNREFUSED 10.0.0.4:5432')
  assert.equal(scrub('ERR_STREAM_PREMATURE_CLOSE'), 'ERR_STREAM_PREMATURE_CLOSE')
})

test('one line per request: route pattern, status, code and Request-ID, never the address', async () => {
  const o = await observed()
  const id = randomUUID()
  const token = 'Secret-Share-Token-1234567890'
  await o.app.inject({ url: `/v1/links/${token}?name=payroll.pdf`, headers: { 'request-id': id, cookie: 'x=cookievalue' } })
  await o.app.inject({ url: '/nowhere/payroll.pdf', headers: { 'x-dev-person': 'jane@example.com' } })
  await o.app.inject({ url: '/v1/people/lookup?name=payroll.pdf', headers: { 'x-dev-person': 'jane@example.com' } })
  await o.app.inject('/health')
  const [link, unknown, lookup, ...more] = o.lines()
  assert.equal(more.length, 0, 'a healthy /health is not logged')
  const { ms, time, level, pid, hostname, ...rest } = link!
  assert.equal(typeof ms, 'number')
  assert.deepEqual(rest, { reqId: id, method: 'GET', route: '/v1/links/:token', status: 404, code: 'link_unavailable', msg: 'request' })
  assert.equal(unknown!.route, 'unmatched')
  assert.equal(lookup!.route, '/v1/people/lookup')
  assert.doesNotMatch(o.text(), /Secret-Share|payroll|cookievalue|jane|127\.0\.0\.1/)
  await o.close()
})

test('an unexpected error is logged with its place and code but not with what it was given', async () => {
  const e = Object.assign(new Error('value "payroll.pdf" too long for jane@example.com'), {
    code: '22001',
    detail: 'Failing row contains (payroll.pdf)',
    column: 'display_name',
    cause: new Error(`open '/data/payroll.pdf'`),
  })
  const o = await observed({ db: brokenDb(e) })
  const r = await o.app.inject('/health')
  assert.equal(r.statusCode, 500)
  const [error, line] = o.lines()
  assert.equal(error!.level, 50)
  assert.equal(error!.msg, 'value [value] too long for [email]')
  assert.equal(error!.reqId, r.json().requestId)
  assert.equal(error!.err!.code, '22001')
  assert.equal(error!.err!.column, 'display_name')
  assert.match(String(error!.err!.stack), /observe\.test\.ts/)
  assert.equal((error!.err!.cause as Line).message, 'open [value]')
  assert.deepEqual([line!.status, line!.code, line!.level], [500, 'internal', 40])
  // Background work logs through the same place.
  o.app.log.error(e)
  o.app.log.warn({ err: e.message }, 'sign-in failed')
  assert.doesNotMatch(o.text(), /payroll|jane/)
  await o.close()
})

test('a missing column keeps its name in the log', async () => {
  const e = Object.assign(new Error('column "retired_at" does not exist'), { code: '42703' })
  const o = await observed({ db: brokenDb(e) })
  await o.app.inject('/health')
  assert.equal(o.lines()[0]!.msg, 'column "retired_at" does not exist')
  await o.close()
})

test('metrics count requests by pattern, show the queues, and carry nothing private', async () => {
  const o = await observed()
  for (const t of ['Secret-Share-Token-1', 'Secret-Share-Token-2']) await o.app.inject(`/v1/links/${t}`)
  await o.db.query(
    `INSERT INTO scheduled_job (name, failures, last_error, last_finished_at)
     VALUES ('expire-uploads', 3, 'payroll.pdf', now() - interval '10 minutes'), ('prune-events', 0, NULL, NULL)`,
  )
  const r = await o.app.inject('/metrics')
  assert.equal(r.statusCode, 200)
  assert.match(String(r.headers['content-type']), /^text\/plain/)
  assert.match(r.body, /^donloft_http_requests_total\{method="GET",route="\/v1\/links\/:token",status="404"\} 2$/m)
  assert.match(r.body, /^donloft_http_request_duration_seconds_count\{.*links\/:token.*\} 2$/m)
  assert.match(r.body, /^donloft_database_up 1$/m)
  assert.match(r.body, /^donloft_queue_waiting\{queue="photo_sizes"\} 0$/m)
  assert.match(r.body, /^donloft_queue_failed\{queue="webhook_deliveries"\} 0$/m)
  assert.match(r.body, /^donloft_job_failures\{job="expire-uploads"\} 3$/m)
  assert.match(r.body, /^donloft_job_since_finished_seconds\{job="expire-uploads"\} 60\d/m)
  assert.doesNotMatch(r.body, /since_finished_seconds\{job="prune-events"/, 'never ran, so no time')
  assert.doesNotMatch(r.body, /Secret-Share|payroll/)
  await o.close()
})

test('metrics still answer when the database does not', async () => {
  const o = await observed({ db: brokenDb(new Error('connect ECONNREFUSED')) })
  const r = await o.app.inject('/metrics')
  assert.equal(r.statusCode, 200)
  assert.match(r.body, /^donloft_database_up 0$/m)
  assert.doesNotMatch(r.body, /^donloft_queue_waiting\{/m)
  await o.close()
})

test('metrics do not exist unless switched on', async () => {
  assert.equal(loadConfig({ DONLOFT_AUTH_MODE: 'dev' }).metrics, false)
  const o = await observed({ metrics: false })
  assert.equal((await o.app.inject('/metrics')).statusCode, 404)
  await o.close()
})

test('a caller who leaves before the answer is counted as aborted', async () => {
  let started = () => {}
  let release = () => {}
  const asked = new Promise<void>((r) => (started = r))
  const slow = () => (started(), new Promise((r) => (release = () => r({ rows: [], rowCount: 0 }))))
  const o = await observed({ db: { ...brokenDb(new Error('unused')), query: slow as never } })
  await o.app.listen({ port: 0, host: '127.0.0.1' })
  const { port } = o.app.server.address() as { port: number }
  const socket = connect(port, '127.0.0.1', () => socket.write('GET /health HTTP/1.1\r\nHost: x\r\n\r\n'))
  await asked
  socket.destroy()
  const count = async () => {
    const m = await o.app.inject('/metrics')
    return /route="\/health",status="aborted"\} 1/.test(m.body)
  }
  // /metrics asks the same slow database, so let its query go too.
  const free = setInterval(() => release(), 5)
  let ok = false
  for (let i = 0; i < 50 && !ok; i++) ok = await count()
  clearInterval(free)
  assert.ok(ok)
  await o.close()
})
