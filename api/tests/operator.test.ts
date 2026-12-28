import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { loadConfig } from '../src/config.ts'
import { Meter } from '../src/meter.ts'
import { isOperator } from '../src/routes/operator.ts'
import { monthOf, usageIn } from '../src/usage.ts'
import { recordInventory } from '../src/inventory.ts'
import { ANSWERED, SENT, weeklyTotals } from '../src/weeks.ts'
import { setup } from './helpers.ts'

let s: Awaited<ReturnType<typeof setup>>
before(async () => {
  s = await setup({ operators: ['jane'], defaultQuotaBytes: 1000, maxUploadBytes: 500 })
})
after(() => s.close())

const send = (person: string, method: 'PUT' | 'DELETE', url: string, payload?: object) =>
  s.app.inject({ method, url, headers: { 'x-dev-person': person }, ...(payload ? { payload } : {}) })
const start = (person: string, scope: string, bytes: number, name = randomUUID() + '.txt') =>
  s.as(person).post(`/v1/scopes/${scope}/uploads`, { name, parentId: null, bytes })

async function addFile(person: string, text: string) {
  const scope = await s.as(person).scope()
  const body = Buffer.from(text)
  const u = (await start(person, scope, body.length)).json()
  const sha256 = createHash('sha256').update(body).digest('hex')
  await s.app.inject({
    method: 'PUT',
    url: `/v1/scopes/${scope}/uploads/${u.id}/parts/1`,
    headers: { 'x-dev-person': person, 'x-part-sha256': sha256, 'content-type': 'application/octet-stream' },
    payload: body,
  })
  const done = await s.as(person).post(`/v1/scopes/${scope}/uploads/${u.id}/complete`, { parts: [{ index: 1, bytes: body.length, sha256 }] })
  assert.equal(done.json().stage, 'ready', done.body)
  const { versionId } = done.json()
  return { scope, fileId: u.fileId as string, versionId: versionId as string, content: `/v1/scopes/${scope}/items/${u.fileId}/versions/${versionId}/content` }
}

test('company figures are for the named operators only', async () => {
  const id = randomUUID()
  assert.deepEqual((await s.as('ama').get('/v1/operator/access')).json(), { operator: false, accountId: 'ama' })
  assert.deepEqual((await s.as('jane').get('/v1/operator/access')).json(), { operator: true, accountId: 'jane' })
  for (const [method, url] of [
    ['GET', '/v1/operator/overview'],
    ['GET', '/v1/operator/usage'],
    ['GET', '/v1/operator/plans'],
    ['GET', '/v1/operator/weeks'],
    ['GET', '/v1/operator/costs'],
    ['PUT', '/v1/operator/public-limit'],
    ['PUT', `/v1/operator/plans/${id}`],
    ['DELETE', `/v1/operator/plans/${id}`],
    ['PUT', `/v1/operator/workspaces/${id}/plan`],
    ['PUT', `/v1/operator/costs/${id}`],
    ['DELETE', `/v1/operator/costs/${id}`],
  ] as const) {
    const r = await s.app.inject({ method, url, headers: { 'x-dev-person': 'ama' } })
    assert.equal(r.statusCode, 403, `${method} ${url}`)
    assert.equal(r.json().code, 'operators_only')
    assert.equal((await s.app.inject({ method, url })).statusCode, 401, `${method} ${url} signed out`)
  }
})

test('operators are AccessLobby people of the configured issuer, and nobody by default', () => {
  const env = {
    DONLOFT_OIDC_ISSUER: 'https://iam.example/realms/a',
    DONLOFT_OIDC_CLIENT_ID: 'donloft',
    DONLOFT_OIDC_REDIRECT_URI: 'https://donloft.example/auth/callback',
  }
  const jane = { principalId: 'p1', personRef: 'https://iam.example/realms/a#person-1' }
  const config = loadConfig({ ...env, DONLOFT_OPERATORS: ' person-1 , ' })
  assert.equal(isOperator(config, jane), true)
  assert.equal(isOperator(config, { ...jane, personRef: 'https://other.example#person-1' }), false)
  assert.equal(isOperator(config, { ...jane, personRef: 'dev:person-1' }), false)
  assert.equal(isOperator(config, { ...jane, app: true }), false)
  assert.equal(isOperator(loadConfig(env), jane), false)
})

test('a plan sets what a workspace may store and the largest file it may add', async () => {
  const scope = await s.as('kofi').scope()
  const usage = async () => (await s.as('kofi').get(`/v1/scopes/${scope}/usage`)).json()
  const id = randomUUID()
  const plan = { name: 'Small', storageBytes: 100, maxUploadBytes: 60 }
  assert.equal((await send('jane', 'PUT', `/v1/operator/plans/${id}`, plan)).statusCode, 200)
  assert.equal((await send('jane', 'PUT', `/v1/operator/plans/${randomUUID()}`, { ...plan, name: 'small' })).statusCode, 409)
  const given = await send('jane', 'PUT', `/v1/operator/workspaces/${scope}/plan`, { planId: id })
  assert.deepEqual(given.json(), { scopeId: scope, planId: id, limitBytes: 100, usedBytes: 0 })
  const now = await usage()
  assert.deepEqual([now.limitBytes, now.maxUploadBytes, now.plan], [100, 60, 'Small'])

  const big = await start('kofi', scope, 61)
  assert.deepEqual([big.statusCode, big.json().code], [413, 'too_large'])
  assert.equal((await start('kofi', scope, 60)).statusCode, 201)
  const full = await start('kofi', scope, 41)
  assert.deepEqual([full.statusCode, full.json().code], [413, 'quota_exceeded'])

  // A change reaches the workspaces that have the plan, but never lifts the server's own limit.
  await send('jane', 'PUT', `/v1/operator/plans/${id}`, { ...plan, storageBytes: 5000, maxUploadBytes: 9999 })
  assert.deepEqual([(await usage()).limitBytes, (await usage()).maxUploadBytes], [5000, 500])
  assert.equal((await send('jane', 'DELETE', `/v1/operator/plans/${id}`)).json().code, 'plan_in_use')
  await send('jane', 'PUT', `/v1/operator/workspaces/${scope}/plan`, { planId: null })
  assert.equal((await usage()).limitBytes, 1000)
  assert.equal((await usage()).plan, undefined)
  assert.equal((await send('jane', 'DELETE', `/v1/operator/plans/${id}`)).statusCode, 204)
  assert.equal((await send('jane', 'PUT', `/v1/operator/workspaces/${scope}/plan`, { planId: id })).statusCode, 404)
  const audit = await s.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM audit_event WHERE action LIKE 'plan.%'`)
  assert.equal(audit.rows[0]!.n, 5)
})

test('downloads are counted for the owner by kind, with only the bytes sent', async () => {
  const f = await addFile('esi', 'hello world')
  const as = s.as('esi')
  await as.get(f.content)
  await as.get(f.content, { range: 'bytes=0-3' })
  await as.get(f.content, { range: 'bytes=99-' })
  await s.app.inject({ method: 'HEAD', url: f.content, headers: { 'x-dev-person': 'esi' } })
  await as.get(`/v1/scopes/${f.scope}/export/versions/${f.versionId}/content`)
  const link = await send('esi', 'PUT', `/v1/scopes/${f.scope}/items/${f.fileId}/publication`, { versionId: f.versionId })
  await s.app.inject({ method: 'GET', url: `/v1/links/${link.json().id}/content` })
  const r = await as.get(`/v1/scopes/${f.scope}/usage/months`)
  assert.equal(r.json().items.length, 1)
  const m = r.json().items[0]
  assert.equal(m.addedBytes, 11)
  assert.deepEqual(m.transfers, [
    { kind: 'files', bytes: 15, requests: 2 },
    { kind: 'links', bytes: 11, requests: 1 },
    { kind: 'export', bytes: 11, requests: 1 },
  ])
  assert.equal((await s.as('ama').get(`/v1/scopes/${f.scope}/usage/months`)).statusCode, 404)

  const all = (await s.as('jane').get('/v1/operator/usage')).json()
  const row = all.workspaces.find((w: { scopeId: string }) => w.scopeId === f.scope)
  assert.deepEqual([row.owner, row.usedBytes, row.sentBytes], ['esi', 11, 37])
  assert.equal(all.totals.endBytes, 11)
  assert.equal(all.workspaceCount, all.workspaces.length)
})

test('stored bytes are averaged over the month from the ledger', async () => {
  const scope = await s.as('yaw').scope()
  const add = (at: string, n: number) =>
    s.db.query(`INSERT INTO usage_entry (scope_id, action, operation_id, logical_delta, at) VALUES ($1, 'test', $2, $3, $4)`, [scope, randomUUID(), n, at])
  await add('2026-10-20T00:00:00Z', 100)
  await add('2026-11-16T00:00:00Z', 60)
  await add('2026-11-28T00:00:00Z', -160)
  const now = new Date('2026-12-05T00:00:00Z')
  const of = async (month: string, at = now) => (await usageIn(s.db, monthOf(month, at), scope))[0]!
  // 100 for 27 of 30 days, 60 more for 12 of them.
  const nov = await of('2026-11')
  assert.deepEqual([nov.averageBytes, nov.addedBytes, nov.endBytes], [114, 60, 0])
  assert.deepEqual([(await of('2026-12')).averageBytes, (await of('2026-12')).endBytes], [0, 0])
  // A month still running is averaged up to now.
  assert.equal((await of('2026-11', new Date('2026-11-11T00:00:00Z'))).averageBytes, 100)
  assert.throws(() => monthOf('2027-01', now))
  assert.throws(() => monthOf('2026-13', now))
  await s.db.query(`DELETE FROM usage_entry WHERE scope_id = $1`, [scope])
})

test('counts that could not be written wait for the next try', async () => {
  const scope = await s.as('abena').scope()
  let down = true
  const meter = new Meter({
    ...s.db,
    query: ((t: string, p?: unknown[]) => (down ? Promise.reject(new Error('down')) : s.db.query(t, p))) as typeof s.db.query,
  })
  const at = new Date('2026-12-01T23:59:59Z')
  meter.add({ scopeId: scope, kind: 'files', bytes: 5 }, at)
  await assert.rejects(meter.flush())
  meter.add({ scopeId: scope, kind: 'files', bytes: 6 }, at)
  down = false
  await Promise.all([meter.flush(), meter.flush()])
  const r = await s.db.query<{ bytes: number; requests: number }>('SELECT bytes, requests FROM usage_transfer WHERE scope_id = $1', [scope])
  assert.deepEqual(r.rows, [{ bytes: 11, requests: 2 }])
})

test('bills are recorded, corrected and removed by month', async () => {
  const id = randomUUID()
  const month = new Date().toISOString().slice(0, 7)
  const bill = { month, supplier: 'Hetzner', note: 'Server', currency: 'EUR', amountMinor: 1549 }
  assert.deepEqual((await send('jane', 'PUT', `/v1/operator/costs/${id}`, bill)).json(), { id, ...bill })
  await send('jane', 'PUT', `/v1/operator/costs/${id}`, { ...bill, amountMinor: 1649 })
  const list = async (m = month) => (await s.as('jane').get(`/v1/operator/costs?month=${m}`)).json().items
  assert.deepEqual(await list(), [{ id, ...bill, amountMinor: 1649 }])
  assert.deepEqual(await list('2026-11'), [])
  assert.equal((await send('jane', 'PUT', `/v1/operator/costs/${id}`, { ...bill, month: '2099-01' })).statusCode, 400)
  assert.equal((await send('jane', 'DELETE', `/v1/operator/costs/${id}`)).statusCode, 204)
  assert.deepEqual(await list(), [])
  assert.equal((await send('jane', 'PUT', `/v1/operator/costs/${id}`, bill)).statusCode, 404)
})

test('the overview shows storage, uploads and background work without file names', async () => {
  await addFile('adwoa', 'secret plans')
  const r = await s.as('jane').get('/v1/operator/overview')
  assert.equal(r.statusCode, 200, r.body)
  const o = r.json()
  assert.equal(o.countMismatches, 0)
  assert.deepEqual([o.accounts[0].id, o.accounts[0].use, o.accounts[0].files], ['memory', 'new', 2])
  assert.ok(o.uploads.find((u: { stage: string }) => u.stage === 'ready').count >= 2)
  assert.deepEqual(o.queues.map((q: { name: string }) => q.name).sort(), ['emails', 'file_checks', 'photo_sizes', 'webhook_deliveries'])
  assert.ok(!r.body.includes('.txt'))
  assert.equal(o.accounts[0].check, undefined)
  await recordInventory(s.db, s.store)
  const { check } = (await s.as('jane').get('/v1/operator/overview')).json().accounts[0]
  assert.deepEqual({ ...check, at: '' }, { at: '', leftovers: 0, leftoverBytes: 0, missing: 0, wrongSize: 0 })
})

test('weekly totals count who sends for the first time and again, what is opened and answered, and name nobody', async () => {
  const w = await setup({ operators: ['jane'] })
  // Wednesday 16 December; the weeks begin on the 14th, the 7th and so on.
  const now = new Date('2026-12-16T12:00:00Z')
  await w.db.query(`UPDATE schema_migration SET applied_at = '2026-12-08T10:00:00Z' WHERE name = '0076_weekly_totals.sql'`)
  const who = async (name: string) => {
    const scope = await w.as(name).scope()
    const r = await w.db.query<{ id: string }>('SELECT principal_id AS id FROM scope_binding WHERE scope_id = $1', [scope])
    return { scope, id: r.rows[0]!.id }
  }
  const [ama, kofi, esi] = [await who('ama'), await who('kofi'), await who('esi')]
  const note = (p: { scope: string; id: string }, action: string, at: string, by: string | null = p.id, item: string | null = null, title?: string) =>
    w.db.query(`INSERT INTO activity (scope_id, actor_id, action, at, item_id, item_name, detail) VALUES ($1, $2, $3, $4, $5, 'payroll.pdf', $6)`, [
      p.scope,
      by,
      action,
      at,
      item,
      JSON.stringify(title ? { title } : {}),
    ])
  // Ama: first in November, again after 14 days. Kofi: again the next day. Esi: twice on one day, the last minute of a Sunday first.
  await note(ama, 'review.created', '2026-11-18T09:00:00Z')
  await note(ama, 'review.created', '2026-12-10T09:00:00Z')
  await note(kofi, 'file.uploaded', '2026-11-02T09:00:00Z')
  await note(kofi, 'access.granted', '2026-12-08T09:00:00Z')
  await note(kofi, 'page.published', '2026-12-09T08:00:00Z')
  await note(esi, 'invite.created', '2026-12-13T23:59:00Z')
  await note(esi, 'invite.created', '2026-12-13T23:59:30Z')
  // One file with two comments, and one request that received three files.
  const file = randomUUID()
  await note(ama, 'comment.added', '2026-12-14T00:00:00Z', null, file)
  await note(ama, 'comment.added', '2026-12-15T00:00:00Z', null, file)
  for (const _ of [1, 2, 3]) await note(ama, 'request.received', '2026-12-15T00:00:00Z', null, randomUUID(), 'Papers')

  const r = await weeklyTotals(w.db, now)
  assert.equal(r.weeks.length, 12)
  const week = (from: string) => r.weeks.find((x) => x.from === from)!
  assert.deepEqual(r.weeks[0], {
    ...{ from: '2026-12-14', complete: false, firstSends: 0, opened: 0, answered: 2 },
    ...{ sentAgain: 0, sentAgainFinal: false, payingStayed: null },
  })
  assert.deepEqual([week('2026-12-07').firstSends, week('2026-12-07').sentAgain, week('2026-12-07').complete], [2, 1, true])
  assert.deepEqual([week('2026-11-16').firstSends, week('2026-11-16').sentAgain, week('2026-11-16').sentAgainFinal], [1, 0, true])
  assert.equal(week('2026-12-07').opened, 0, 'counting began in this week')
  assert.equal(week('2026-11-30').opened, null, 'not counted is not none')

  const answer = await w.as('jane').get('/v1/operator/weeks')
  assert.equal(answer.statusCode, 200, answer.body)
  assert.doesNotMatch(answer.body, /payroll|Papers|ama|kofi/)
  for (const p of [ama, kofi, esi]) assert.ok(!answer.body.includes(p.id) && !answer.body.includes(p.scope))
  await w.close()
})

test('links with several files count as sent, opened and answered; one thing answered twice counts once', async () => {
  const w = await setup({ operators: ['jane'] })
  const now = new Date('2026-12-16T12:00:00Z')
  const scope = await w.as('ama').scope()
  const id = (await w.db.query<{ id: string }>('SELECT principal_id AS id FROM scope_binding WHERE scope_id = $1', [scope])).rows[0]!.id
  const note = (action: string, by: string | null, item: string | null = null, detail: object = {}) =>
    w.db.query(`INSERT INTO activity (scope_id, actor_id, action, at, item_id, item_name, detail) VALUES ($1, $2, $3, '2026-12-15T09:00:00Z', $4, 'Photos', $5)`, [
      scope,
      by,
      action,
      item,
      JSON.stringify(detail),
    ])
  const week = async () => {
    const x = (await weeklyTotals(w.db, now)).weeks[0]!
    return [x.firstSends, x.opened, x.answered]
  }
  await w.db.query(`UPDATE schema_migration SET applied_at = '2026-12-01T10:00:00Z' WHERE name = '0076_weekly_totals.sql'`)
  assert.deepEqual(await week(), [0, 0, 0])
  await note('delivery.sent', id)
  await w.db.query(
    `INSERT INTO delivery (scope_id, token, title, created_by, expires_at, first_opened_at) VALUES ($1, 'opened-token-000000', 'Photos', $2, now(), '2026-12-15T10:00:00Z'), ($1, 'closed-token-000000', 'Photos', $2, now(), NULL)`,
    [scope, id],
  )
  assert.deepEqual(await week(), [1, 1, 0])
  // Two deliveries of the same name, one of them answered twice.
  const [one, two] = [randomUUID(), randomUUID()]
  await note('delivery.changes', null, null, { delivery: one })
  await note('delivery.approved', null, null, { delivery: one })
  await note('delivery.approved', null, null, { delivery: two })
  assert.deepEqual(await week(), [1, 1, 2])
  // One file, commented on, then changes asked, then approved.
  const file = randomUUID()
  for (const action of ['comment.added', 'review.changes', 'review.approved']) await note(action, null, file)
  assert.deepEqual(await week(), [1, 1, 3])

  const names = (text: string) => [...text.matchAll(/'([a-z]+\.[a-z]+)'/g)].map((m) => m[1]).sort()
  // Only this schema's index: the list of all of them breaks while another test drops its own.
  const index = await w.db.query<{ indexdef: string }>(`SELECT pg_get_indexdef('activity_sending'::regclass) AS indexdef`)
  assert.deepEqual(names(index.rows[0]!.indexdef), names(SENT + ANSWERED), 'the index holds what the totals read')
  await w.close()
})

test('a review link counts as opened once, whoever opens it', async () => {
  const f = await addFile('linker', 'to look at')
  const opened = async () => (await s.as('jane').get('/v1/operator/weeks')).json().weeks[0].opened as number
  const before = await opened()
  const made = await s.as('linker').post(`/v1/scopes/${f.scope}/items/${f.fileId}/review-links`, { versionId: f.versionId, mode: 'latest', days: 7 })
  assert.equal(made.statusCode, 201, made.body)
  assert.equal(await opened(), before)
  const at = `/v1/links/${made.json().token}`
  await s.app.inject({ method: 'HEAD', url: at })
  assert.equal(await opened(), before, 'asking whether it is there is not opening it')
  for (const _ of [1, 2]) assert.equal((await s.app.inject(at)).statusCode, 200)
  assert.equal(await opened(), before + 1)
})

test('a real delivery is counted when it is sent, opened and answered', async () => {
  const f = await addFile('courier', 'final design')
  const now = async () => {
    const x = (await s.as('jane').get('/v1/operator/weeks')).json().weeks[0]
    return [x.firstSends, x.opened, x.answered] as [number, number, number]
  }
  const [sent, opened, answered] = await now()
  const made = await s.as('courier').post(`/v1/scopes/${f.scope}/deliveries`, { items: [{ itemId: f.fileId }], days: 7, answers: true })
  assert.equal(made.statusCode, 201, made.body)
  assert.deepEqual(await now(), [sent + 1, opened, answered])
  const at = `/v1/links/delivery/${made.json().token}`
  assert.equal((await s.app.inject(at)).statusCode, 200)
  assert.deepEqual(await now(), [sent + 1, opened + 1, answered])
  for (const _ of [1, 2]) {
    const payload = { id: randomUUID(), answer: 'approved', name: 'Kwame', versionIds: [f.versionId] }
    const r = await s.app.inject({ method: 'POST', url: `${at}/answers`, payload })
    assert.equal(r.statusCode, 201, r.body)
  }
  assert.deepEqual(await now(), [sent + 1, opened + 1, answered + 1])
})
