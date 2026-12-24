import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { applyVersionRules } from '../src/cleanup.ts'
import { placeHold, releaseHold } from '../src/holds.ts'
import { emptyExpiredTrash, removeRetired } from '../src/routes/lifecycle.ts'
import { setup, type MemoryStore } from './helpers.ts'

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')
let t: Awaited<ReturnType<typeof setup<MemoryStore>>>
before(async () => {
  t = await setup({ partSize: 1024, defaultQuotaBytes: 10_000, operators: ['boss'] })
})
after(() => t.close())

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
async function client(person: string) {
  const scope = await t.as(person).scope()
  const call = (method: Method, path: string, payload?: unknown, extra: Record<string, string> = {}) =>
    t.app.inject({
      method,
      url: path.startsWith('/v1') ? path : `/v1/scopes/${scope}${path}`,
      ...(payload === undefined ? {} : { payload: payload as object }),
      headers: { 'x-dev-person': person, 'idempotency-key': randomUUID(), ...extra },
    })
  /** Add a file, or a new version of one. */
  async function put(target: string | { id: string }, text: string) {
    const data = Buffer.from(text)
    const what =
      typeof target === 'string'
        ? { name: target, parentId: null }
        : { fileId: target.id, expectedRevision: (await call('GET', `/items/${target.id}`)).json().revision }
    const up = (await call('POST', '/uploads', { ...what, bytes: data.length })).json()
    await t.app.inject({
      method: 'PUT',
      url: `/v1/scopes/${scope}/uploads/${up.id}/parts/1`,
      payload: data,
      headers: { 'x-dev-person': person, 'content-type': 'application/octet-stream', 'x-part-sha256': sha(data) },
    })
    const done = await call('POST', `/uploads/${up.id}/complete`, { parts: [{ index: 1, bytes: data.length, sha256: sha(data) }] })
    assert.equal(done.statusCode, 202, done.body)
    return (await call('GET', `/items/${done.json().fileId}`)).json()
  }
  return {
    scope,
    call,
    put,
    versions: async (id: string) =>
      (await call('GET', `/items/${id}/versions`)).json().items as { id: string; number: number; bytes: number }[],
    used: async () => (await call('GET', '/usage')).json().usedBytes as number,
    preview: async (q: string) => (await call('GET', `/cleanup/versions?${q}`)).json(),
    trash: async (f: { id: string }) => {
      const { revision } = (await call('GET', `/items/${f.id}`)).json()
      const r = await call('POST', `/items/${f.id}/trash`, undefined, { 'if-match': `"${revision}"` })
      assert.equal(r.statusCode, 200)
    },
    /** Make everything in this workspace look older. */
    age: async (days: number) => {
      await t.db.query(`UPDATE file_version SET created_at = created_at - make_interval(days => $2::int) WHERE scope_id = $1`, [scope, days])
      await t.db.query(`UPDATE entry SET trashed_at = trashed_at - make_interval(days => $2::int) WHERE scope_id = $1`, [scope, days])
    },
    startRule: () => t.db.query(`UPDATE version_rule SET starts_at = now() - interval '1 minute' WHERE scope_id = $1`, [scope]),
  }
}
type Client = Awaited<ReturnType<typeof client>>
async function withVersions(me: Client, name: string, ...texts: string[]) {
  const f = await me.put(name, texts[0]!)
  for (const x of texts.slice(1)) await me.put(f, x)
  return f as { id: string }
}

describe('earlier versions', () => {
  test('nothing goes until an owner chooses a rule, and then only after the wait', async () => {
    const me = await client('ama')
    const f = await withVersions(me, 'plan.txt', '1', '22', '333', '4444')
    await me.age(400)
    assert.equal(await applyVersionRules(t.db), 0)
    const start = (await me.call('GET', '/cleanup')).json()
    assert.equal(start.rule, null)
    assert.equal(start.trashDays, 30)
    assert.deepEqual([start.earlierVersions.versions, start.earlierVersions.bytes], [3, 6])

    // Replaced 400 days ago, all but the current one, which nothing has replaced.
    const seen = await me.preview('keepLatest=2&keepDays=30')
    assert.deepEqual([seen.versions, seen.bytes, seen.files, seen.largest[0].name], [2, 3, 1, 'plan.txt'])
    assert.equal((await me.versions(f.id)).length, 4, 'looking changes nothing')

    const rule = { keepLatest: 2, keepDays: 30 }
    const fewer = await me.call('PUT', '/cleanup/rule', { ...rule, expectedVersions: 1 })
    assert.equal(fewer.statusCode, 409)
    assert.equal(fewer.json().code, 'preview_changed')
    const set = await me.call('PUT', '/cleanup/rule', { ...rule, expectedVersions: 2 })
    assert.equal(set.statusCode, 200)
    assert.ok(Date.parse(set.json().startsAt) > Date.now() + 6.9 * 86400_000)
    assert.equal(await applyVersionRules(t.db), 0, 'waits a week')

    await me.startRule()
    const keys = t.store.keys().length
    assert.equal(await applyVersionRules(t.db), 2)
    await removeRetired(t.db, t.store)
    assert.equal(t.store.keys().length, keys - 2)
    assert.deepEqual((await me.versions(f.id)).map((v) => v.number), [4, 3], 'numbers do not change')
    assert.equal(await me.used(), 7)
    assert.equal(await applyVersionRules(t.db), 0)
    const stored = await t.db.query<{ n: number }>('SELECT sum(logical_delta)::bigint AS n FROM usage_entry WHERE scope_id = $1', [me.scope])
    assert.equal(stored.rows[0]!.n, 7, 'the ledger agrees with the count')
    const event = await t.db.query<{ payload: { versionIds: string[]; reason: string } }>(
      `SELECT payload FROM outbox WHERE scope_id = $1 AND event_type = 'version.removed'`,
      [me.scope],
    )
    assert.deepEqual([event.rows.length, event.rows[0]!.payload.versionIds.length, event.rows[0]!.payload.reason], [1, 2, 'retention'])
  })

  test('a version replaced lately stays, however old it is', async () => {
    const me = await client('kofi')
    const f = await withVersions(me, 'a.txt', 'one')
    await me.age(400)
    await me.put(f, 'three')
    assert.equal((await me.preview('keepLatest=1&keepDays=30')).versions, 0)
    assert.equal((await me.preview('keepLatest=1')).versions, 1)
  })

  test('a gentler rule does not wait again, a stricter one does, and ending it keeps everything', async () => {
    const me = await client('esi')
    const f = await withVersions(me, 'a.txt', '1', '2', '3')
    await me.age(400)
    const put = async (keepLatest: number, keepDays: number) =>
      (await me.call('PUT', '/cleanup/rule', { keepLatest, keepDays, expectedVersions: 9 })).json()
    await put(5, 90)
    await me.startRule()
    assert.ok(Date.parse((await put(10, 90)).startsAt) < Date.now())
    assert.ok(Date.parse((await put(10, 60)).startsAt) > Date.now())
    await put(1, 1)
    await me.startRule()
    assert.equal((await me.call('DELETE', '/cleanup/rule')).statusCode, 204)
    assert.equal((await me.call('DELETE', '/cleanup/rule')).statusCode, 204)
    assert.equal(await applyVersionRules(t.db), 0)
    assert.equal((await me.versions(f.id)).length, 3)
  })

  test('versions that are shared, published, linked, in a gallery or discussed stay', async () => {
    const me = await client('yaw')
    const f = await withVersions(me, 'a.txt', '1', '22', '333', '4444', '55555', '666666', '7777777')
    const [, v6, v5, v4, v3, v2, v1] = await me.versions(f.id)
    const ok = (r: { statusCode: number; body: string }) => assert.ok(r.statusCode < 300, r.body)
    ok(await me.call('PUT', `/items/${f.id}/publication`, { versionId: v1!.id }))
    ok(await me.call('PUT', `/items/${f.id}/review-link`, { mode: 'pinned', versionId: v2!.id, days: 7, comments: false }))
    ok(await me.call('POST', `/items/${f.id}/invites`, { versionId: v3!.id, anyone: true }))
    const draft = { title: 'G', intro: '', pins: [{ itemId: f.id, versionId: v4!.id, name: 'a.txt' }] }
    await t.db.query(`INSERT INTO collection (scope_id, id, draft, created_by) SELECT $1, $2, $3, set_by.id FROM (SELECT principal_id AS id FROM scope_binding WHERE scope_id = $1) set_by`, [
      me.scope,
      randomUUID(),
      JSON.stringify(draft),
    ])
    ok(await me.call('POST', '/threads', { id: randomUUID(), messageId: randomUUID(), itemId: f.id, versionId: v5!.id, text: 'Hm', shared: false }))
    const seen = await me.preview('keepLatest=1')
    assert.deepEqual([seen.versions, seen.bytes, seen.keptVersions], [1, 6, 5])
    const done = await me.call('POST', `/items/${f.id}/versions/remove`, { keepLatest: 1, expectedVersions: 1 })
    assert.deepEqual(done.json(), { versions: 1, bytes: 6 })
    assert.ok(!(await me.versions(f.id)).some((v) => v.id === v6!.id))
    // Once withdrawn, the published one may go.
    ok(await me.call('DELETE', `/items/${f.id}/publication`))
    assert.equal((await me.preview('keepLatest=1')).versions, 1)
    // Unless someone reported it and staff have not looked yet.
    await t.db.query(
      `INSERT INTO abuse_report (scope_id, target_kind, target_id, version_id, via, name, reason) VALUES ($1, 'file', $2, $3, 'public', 'a.txt', 'scam')`,
      [me.scope, f.id, v1!.id],
    )
    assert.equal((await me.preview('keepLatest=1')).versions, 0)
    await t.db.query(`UPDATE abuse_report SET state = 'closed', outcome = 'no_action', closed_at = now() WHERE scope_id = $1`, [me.scope])
    assert.equal((await me.preview('keepLatest=1')).versions, 1)
  })

  test('the newest version that can be opened stays while a newer one is checked or blocked', async () => {
    const me = await client('serwaa')
    const f = await withVersions(me, 'letter.txt', 'one', 'two!', 'three', 'four!!')
    await me.age(400)
    const mark = (text: string, safety: string) =>
      t.db.query(`UPDATE content SET safety = $3 WHERE scope_id = $1 AND sha256 = $2`, [me.scope, Buffer.from(sha(Buffer.from(text)), 'hex'), safety])
    await mark('four!!', 'pending')
    await mark('three', 'blocked')
    // 'two!' is the newest usable one. The blocked one goes like any earlier version.
    assert.deepEqual((await me.preview('keepLatest=1')).versions, 2)
    await mark('four!!', 'clean')
    assert.equal((await me.preview('keepLatest=1')).versions, 3)
  })

  test('a removed version cannot be read, restored, shared or exported', async () => {
    const me = await client('abena')
    const f = await withVersions(me, 'a.txt', 'old', 'newer')
    const [now, old] = await me.versions(f.id)
    // The copy keeps the bytes in storage, so only the record says that the version is gone.
    const copy = await me.call('POST', `/items/${f.id}/versions/${old!.id}/restore`, undefined, { 'if-match': '"2"' })
    assert.equal(copy.statusCode, 201)
    await me.call('POST', `/items/${f.id}/copy`, { parentId: null, name: 'copy.txt' })
    const used = await me.used()
    const done = await me.call('POST', `/items/${f.id}/versions/remove`, { keepLatest: 1, expectedVersions: 2 })
    assert.deepEqual(done.json(), { versions: 2, bytes: 5 }, 'the first version’s contents are the current ones')
    assert.equal(await me.used(), used - 5)
    assert.equal((await me.call('GET', `/items/${f.id}/versions/${copy.json().id}/content`)).body, 'old')
    for (const v of [now!, old!]) {
      assert.equal((await me.call('GET', `/items/${f.id}/versions/${v.id}/content`)).statusCode, 404)
      assert.equal((await me.call('GET', `/export/versions/${v.id}/content`)).statusCode, 404)
      const rev = `"${(await me.call('GET', `/items/${f.id}`)).json().revision}"`
      assert.equal((await me.call('POST', `/items/${f.id}/versions/${v.id}/restore`, undefined, { 'if-match': rev })).statusCode, 404)
      assert.ok((await me.call('PUT', `/items/${f.id}/publication`, { versionId: v.id })).statusCode >= 400)
      assert.ok((await me.call('PUT', `/items/${f.id}/review-link`, { mode: 'pinned', versionId: v.id, days: 7, comments: false })).statusCode >= 400)
      assert.ok((await me.call('POST', `/items/${f.id}/invites`, { versionId: v.id, anyone: true })).statusCode >= 400)
    }
    const listed = (await me.call('GET', '/export')).json().items as { id: string; versions: unknown[] }[]
    assert.equal(listed.find((x) => x.id === f.id)!.versions.length, 1)
    // The next version goes on counting.
    await me.put(f, 'next')
    assert.equal((await me.versions(f.id))[0]!.number, 4)
  })

  test('files in Trash are left alone, and so is everyone else’s workspace', async () => {
    const me = await client('kwame')
    const f = await withVersions(me, 'a.txt', '1', '2')
    await me.age(400)
    await me.trash(f)
    assert.equal((await me.preview('keepLatest=1')).versions, 0)
    const other = await client('stranger')
    for (const [method, path, body] of [
      ['GET', '/cleanup', undefined],
      ['GET', '/cleanup/versions?keepLatest=1', undefined],
      ['PUT', '/cleanup/rule', { keepLatest: 1, keepDays: 1, expectedVersions: 0 }],
      ['DELETE', '/cleanup/rule', undefined],
      ['POST', `/items/${f.id}/versions/remove`, { keepLatest: 1, expectedVersions: 0 }],
    ] as const)
      assert.equal((await other.call(method, `/v1/scopes/${me.scope}${path}`, body)).statusCode, 404, path)
    // Editors may add files but not set rules.
    await t.db.query(`INSERT INTO scope_binding (scope_id, principal_id, role) SELECT $1, principal_id, 'editor' FROM scope_binding WHERE scope_id = $2`, [
      me.scope,
      other.scope,
    ])
    assert.equal((await other.call('GET', `/v1/scopes/${me.scope}/cleanup`)).statusCode, 200)
    assert.equal(
      (await other.call('PUT', `/v1/scopes/${me.scope}/cleanup/rule`, { keepLatest: 1, keepDays: 1, expectedVersions: 0 })).statusCode,
      404,
    )
  })
})

test('a plan can keep Trash longer; a shorter one never shortens what is already there', async () => {
  const me = await client('trashy')
  const boss = await client('boss')
  const plan = async (trashDays: number | null) => {
    const id = randomUUID()
    const made = await boss.call('PUT', `/v1/operator/plans/${id}`, { name: 'P' + id, storageBytes: 9000, maxUploadBytes: null, trashDays })
    assert.equal(made.json().trashDays, trashDays, made.body)
    assert.equal((await boss.call('PUT', `/v1/operator/workspaces/${me.scope}/plan`, { planId: id })).statusCode, 200)
    return id
  }
  const gone = () => emptyExpiredTrash(t.db, t.store, 30)
  const deletesIn = async () => {
    const [x] = (await me.call('GET', '/items?view=trash')).json().items
    return x.deletesAt && Math.round((Date.parse(x.deletesAt) - Date.now()) / 86400_000)
  }
  await gone()

  await me.trash(await me.put('a.txt', 'a'))
  assert.equal(await deletesIn(), 30)
  const short = await plan(5)
  assert.equal((await me.call('GET', '/usage')).json().trashDays, 5)
  assert.equal(await deletesIn(), 30, 'thirty days were promised')
  await me.age(10)
  assert.equal(await gone(), 0)
  await plan(60)
  assert.equal(await deletesIn(), 50, 'a longer plan counts at once')
  await me.age(30)
  assert.equal(await gone(), 0)
  await plan(null)
  assert.equal(await gone(), 1)

  // Trashed under the short plan, it goes after five days there.
  await boss.call('PUT', `/v1/operator/workspaces/${me.scope}/plan`, { planId: short })
  await me.trash(await me.put('b.txt', 'b'))
  await me.age(6)
  assert.equal(await gone(), 1)
  // An older browser page saves a plan without knowing about Trash.
  await boss.call('PUT', `/v1/operator/plans/${short}`, { name: 'Short', storageBytes: 9000, maxUploadBytes: null })
  const plans = (await boss.call('GET', '/v1/operator/plans')).json()
  assert.equal(plans.standard.trashDays, 30)
  assert.equal(plans.items.find((p: { id: string }) => p.id === short).trashDays, 5)
})

test('a hold wins over every clean-up, and its end lets clean-up go on', async () => {
  const me = await client('held')
  const f = await withVersions(me, 'proof.txt', '1', '22', '333')
  const actorId = (await t.db.query<{ id: string }>('SELECT principal_id AS id FROM scope_binding WHERE scope_id = $1', [me.scope])).rows[0]!.id
  const hold = await t.db.tx((q) => placeHold(q, { scopeId: me.scope, fileId: f.id, kind: 'legal_hold', reason: 'Court order', actorId }))
  await me.age(400)

  // Neither a limit nor the owner by hand.
  const seen = await me.preview('keepLatest=1')
  assert.deepEqual([seen.versions, seen.keptVersions], [0, 2])
  await me.call('PUT', '/cleanup/rule', { keepLatest: 1, keepDays: 1, expectedVersions: 0 })
  await me.startRule()
  assert.equal(await applyVersionRules(t.db), 0)
  const byHand = await me.call('POST', `/items/${f.id}/versions/remove`, { keepLatest: 1, expectedVersions: 2 })
  assert.deepEqual(byHand.json(), { versions: 0, bytes: 0 })
  assert.equal((await me.versions(f.id)).length, 3)
  // Nor the time in Trash.
  await me.trash(f)
  await me.age(400)
  assert.equal(await emptyExpiredTrash(t.db, t.store, 30), 0)
  const [inTrash] = (await me.call('GET', '/items?view=trash')).json().items
  assert.equal(inTrash.deletesAt, undefined, 'no date is promised for it')

  await t.db.tx((q) => releaseHold(q, me.scope, hold.id, actorId, 'Withdrawn'))
  assert.equal(await emptyExpiredTrash(t.db, t.store, 30), 1)
  assert.equal(await me.used(), 0)
})

test('a hold does not stop a copy of an already removed version from being deleted', async () => {
  const me = await client('copies')
  const f = await withVersions(me, 'a.txt', 'first')
  const copy = (await me.call('POST', `/items/${f.id}/copy`, { parentId: null, name: 'copy.txt' })).json() as { id: string }
  await me.put(f, 'second')
  assert.equal((await me.call('POST', `/items/${f.id}/versions/remove`, { keepLatest: 1, expectedVersions: 1 })).json().versions, 1)
  const actorId = (await t.db.query<{ id: string }>('SELECT principal_id AS id FROM scope_binding WHERE scope_id = $1', [me.scope])).rows[0]!.id
  await t.db.tx((q) => placeHold(q, { scopeId: me.scope, fileId: f.id, kind: 'legal_hold', reason: 'Court order', actorId }))
  await me.trash(copy)
  await me.age(40)
  assert.equal(await emptyExpiredTrash(t.db, t.store, 30), 1)
  assert.equal(await me.used(), 6)
})

test('versions wait for an unfinished copy to the owner’s own storage', async () => {
  const me = await client('mover')
  const f = await withVersions(me, 'a.txt', '1', '22')
  const old = (await me.versions(f.id))[1]!
  const job = randomUUID()
  await t.db.query(
    `INSERT INTO export_job (scope_id, id, created_by, state, selection, target) SELECT $1, $2, principal_id, 'paused', '{}', '{}' FROM scope_binding WHERE scope_id = $1`,
    [me.scope, job],
  )
  await t.db.query(
    `INSERT INTO export_item (scope_id, job_id, ref, kind, entry_id, name, path, trashed, is_current, bytes, state)
     VALUES ($1, $2, $3, 'version', $4, 'a.txt', 'a.txt', false, false, 1, 'pending')`,
    [me.scope, job, old.id, f.id],
  )
  assert.deepEqual([(await me.preview('keepLatest=1')).versions, (await me.preview('keepLatest=1')).keptVersions], [0, 1])
  await t.db.query(`UPDATE export_job SET state = 'cancelled' WHERE scope_id = $1`, [me.scope])
  assert.equal((await me.preview('keepLatest=1')).versions, 1)
})
