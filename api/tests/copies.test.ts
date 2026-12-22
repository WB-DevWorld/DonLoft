import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import sharp from 'sharp'
import { migrate, type Db } from '../src/db.ts'
import { jobRunner, registerJobs } from '../src/jobs.ts'
import { claimMediaJob, finishMediaJob, processMediaJobs } from '../src/renditions.ts'
import { newSecret, relayWebhooks } from '../src/webhooks.ts'
import { freshDb, setup } from './helpers.ts'

/** Two copies of the API on one database (docs/ops/copies.md). */
describe('several copies: timed jobs', () => {
  let t: Awaited<ReturnType<typeof setup>>
  let other: Db
  before(async () => {
    t = await setup()
    other = t.another()
  })
  after(async () => {
    await other.close()
    await t.close()
  })
  const due = (name: string) => t.db.query(`UPDATE scheduled_job SET next_run_at = now() WHERE name = $1`, [name])
  const row = async (name: string) =>
    (await t.db.query<{ lease_until: Date | null; failures: number; last_error: string | null; waiting: boolean }>(
      `SELECT *, next_run_at > now() AS waiting FROM scheduled_job WHERE name = $1`, [name])).rows[0]!

  test('a due job runs in one copy, once per interval', async () => {
    let runs = 0
    const jobs = [{ name: 'once', everyMs: 60_000, run: async () => void (runs++, await sleep(50)) }]
    await registerJobs(t.db, jobs)
    await registerJobs(other, jobs)
    const copies = [jobRunner(t.db, jobs), jobRunner(other, jobs)]
    for (let i = 0; i < 5; i++) await Promise.all(copies.map((c) => c.tick()))
    assert.equal(runs, 1)
    await due('once')
    await Promise.all(copies.map((c) => c.tick()))
    assert.equal(runs, 2)
  })

  test('a failed run is recorded and tried again next time', async () => {
    let fail = true
    const seen: string[] = []
    const jobs = [{ name: 'flaky', everyMs: 60_000, run: async () => { if (fail) throw new Error('no storage') } }]
    await registerJobs(t.db, jobs)
    const c = jobRunner(t.db, jobs, { onError: (_, job) => seen.push(job) })
    await c.tick()
    assert.deepEqual(seen, ['flaky'])
    let r = await row('flaky')
    assert.deepEqual([r.failures, r.last_error, r.lease_until, r.waiting], [1, 'no storage', null, true])
    fail = false
    await due('flaky')
    await c.tick()
    r = await row('flaky')
    assert.deepEqual([r.failures, r.last_error], [0, null])
  })

  test('a long run keeps its lease; a stopped copy loses it to another', async () => {
    let runs = 0
    let finish = () => {}
    const jobs = [{ name: 'long', everyMs: 60_000, run: () => { runs++; return new Promise<void>((r) => (finish = r)) } }]
    await registerJobs(t.db, jobs)
    const a = jobRunner(t.db, jobs, { leaseMs: 600 })
    const running = a.tick()
    await sleep(1500)
    const b = jobRunner(other, jobs)
    assert.deepEqual(await b.tick(), [], 'renewed past its first lease')
    // As if copy a had died: nothing renews the lease and it runs out.
    const endOfA = finish
    await t.db.query(`UPDATE scheduled_job SET lease_token = $1, lease_until = now() - interval '1 second' WHERE name = 'long'`, [randomUUID()])
    const taken = b.tick()
    while (runs < 2) await sleep(10)
    // The first copy finishing late does not end the second copy's run.
    endOfA()
    await running
    assert.ok((await row('long')).lease_until, 'still held by the second copy')
    finish()
    assert.deepEqual(await taken, ['long'])
    assert.equal((await row('long')).lease_until, null)
  })

  test('stopping hands unfinished jobs to the other copy at once', async () => {
    let finish = () => {}
    const jobs = [{ name: 'handover', everyMs: 60_000, run: () => new Promise<void>((r) => (finish = r)) }]
    await registerJobs(t.db, jobs)
    const a = jobRunner(t.db, jobs)
    const running = a.tick()
    await sleep(100)
    await a.stop(10)
    assert.deepEqual(await a.tick(), [], 'takes nothing more')
    const quick = [{ ...jobs[0]!, run: async () => {} }]
    assert.deepEqual(await jobRunner(other, quick).tick(), ['handover'])
    finish()
    await running
  })
})

describe('several copies: photo sizes and webhooks', () => {
  let t: Awaited<ReturnType<typeof setup>>
  let other: Db
  let scope: string
  before(async () => {
    t = await setup()
    other = t.another()
    scope = await t.as('ama').scope()
  })
  after(async () => {
    await other.close()
    await t.close()
  })
  const queue = async (n: number) => {
    const r = await t.db.query<{ id: string }>(
      `INSERT INTO content (scope_id, byte_length, sha256, media_type) SELECT $1, 1, sha256(('x' || i)::bytea), 'image/jpeg' FROM generate_series(1, $2::int) i RETURNING id`,
      [scope, n],
    )
    await t.db.query(`DELETE FROM processing_job`)
    await t.db.query(`INSERT INTO processing_job (scope_id, content_id) SELECT $1, unnest($2::uuid[])`, [scope, r.rows.map((x) => x.id)])
  }
  const job = async () => (await t.db.query<{ state: string; reason: string | null }>(`SELECT state, reason FROM processing_job`)).rows[0]!
  const expire = () => t.db.query(`UPDATE processing_job SET lease_until = now() - interval '1 second'`)

  test('each photo goes to one copy', async () => {
    await queue(12)
    const got = await Promise.all(Array.from({ length: 12 }, (_, i) => claimMediaJob(i % 2 ? other : t.db)))
    const ids = got.filter((j) => j).map((j) => j!.content_id)
    assert.equal(new Set(ids).size, ids.length)
    while (await claimMediaJob(other)) ids.push('later')
    assert.equal(ids.length, 12)
  })

  test('a copy that lost its lease cannot overwrite the one that took over', async () => {
    await queue(1)
    const first = (await claimMediaJob(t.db))!
    await expire()
    const second = (await claimMediaJob(other))!
    assert.equal(second.attempts, 2)
    assert.equal(await finishMediaJob(t.db, first, 'failed', 'late'), false)
    assert.equal((await job()).state, 'running')
    assert.equal(await finishMediaJob(other, second, 'done', null), true)
  })

  test('a failed photo waits before its next try, and one that keeps stopping the server is given up', async () => {
    await queue(1)
    const j = (await claimMediaJob(t.db))!
    await finishMediaJob(t.db, j, 'pending', 'storage')
    assert.equal(await claimMediaJob(other), undefined, 'not at once')
    await t.db.query(`UPDATE processing_job SET next_attempt_at = now()`)
    for (const n of [2, 3]) {
      assert.equal((await claimMediaJob(other))?.attempts, n)
      await expire()
    }
    assert.equal(await claimMediaJob(t.db), undefined)
    assert.deepEqual(await job(), { state: 'failed', reason: 'interrupted' })
    assert.equal(await processMediaJobs(t.db, t.store), 0)
  })

  test('every event reaches the receiver exactly once while both copies send', async () => {
    const got: string[] = []
    const server = createServer((req, res) => {
      got.push(String(req.headers['webhook-id']))
      req.resume().on('end', () => res.end())
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
    await t.db.query(`DELETE FROM outbox`)
    for (let i = 0; i < 4; i++)
      await t.db.query(
        `INSERT INTO webhook_endpoint (scope_id, url, secret, created_by) SELECT $1, $2, $3, principal_id FROM scope_binding WHERE scope_id = $1`,
        [scope, url + i, newSecret()],
      )
    await t.db.query(`INSERT INTO outbox (scope_id, event_type) SELECT $1, 'entry.created' FROM generate_series(1, 60)`, [scope])
    const left = async () => (await t.db.query(`SELECT 1 FROM outbox WHERE delivered_at IS NULL UNION ALL SELECT 1 FROM webhook_delivery WHERE state <> 'delivered'`)).rowCount
    for (let i = 0; i < 20 && (await left()); i++)
      await Promise.all([t.db, other, t.db, other].map((db) => relayWebhooks(db, { allowLocal: true })))
    assert.equal(await left(), 0)
    assert.equal(got.length, 240)
    const extra = await t.db.query(`SELECT 1 FROM webhook_delivery WHERE attempts <> 1`)
    assert.equal(extra.rowCount, 0)
    await new Promise((r) => server.close(r))
  })
})

// The real server, twice, on one empty database. Needs a PostgreSQL that accepts several connections.
describe('several copies: two running servers', { skip: !process.env.TEST_DATABASE_URL }, () => {
  let d: Awaited<ReturnType<typeof freshDb>>
  let dir: string
  const servers: { url: string; child: ChildProcess; log: () => string }[] = []
  const start = (port: number) => {
    let log = ''
    const child = spawn(process.execPath, ['--import', 'tsx', 'src/main.ts'], {
      cwd: new URL('..', import.meta.url),
      env: {
        ...process.env,
        DATABASE_URL: d.url,
        DONLOFT_AUTH_MODE: 'dev',
        DONLOFT_STORAGE_DIR: dir,
        DONLOFT_S3_BUCKET: '',
        DONLOFT_RATE_LIMIT_PER_PERSON: '40',
        HOST: '127.0.0.1',
        PORT: String(port),
      },
    })
    child.stdout.on('data', (c) => (log += c))
    child.stderr.on('data', (c) => (log += c))
    servers.push({ url: `http://127.0.0.1:${port}`, child, log: () => log })
  }
  const until = async (what: string, ok: () => Promise<boolean>) => {
    for (let i = 0; i < 200; i++) {
      if (await ok().catch(() => false)) return
      await sleep(100)
    }
    assert.fail(`${what}\n${servers.map((s) => s.log()).join('\n---\n')}`)
  }
  const free = () =>
    new Promise<number>((resolve) => {
      const s = createServer().listen(0, '127.0.0.1', () => {
        const { port } = s.address() as AddressInfo
        s.close(() => resolve(port))
      })
    })

  before(async () => {
    d = await freshDb()
    dir = await mkdtemp(join(tmpdir(), 'donloft-copies-'))
    for (const port of [await free(), await free()]) start(port)
  })
  after(async () => {
    for (const s of servers) s.child.kill('SIGKILL')
    await d.db.close()
    await rm(dir, { recursive: true, force: true })
  })

  test('both start on an empty database, share uploads, sizes and limits, and hand work over', async () => {
    for (const s of servers) await until('healthy', async () => (await fetch(`${s.url}/health`)).ok)
    assert.deepEqual(await migrate(d.db), [], 'migrated once, nothing left')

    const [a, b] = servers as [(typeof servers)[0], (typeof servers)[0]]
    const call = (s: { url: string }, method: string, path: string, body?: unknown, headers: Record<string, string> = {}, person = 'ama') =>
      fetch(s.url + path, {
        method,
        headers: {
          'x-dev-person': person,
          'idempotency-key': randomUUID(),
          ...(body && !Buffer.isBuffer(body) ? { 'content-type': 'application/json' } : {}),
          ...headers,
        },
        body: body ? (Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body)) : undefined,
      })
    const scopes = (await (await call(a, 'GET', '/v1/scopes')).json()) as { id: string }[]
    const base = `/v1/scopes/${scopes[0]!.id}`
    const photo = await sharp({ create: { width: 800, height: 600, channels: 3, background: '#468' } }).jpeg().toBuffer()
    const sha256 = createHash('sha256').update(photo).digest('hex')
    // Started on one copy, sent to the other, finished on the first.
    const up = (await (await call(a, 'POST', `${base}/uploads`, { name: 'p.jpg', parentId: null, bytes: photo.length })).json()) as { id: string; fileId: string }
    const put = await call(b, 'PUT', `${base}/uploads/${up.id}/parts/1`, photo, { 'x-part-sha256': sha256, 'content-type': 'application/octet-stream' })
    assert.ok(put.ok, await put.text())
    const done = await call(a, 'POST', `${base}/uploads/${up.id}/complete`, { parts: [{ index: 1, bytes: photo.length, sha256 }] })
    assert.equal(done.status, 202)
    await until('sizes ready on the other copy', async () => {
      const r = await d.db.query(`SELECT 1 FROM processing_job WHERE state = 'done' AND attempts = 1`)
      return r.rowCount === 1
    })
    const item = (await (await call(b, 'GET', `${base}/items/${up.fileId}`)).json()) as { media: { state: string } }
    assert.equal(item.media.state, 'ready')

    const answers = await Promise.all(Array.from({ length: 80 }, (_, i) => call(i % 2 ? a : b, 'GET', '/v1/scopes', undefined, {}, 'busy')))
    assert.equal(answers.filter((r) => r.status === 200).length, 40, 'one allowance for both copies')

    await until('timed jobs ran', async () => {
      const r = await d.db.query(`SELECT 1 FROM scheduled_job WHERE last_finished_at IS NULL OR failures > 0`)
      return r.rowCount === 0
    })
    // One copy stops cleanly; the other carries on with the timed jobs.
    const ended = new Promise((r) => a.child.once('exit', r))
    a.child.kill('SIGTERM')
    assert.equal(await ended, 0)
    await d.db.query(`UPDATE scheduled_job SET next_run_at = now(), last_finished_at = NULL`)
    await until('the other copy took over', async () => {
      const r = await d.db.query(`SELECT 1 FROM scheduled_job WHERE last_finished_at IS NULL`)
      return r.rowCount === 0
    })
    assert.ok((await call(b, 'GET', '/v1/scopes')).ok)
    for (const s of servers) assert.doesNotMatch(s.log(), /"level":50/)
  })
})
