import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { buildApp } from '../src/app.ts'
import { memoryStore } from '../src/storage.ts'
import { setup } from './helpers.ts'

/** Whatever a caller writes, DonLoft refuses it or answers. A 500 is for faults of DonLoft's own. */
let t: Awaited<ReturnType<typeof setup>>
let app: ReturnType<typeof buildApp>
const routes: { method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'; url: string }[] = []
const me = { 'x-dev-person': 'careless' }
const send = (method: (typeof routes)[number]['method'], url: string, payload?: object) =>
  app.inject({ method, url, headers: { ...me, 'idempotency-key': randomUUID(), 'if-match': '"1"' }, ...(payload && { payload }) })
let s = ''
let folder = ''
let file = ''

before(async () => {
  t = await setup({ rateLimitPerIp: 0, rateLimitPerPerson: 0, signInLimitPerIp: 0 })
  s = await t.as('careless').scope()
  const { principal_id: person } = (await t.db.query<{ principal_id: string }>('SELECT principal_id FROM scope_binding WHERE scope_id = $1', [s])).rows[0]!
  // The same person may open every page of Operations and connect apps.
  app = buildApp(
    { db: t.db, config: { ...t.config, operators: [person], appDevelopers: '*' }, store: memoryStore() },
    { onRoute: ({ method, url }) => void routes.push(...([method].flat().filter((m) => !['HEAD', 'OPTIONS'].includes(m)) as 'GET'[]).map((m) => ({ method: m, url }))) },
  )
  await app.ready()
  folder = (await send('POST', `/v1/scopes/${s}/folders`, { name: 'Here', parentId: null })).json().id
  const up = (await send('POST', `/v1/scopes/${s}/uploads`, { name: 'empty.txt', parentId: folder, bytes: 0 })).json()
  file = up.fileId
  const done = await send('POST', `/v1/scopes/${s}/uploads/${up.id}/complete`, { parts: [] })
  assert.equal(done.statusCode, 202, done.body)
})
after(async () => {
  await app.close()
  await t.close()
})

const cursor = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url')
const id = randomUUID()
const at = (time: string) => [time, id]
const WRONG = [
  [],
  {},
  [null],
  ['x'],
  [-1],
  [1.5],
  [1e30],
  [0, 'a\0', id],
  [2, 'a', id],
  [0, 'a', 'x'],
  [{}, {}, {}],
  at('2026-99-99T00:00:00.000000Z'),
  at('2026-02-30T00:00:00.000000Z'),
  at('0000-01-01T00:00:00.000000Z'),
].map(cursor)

test('a page link that DonLoft did not make is refused in every list', async () => {
  const lists = [
    `/v1/scopes/${s}/items`,
    `/v1/scopes/${s}/items?view=all`,
    `/v1/scopes/${s}/items/${file}/versions`,
    `/v1/scopes/${s}/export`,
    `/v1/scopes/${s}/events`,
    `/v1/scopes/${s}/handoffs`,
    '/v1/shared',
    `/v1/shared/${id}/items`,
  ]
  for (const list of lists)
    for (const c of [...WRONG, '%25', 'x']) {
      const r = await send('GET', `${list}${list.includes('?') ? '&' : '?'}cursor=${c}`)
      assert.equal(r.statusCode, 400, `${list} ${Buffer.from(c, 'base64url')}: ${r.body}`)
      assert.equal(r.json().code, 'invalid_cursor')
    }
})

test('a page link that DonLoft made still works', async () => {
  for (const name of ['One', 'Two', 'Zoë']) await send('POST', `/v1/scopes/${s}/folders`, { name, parentId: null })
  for (const list of [`/v1/scopes/${s}/items?limit=1`, `/v1/scopes/${s}/export?limit=1`]) {
    let next = ''
    let n = 0
    do {
      const r = await send('GET', list + next)
      assert.equal(r.statusCode, 200, r.body)
      n += r.json().items.length
      next = r.json().nextCursor ? '&cursor=' + r.json().nextCursor : ''
    } while (next)
    assert.ok(n >= 4)
  }
})

test('text that PostgreSQL cannot keep is refused', async () => {
  const marks = `/v1/scopes/${s}/items/${file}/marks`
  for (const body of [{ color: 'red\0' }, { tags: ['ok', 'a\0b'] }]) {
    const r = await send('PUT', marks, body)
    assert.equal(r.statusCode, 400, r.body)
    assert.equal(r.json().code, 'invalid_request')
  }
  assert.equal((await send('PUT', marks, { color: 'red', tags: ['ok'] })).statusCode, 200)
  assert.equal((await send('GET', `/v1/scopes/${s}/items?query=a%00`)).statusCode, 400)
  assert.equal((await send('GET', '/v1/people/lookup?name=%00')).statusCode, 400)
  assert.equal((await send('GET', '/v1/links/%00')).statusCode, 404)
})

test('half an emoji, as a program can cut one, is no fault of DonLoft', async () => {
  const half = 'Photos \ud83d'
  const u = randomUUID()
  const edition = { title: half, description: half, pins: [] }
  const answers = [
    await send('POST', `/v1/scopes/${s}/folders`, { name: half, parentId: null }),
    await send('PUT', `/v1/scopes/${s}/items/${file}/marks`, { tags: [half] }),
    await send('PUT', `/v1/scopes/${s}/collections/${u}`, { draft: edition }),
  ]
  for (const r of answers) assert.ok(r.statusCode < 300, r.body)
  assert.equal(answers[0]!.json().name, 'Photos \ufffd')
  assert.equal((await send('POST', `/v1/scopes/${s}/folders`, { name: 'Photos 😀', parentId: null })).json().name, 'Photos 😀')
})

test('no route answers 500 to an address made of nonsense', async () => {
  assert.ok(routes.length > 150)
  const failed: string[] = []
  // Reading first: some of the others end what the address names.
  for (const { method, url } of routes.sort((a, b) => Number(a.method !== 'GET') - Number(b.method !== 'GET'))) {
    const own = url.replace(':scopeId', s)
    for (const word of ['%00', 'a%00b', 'x', '%ED%A0%80', '9'.repeat(40), id])
      for (const path of new Set([own, url])) {
        const r = await send(method, path.replace(/:[A-Za-z]+/g, word))
        if (r.statusCode === 500) failed.push(`${method} ${path} with ${word}`)
      }
  }
  assert.deepEqual(failed, [])
})
