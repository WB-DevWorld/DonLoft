import assert from 'node:assert/strict'
import { connect, createServer, type AddressInfo, type Socket } from 'node:net'
import { after, before, test } from 'node:test'
import { buildApp } from '../src/app.ts'
import { DatabaseUnavailable, postgres, type Db } from '../src/db.ts'
import { memoryStore } from '../src/storage.ts'
import { setup } from './helpers.ts'

/*
 * The database restarts or stops answering while the API runs. A broken connection that nobody listens
 * to ends the whole process, and with it this test run. Needs a real server: the embedded one has no
 * connection to lose.
 */
const real = process.env.TEST_DATABASE_URL ? {} : { skip: 'needs TEST_DATABASE_URL' }

test('a database that is not there is reported as such, within the time given', async () => {
  const db = postgres('postgres://nobody@127.0.0.1:1/none', 1, { retryMs: 300 })
  await assert.rejects(db.query('SELECT 1'), DatabaseUnavailable)
  await assert.rejects(
    db.tx(async () => assert.fail('the transaction never began')),
    DatabaseUnavailable,
  )
  await db.close()
})

/** Stands between the API and the database, so that a test can cut the line. */
async function line(to: URL) {
  const open = new Set<Socket>()
  let mode: 'up' | 'away' | 'silent' = 'up'
  const server = createServer((from) => {
    if (mode === 'away') return from.destroy()
    const on = connect(Number(to.port || 5432), to.hostname)
    for (const s of [from, on]) {
      open.add(s)
      s.on('error', () => {}).on('close', () => {
        open.delete(s)
        from.destroy()
        on.destroy()
      })
    }
    from.on('data', (d) => mode !== 'silent' && on.write(d))
    on.on('data', (d) => mode !== 'silent' && from.write(d))
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const url = new URL(to)
  url.hostname = '127.0.0.1'
  url.port = String((server.address() as AddressInfo).port)
  return {
    url: url.toString(),
    up: () => void (mode = 'up'),
    silent: () => void (mode = 'silent'),
    away: () => {
      mode = 'away'
      for (const s of open) s.destroy()
    },
    close: () => {
      for (const s of open) s.destroy()
      server.close()
    },
  }
}

let t: Awaited<ReturnType<typeof setup>>
let wire: Awaited<ReturnType<typeof line>>
const pools: Db[] = []
const through = (opts: Parameters<typeof postgres>[2] = {}, max = 4) => {
  const db = postgres(wire.url, max, opts)
  pools.push(db)
  return db
}
before(async () => {
  if (real.skip) return
  t = await setup()
  wire = await line(new URL(t.url!))
})
after(async () => {
  if (real.skip) return
  wire.up()
  await Promise.all(pools.map((p) => p.close()))
  wire.close()
  await t.close()
})
const soon = (ms = 50) => new Promise((r) => setTimeout(r, ms))

test('the API keeps running through a restart of the database', real, async () => {
  let lost = 0
  const db = through({ retryMs: 400, onLost: () => lost++ })
  const app = buildApp({ db, config: t.config, store: memoryStore() })
  const list = () => app.inject({ url: '/v1/scopes', headers: { 'x-dev-person': 'steady' } })
  assert.equal((await list()).statusCode, 200)
  // Several unused connections, all cut at once.
  await Promise.all([1, 2, 3].map(() => db.query('SELECT pg_sleep(0.05)')))
  wire.away()
  await soon()
  assert.ok(lost > 0, 'the broken connections were noticed')

  const health = await app.inject('/health')
  assert.equal(health.statusCode, 503)
  assert.equal(health.json().code, 'unavailable')
  assert.equal(health.headers['retry-after'], '5')
  assert.equal((await list()).statusCode, 503)

  wire.up()
  assert.equal((await app.inject('/health')).statusCode, 200)
  assert.equal((await list()).statusCode, 200)
  await app.close()
})

test('what changed nothing yet waits for the database to return', real, async () => {
  const db = through()
  await db.query('SELECT 1')
  wire.away()
  setTimeout(wire.up, 500)
  let runs = 0
  const [one, two] = await Promise.all([
    db.query<{ n: number }>('SELECT 1 AS n'),
    db.tx(async (q) => {
      runs++
      return (await q.query<{ n: number }>('SELECT 2 AS n')).rows[0]!.n
    }),
  ])
  assert.deepEqual([one.rows[0]!.n, two, runs], [1, 2, 1])
})

test('a read whose answer was lost is asked again; a change is not', real, async () => {
  const db = through()
  await db.query('CREATE TABLE away_test (n int)')
  const cut = (work: Promise<unknown>) => {
    setTimeout(() => {
      wire.away()
      wire.up()
    }, 200)
    return work
  }
  // Long enough to be under way when the line is cut. The server may still finish it, so never twice.
  await assert.rejects(cut(db.query('INSERT INTO away_test SELECT 1 FROM (SELECT pg_sleep(0.6)) s')), DatabaseUnavailable)
  await soon(800)
  assert.ok((await db.query<{ n: number }>('SELECT count(*)::int AS n FROM away_test')).rows[0]!.n <= 1)
  const slow = `SELECT max(a.x # b.x)::int AS n FROM generate_series(1, 3000) a(x), generate_series(1, 3000) b(x)`
  assert.equal((await cut(db.query<{ n: number }>(slow)) as { rows: { n: number }[] }).rows[0]!.n, 4095)
})

test('a transaction cut between two statements fails once and saves nothing', real, async () => {
  const db = through({}, 1)
  await db.query('CREATE TABLE half_test (n int)')
  let runs = 0
  await assert.rejects(
    db.tx(async (q) => {
      runs++
      await q.query('INSERT INTO half_test VALUES (1)')
      // Nothing is being asked at this moment, as while a file is written to storage.
      wire.away()
      wire.up()
      await soon()
      await q.query('INSERT INTO half_test VALUES (2)')
    }),
    DatabaseUnavailable,
  )
  assert.equal(runs, 1)
  assert.equal((await db.query<{ n: number }>('SELECT count(*)::int AS n FROM half_test')).rows[0]!.n, 0)
})

test('a statement without an end is stopped, and its connection can be used again', real, async () => {
  const db = through({ statementMs: 200 }, 1)
  await assert.rejects(db.query('SELECT pg_sleep(5)'), { code: '57014' })
  await assert.rejects(
    db.tx((q) => q.query('SELECT pg_sleep(5)')),
    { code: '57014' },
  )
  assert.equal((await db.query('SELECT 1')).rowCount, 1)
})

test('a database that accepts connections but never answers does not hold a request for good', real, async () => {
  const db = through({ connectMs: 300, retryMs: 0 }, 1)
  wire.silent()
  await assert.rejects(db.query('SELECT 1'), DatabaseUnavailable)
  await assert.rejects(
    db.tx(async () => {}),
    DatabaseUnavailable,
  )
  wire.up()
  assert.equal((await db.query('SELECT 1')).rowCount, 1)
})
