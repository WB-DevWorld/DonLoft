import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { Agent, request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inspect } from 'node:util'
import { pathToFileURL } from 'node:url'
import { after, before, describe, test } from 'node:test'
import { loadConfig } from '../src/config.ts'
import { migrate, splitSql } from '../src/db.ts'
import { pruneReceipts } from '../src/idempotency.ts'
import { cleanName } from '../src/names.ts'
import { setup } from './helpers.ts'

let t: Awaited<ReturnType<typeof setup>>
before(async () => {
  t = await setup()
})
after(() => t.close())

describe('database', () => {
  test('migrations apply once and a second run changes nothing', async () => {
    assert.deepEqual(await migrate(t.db), [])
    const r = await t.db.query<{ n: number }>('SELECT count(*)::int AS n FROM schema_migration')
    assert.ok(r.rows[0]!.n >= 1)
  })

  test('a migration that fails says where, and never repeats what people wrote', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'migrations-'))
    const file = join(dir, '9999_fails.sql')
    const failure = async (sql: string) => {
      await writeFile(file, sql)
      const e = await migrate(t.db, pathToFileURL(`${dir}/`)).then(
        () => assert.fail('it did not fail'),
        (x: unknown) => x,
      )
      return inspect(e, { depth: 9 }) // what Node prints when it ends the program
    }
    try {
      const table = `CREATE TABLE note (body text);\nINSERT INTO note VALUES ('ama@example.com'), ('ama@example.com');\n`
      const twice = await failure(`${table}CREATE UNIQUE INDEX one ON note (body);\n`)
      assert.match(twice, /9999_fails\.sql, statement 3 failed: 23505, note, one/)
      const number = await failure(`${table}ALTER TABLE note ALTER body TYPE int USING body::int;\n`)
      assert.match(number, /statement 3 failed: 22P02/)
      for (const said of [twice, number]) assert.ok(!said.includes('ama@'), said)
      assert.match(await failure('SELECT missing_column FROM schema_migration;\n'), /42703, column "missing_column" does not exist/)
    } finally {
      await rm(dir, { recursive: true })
    }
    assert.deepEqual(await migrate(t.db), [], 'and nothing of it stayed')
  })

  test('splitSql keeps a function body in one piece', () => {
    const fn = 'CREATE FUNCTION f() RETURNS int LANGUAGE sql AS $$\n  SELECT 1;\n  SELECT 2;\n$$'
    assert.deepEqual(splitSql(`CREATE TABLE a (x int);\n${fn};\nCREATE TABLE b (y int);\n`), ['CREATE TABLE a (x int)', fn, 'CREATE TABLE b (y int)'])
  })
  test('splitSql drops comments and splits statements', () => {
    assert.deepEqual(splitSql('-- note\nCREATE TABLE a (x int);\nCREATE TABLE b (y int);\n'), [
      'CREATE TABLE a (x int)',
      'CREATE TABLE b (y int)',
    ])
  })

  test('a folder cannot point at a parent in another scope', async () => {
    const a = await t.as('fk-a').scope()
    const b = await t.as('fk-b').scope()
    const folder = (await t.as('fk-a').post(`/v1/scopes/${a}/folders`, { name: 'Mine', parentId: null })).json()
    const p = await t.db.query<{ id: string }>(`SELECT id FROM principal WHERE person_ref = 'dev:fk-b'`)
    await assert.rejects(
      t.db.query(
        `INSERT INTO entry (scope_id, kind, parent_id, display_name, normalized_name, created_by)
         VALUES ($1, 'folder', $2, 'x', 'x', $3)`,
        [b, folder.id, p.rows[0]!.id],
      ),
      /foreign key/,
    )
  })

  test('quota counters cannot go negative', async () => {
    const a = await t.as('fk-a').scope()
    await assert.rejects(t.db.query('UPDATE quota SET reserved_bytes = -1 WHERE scope_id = $1', [a]), /check/)
  })
})

describe('names', () => {
  test('trims, normalizes and compares without case', () => {
    assert.deepEqual(cleanName('  Re\u0301sume\u0301.pdf '), { display: 'Résumé.pdf', normalized: 'résumé.pdf' })
  })
  for (const bad of ['', '   ', '.', '..', 'a/b', 'a\\b', 'tab\there', 'x'.repeat(256), 42])
    test(`rejects ${JSON.stringify(bad).slice(0, 20)}`, () => assert.throws(() => cleanName(bad)))
})

describe('config', () => {
  test('refuses dev sign-in in production unless explicitly allowed', () => {
    assert.throws(() => loadConfig({ DONLOFT_AUTH_MODE: 'dev', NODE_ENV: 'production' }))
    assert.equal(
      loadConfig({ DONLOFT_AUTH_MODE: 'dev', NODE_ENV: 'production', DONLOFT_ALLOW_DEV_AUTH: '1' }).authMode,
      'dev',
    )
    assert.equal(loadConfig({}).authMode, 'oidc')
  })
})

describe('service', () => {
  test('health answers without sign-in and echoes a request ID', async () => {
    const id = '0190a8f2-1111-7222-8333-444455556666'
    const r = await t.app.inject({ method: 'GET', url: '/health', headers: { 'request-id': id } })
    assert.equal(r.statusCode, 200)
    assert.deepEqual(r.json(), { status: 'ok' })
    assert.equal(r.headers['request-id'], id)
  })

  test('an idle connection is closed by the web server, never first by the API', () => {
    const caddyKeepsIt = 120_000
    assert.ok(t.app.server.keepAliveTimeout > caddyKeepsIt)
  })

  test('stopping lets an answer under way arrive, and does not wait for its connection', async () => {
    const o = await setup()
    await o.app.listen({ port: 0, host: '127.0.0.1' })
    const agent = new Agent({ keepAlive: true })
    const { port } = o.app.server.address() as AddressInfo
    const words = JSON.stringify({ kind: 'team', name: 'Slow' })
    const headers = { 'x-dev-person': 'ama', 'content-type': 'application/json', 'content-length': words.length, 'idempotency-key': randomUUID() }
    const req = request({ port, host: '127.0.0.1', agent, method: 'POST', path: '/v1/scopes', headers })
    const answered = once(req, 'response').then(([res]) => (res.resume(), res.statusCode as number))
    req.write(words.slice(0, 5))
    await new Promise((r) => setTimeout(r, 300)) // the request has arrived, its body has not
    const stopped = o.close()
    await new Promise((r) => setTimeout(r, 100))
    req.end(words.slice(5))
    assert.ok((await answered) > 0)
    const late = new Promise((r) => setTimeout(r, 5_000, 'late').unref())
    assert.notEqual(await Promise.race([stopped, late]), 'late')
    agent.destroy()
  })

  test('API calls need a signed-in person', async () => {
    const r = await t.app.inject({ method: 'GET', url: '/v1/scopes' })
    assert.equal(r.statusCode, 401)
    const body = r.json()
    assert.equal(body.code, 'unauthenticated')
    assert.match(body.requestId, /^[0-9a-f-]{36}$/)
  })

  test('OIDC mode rejects the dev header', async () => {
    const o = await setup({ authMode: 'oidc' })
    const r = await o.app.inject({ method: 'GET', url: '/v1/scopes', headers: { 'x-dev-person': 'ama' } })
    assert.equal(r.statusCode, 401)
    await o.close()
  })

  test('unknown routes answer a safe 404', async () => {
    const r = await t.app.inject({ method: 'GET', url: '/nope' })
    assert.equal(r.statusCode, 404)
    assert.equal(r.json().code, 'not_found')
  })
})

describe('scopes and usage', () => {
  test('first sign-in creates exactly one personal scope with a quota', async () => {
    const ama = t.as('ama')
    const first = (await ama.get('/v1/scopes')).json()
    const again = (await ama.get('/v1/scopes')).json()
    assert.equal(first.length, 1)
    assert.deepEqual(first, again)
    assert.deepEqual(Object.keys(first[0]).sort(), ['id', 'kind', 'label', 'role'])
    const u = (await ama.get(`/v1/scopes/${first[0].id}/usage`)).json()
    assert.equal(u.usedBytes, 0)
    assert.equal(u.reservedBytes, 0)
    assert.equal(u.limitBytes, 2 * 1024 ** 3)
  })

  test("another person's scope is invisible", async () => {
    const scope = await t.as('ama').scope()
    for (const url of [`/v1/scopes/${scope}/usage`, `/v1/scopes/${scope}/items`, `/v1/scopes/not-a-uuid/usage`]) {
      const r = await t.as('kofi').get(url)
      assert.equal(r.statusCode, 404, url)
    }
  })
})

describe('folders and listing', () => {
  test('creates folders, rejects duplicates without case and lists folders first by name', async () => {
    const me = t.as('efua')
    const scope = await me.scope()
    const make = (name: string, parentId: string | null = null) =>
      me.post(`/v1/scopes/${scope}/folders`, { name, parentId })
    const a = await make('Projects')
    assert.equal(a.statusCode, 201)
    assert.equal(a.headers.etag, '"1"')
    const projects = a.json()
    assert.equal(projects.name, 'Projects')
    assert.equal(projects.kind, 'folder')
    assert.equal(projects.state, 'ready')
    assert.equal((await make('projects')).statusCode, 409)
    assert.equal((await make('a/b')).statusCode, 400)
    assert.equal((await make('Archive')).statusCode, 201)
    assert.equal((await make('Inner', projects.id)).statusCode, 201)
    assert.equal((await make('Projects', projects.id)).statusCode, 201, 'same name in another folder is fine')

    const root = (await me.get(`/v1/scopes/${scope}/items`)).json()
    assert.deepEqual(
      root.items.map((x: { name: string }) => x.name),
      ['Archive', 'Projects'],
    )
    const inside = (await me.get(`/v1/scopes/${scope}/items?parentId=${projects.id}`)).json()
    assert.deepEqual(
      inside.items.map((x: { name: string }) => x.name),
      ['Inner', 'Projects'],
    )
    const read = await me.get(`/v1/scopes/${scope}/items/${projects.id}`)
    assert.equal(read.statusCode, 200)
    assert.deepEqual(read.json(), projects)
  })

  test('pages through results with a cursor', async () => {
    const me = t.as('page')
    const scope = await me.scope()
    for (const n of ['c', 'a', 'b', 'd', 'e']) await me.post(`/v1/scopes/${scope}/folders`, { name: n, parentId: null })
    const seen: string[] = []
    let cursor: string | undefined
    do {
      const r = (
        await me.get(`/v1/scopes/${scope}/items?limit=2${cursor ? `&cursor=${cursor}` : ''}`)
      ).json()
      seen.push(...r.items.map((x: { name: string }) => x.name))
      cursor = r.nextCursor
    } while (cursor)
    assert.deepEqual(seen, ['a', 'b', 'c', 'd', 'e'])
    assert.equal((await me.get(`/v1/scopes/${scope}/items?cursor=%%%`)).statusCode, 400)
  })

  test('search finds items at any depth and treats wildcards literally', async () => {
    const me = t.as('search')
    const scope = await me.scope()
    const top = (await me.post(`/v1/scopes/${scope}/folders`, { name: 'Clients', parentId: null })).json()
    await me.post(`/v1/scopes/${scope}/folders`, { name: 'Client 50% draft', parentId: top.id })
    await me.post(`/v1/scopes/${scope}/folders`, { name: 'Client 500 final', parentId: top.id })
    const hits = (await me.get(`/v1/scopes/${scope}/items?query=${encodeURIComponent('50%')}`)).json()
    assert.deepEqual(
      hits.items.map((x: { name: string }) => x.name),
      ['Client 50% draft'],
    )
  })

  test('Idempotency-Key replays the first outcome and refuses a different body', async () => {
    const me = t.as('retry')
    const scope = await me.scope()
    const url = `/v1/scopes/${scope}/folders`
    const key = { 'idempotency-key': 'k-1' }
    const one = await me.post(url, { name: 'Once', parentId: null }, key)
    const two = await me.post(url, { name: 'Once', parentId: null }, key)
    assert.equal(two.statusCode, 201)
    assert.equal(two.json().id, one.json().id)
    assert.equal((await me.post(url, { name: 'Other', parentId: null }, key)).statusCode, 409)
    assert.equal((await me.post(url, { name: 'NoKey', parentId: null }, {})).statusCode, 400)
  })

  test('expired receipts are pruned, live ones stay', async () => {
    const me = t.as('prune')
    const scope = await me.scope()
    const url = `/v1/scopes/${scope}/folders`
    await me.post(url, { name: 'Kept', parentId: null }, { 'idempotency-key': 'keep' })
    await me.post(url, { name: 'Old', parentId: null }, { 'idempotency-key': 'old' })
    await t.db.query(
      `UPDATE command_receipt SET expires_at = now() - interval '1 minute' WHERE scope_id = $1 AND idempotency_key = 'old'`,
      [scope],
    )
    assert.ok((await pruneReceipts(t.db)) >= 1)
    const left = await t.db.query<{ idempotency_key: string }>(
      `SELECT idempotency_key FROM command_receipt WHERE scope_id = $1 ORDER BY idempotency_key`,
      [scope],
    )
    assert.deepEqual(
      left.rows.map((r) => r.idempotency_key),
      ['keep'],
    )
  })

  test('rejects unknown fields and a parent that is not a folder', async () => {
    const me = t.as('strict')
    const scope = await me.scope()
    const url = `/v1/scopes/${scope}/folders`
    assert.equal((await me.post(url, { name: 'x', parentId: null, owner: 'me' })).statusCode, 400)
    assert.equal(
      (await me.post(url, { name: 'x', parentId: '00000000-0000-4000-8000-000000000000' })).statusCode,
      404,
    )
  })
})
