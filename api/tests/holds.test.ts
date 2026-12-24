import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { heldBelow, heldFile, moveHold, placeHold, releaseHold, releaseHolds } from '../src/holds.ts'
import { emptyExpiredTrash } from '../src/routes/lifecycle.ts'
import { setup, type MemoryStore } from './helpers.ts'

let t: Awaited<ReturnType<typeof setup<MemoryStore>>>
before(async () => {
  t = await setup({ operators: ['staff'] })
})
after(() => t.close())

const days = (n: number) => new Date(Date.now() + n * 86400_000)

async function workspace(person = 'p' + randomUUID().slice(0, 8)) {
  const me = t.as(person)
  const scope = await me.scope()
  const base = `/v1/scopes/${scope}`
  const actorId = (await t.db.query<{ id: string }>('SELECT principal_id AS id FROM scope_binding WHERE scope_id = $1', [scope])).rows[0]!.id
  const send = (method: 'GET' | 'POST' | 'DELETE' | 'PATCH', path: string, payload?: object, rev?: number) =>
    t.app.inject({
      method,
      url: base + path,
      headers: { 'x-dev-person': person, 'idempotency-key': randomUUID(), ...(rev ? { 'if-match': `"${rev}"` } : {}) },
      ...(payload ? { payload } : {}),
    })
  return {
    person,
    scope,
    actorId,
    send,
    folder: async (name: string, parentId: string | null = null) => (await send('POST', '/folders', { name, parentId })).json().id as string,
    file: async (name: string, parentId: string | null = null, text = name) => {
      const body = Buffer.from(text)
      const sha256 = createHash('sha256').update(body).digest('hex')
      const u = (await send('POST', '/uploads', { name, parentId, bytes: body.length })).json()
      await t.app.inject({
        method: 'PUT',
        url: `${base}/uploads/${u.id}/parts/1`,
        headers: { 'x-dev-person': person, 'x-part-sha256': sha256, 'content-type': 'application/octet-stream' },
        payload: body,
      })
      const done = await send('POST', `/uploads/${u.id}/complete`, { parts: [{ index: 1, bytes: body.length, sha256 }] })
      assert.equal(done.json().stage, 'ready', done.body)
      return u.fileId as string
    },
    hold: (fileId: string, more: Partial<Parameters<typeof placeHold>[1]> = {}) =>
      t.db.tx((q) => placeHold(q, { scopeId: scope, fileId, kind: 'legal_hold', reason: 'Dispute', actorId, ...more })),
    trash: (id: string) => send('POST', `/items/${id}/trash`, undefined, 1),
    purge: (id: string, rev = 2) => send('DELETE', `/items/${id}`, undefined, rev),
    age: (id: string) => t.db.query(`UPDATE entry SET trashed_at = now() - interval '31 days' WHERE scope_id = $1 AND id = $2`, [scope, id]),
    state: async (id: string) => (await t.db.query<{ state: string }>('SELECT state FROM entry WHERE scope_id = $1 AND id = $2', [scope, id])).rows[0]!.state,
  }
}

describe('a held file', () => {
  test('can go to Trash and come back, but is not deleted for good until the hold ends', async () => {
    const w = await workspace()
    const id = await w.file('proof.txt')
    const h = await w.hold(id)
    assert.equal((await w.trash(id)).statusCode, 200)
    const listed = (await w.send('GET', '/items?view=trash')).json().items[0]
    assert.deepEqual(listed.kept, {}, 'no end is known')

    const refused = await w.purge(id)
    assert.equal(refused.statusCode, 409)
    assert.equal(refused.json().code, 'file_held')
    assert.match(refused.json().message, /must be kept/)
    assert.equal(await w.state(id), 'trashed')
    assert.ok(t.store.keys().some((k) => k.startsWith(`content/${w.scope}/`)), 'the bytes are still there')

    assert.equal((await w.send('POST', `/items/${id}/restore`, {}, 2)).statusCode, 200)
    assert.equal((await w.send('POST', `/items/${id}/trash`, undefined, 3)).statusCode, 200)
    await t.db.tx((q) => releaseHold(q, w.scope, h.id, w.actorId, 'Settled'))
    assert.equal((await w.purge(id, 4)).statusCode, 202)
    assert.equal(t.store.keys().some((k) => k.startsWith(`content/${w.scope}/`)), false)
  })

  test('keeps the whole folder it is in, however deep, and is named in the answer', async () => {
    const w = await workspace()
    const top = await w.folder('Trips')
    const inner = await w.folder('2026', top)
    const id = await w.file('proof.txt', inner)
    await w.file('other.txt', top)
    await w.hold(id, { kind: 'retention', until: days(400) })
    await w.trash(top)
    const r = await w.purge(top)
    assert.equal(r.json().code, 'file_held', r.body)
    assert.match(r.json().message, /“proof\.txt” in this folder must be kept until \d+ \w+ 20\d\d/)
    await w.age(top)
    assert.equal(await emptyExpiredTrash(t.db, t.store, 30), 0)
    assert.equal(await w.state(top), 'trashed')
  })

  test('does not hold up the automatic emptying of everything else', async () => {
    const w = await workspace()
    const held = await w.file('held.txt')
    const free = await w.file('free.txt')
    await w.hold(held)
    for (const id of [held, free]) {
      await w.trash(id)
      await w.age(id)
    }
    await t.db.query(`UPDATE entry SET trashed_at = now() - interval '90 days' WHERE id = $1`, [held])
    // One place in the batch, and the held file is the oldest.
    assert.equal(await emptyExpiredTrash(t.db, t.store, 30, 1), 1)
    assert.equal(await w.state(free), 'purged')
    assert.equal(await w.state(held), 'trashed')
  })

  test('is free once a retention reaches its date, and only when every hold has ended', async () => {
    const w = await workspace()
    const id = await w.file('proof.txt')
    const soon = await w.hold(id, { kind: 'retention', until: days(1), mode: 'compliance' })
    await w.hold(id, { reference: 'case-7' })
    await w.trash(id)
    await t.db.exec('ALTER TABLE file_hold DISABLE TRIGGER file_hold_guard')
    await t.db.query(`UPDATE file_hold SET retain_until = now() - interval '1 second' WHERE id = $1`, [soon.id])
    await t.db.exec('ALTER TABLE file_hold ENABLE TRIGGER file_hold_guard')
    assert.equal((await w.purge(id)).json().code, 'file_held')
    const end = () => t.db.tx((q) => releaseHolds(q, { scopeId: w.scope, reference: 'case-7', actorId: w.actorId, reason: 'Closed' }))
    assert.equal(await end(), 1)
    assert.equal(await end(), 0, 'safe to repeat')
    assert.equal((await w.purge(id)).statusCode, 202)
  })

  test('the database refuses what the code would let through', async () => {
    const w = await workspace()
    const id = await w.file('proof.txt')
    const h = await w.hold(id, { kind: 'retention', until: days(10), mode: 'compliance' })
    const refused = (sql: string, params: unknown[], code: string) => assert.rejects(t.db.query(sql, params), { code })
    await refused(`UPDATE entry SET state = 'purged' WHERE id = $1`, [id], 'DL001')
    await refused(`UPDATE placement SET status = 'retired', preferred = false WHERE scope_id = $1`, [w.scope], 'DL001')
    await refused(`DELETE FROM file_hold WHERE id = $1`, [h.id], 'DL002')
    await refused(`UPDATE file_hold SET retain_until = now() + interval '1 day' WHERE id = $1`, [h.id], 'DL002')
    await refused(`UPDATE file_hold SET released_at = now(), released_by = placed_by, release_reason = 'x' WHERE id = $1`, [h.id], 'DL002')
    await refused(`UPDATE file_hold SET reason = 'other' WHERE id = $1`, [h.id], 'DL002')
  })

  test('the expressions other clean-up work uses', async () => {
    const w = await workspace()
    const top = await w.folder('Top')
    const id = await w.file('a.txt', top)
    const other = await w.file('b.txt')
    await w.hold(id)
    const r = await t.db.query<{ id: string; file: boolean; below: boolean }>(
      `SELECT e.id, ${heldFile('e.scope_id', 'e.id')} AS file, ${heldBelow('e.scope_id', 'e.id')} AS below FROM entry e WHERE e.scope_id = $1`,
      [w.scope],
    )
    const by = Object.fromEntries(r.rows.map((x) => [x.id, [x.file, x.below]]))
    assert.deepEqual(by, { [top]: [false, true], [id]: [true, true], [other]: [false, false] })
  })
})

describe('rules for holds', () => {
  test('compliance only moves later; governance moves both ways and can be ended', async () => {
    const w = await workspace()
    const id = await w.file('proof.txt')
    const act = <T>(f: (q: Parameters<typeof placeHold>[0]) => Promise<T>) => t.db.tx(f)
    const c = await w.hold(id, { kind: 'retention', until: days(10), mode: 'compliance' })
    await assert.rejects(act((q) => moveHold(q, w.scope, c.id, days(5), w.actorId)), { code: 'compliance_hold' })
    await assert.rejects(act((q) => releaseHold(q, w.scope, c.id, w.actorId, 'x')), { code: 'compliance_hold' })
    await act((q) => moveHold(q, w.scope, c.id, days(20), w.actorId))
    const g = await w.hold(id, { kind: 'retention', until: days(10) })
    await act((q) => moveHold(q, w.scope, g.id, days(5), w.actorId))
    await act((q) => releaseHold(q, w.scope, g.id, w.actorId, 'Not needed'))
    await assert.rejects(act((q) => releaseHold(q, w.scope, g.id, w.actorId, 'again')), { status: 404 })
    const seen = await t.db.query<{ payload: { change: string } }>(
      `SELECT payload FROM outbox WHERE scope_id = $1 AND event_type = 'retention.changed' ORDER BY created_at`,
      [w.scope],
    )
    assert.deepEqual(seen.rows.map((x) => x.payload.change), ['placed', 'extended', 'placed', 'shortened', 'ended'])
  })

  test('refuses dates in the past or far away, folders and files that are gone', async () => {
    const w = await workspace()
    const id = await w.file('proof.txt')
    for (const until of [days(-1), days(31 * 366)])
      await assert.rejects(w.hold(id, { kind: 'retention', until }), { code: 'invalid_until' })
    await assert.rejects(w.hold(await w.folder('F')), { status: 404 })
    await assert.rejects(w.hold(randomUUID()), { status: 404 })
  })

  test('people cannot place holds, but see them; an operator’s reason stays with the operators', async () => {
    const w = await workspace()
    const id = await w.file('proof.txt')
    const r = await w.send('POST', `/items/${id}/holds`, { kind: 'legal_hold', reason: 'Mine' })
    assert.equal(r.statusCode, 403)
    assert.equal(r.json().code, 'apps_only')

    const staff = t.as('staff')
    const url = `/v1/operator/workspaces/${w.scope}`
    const refused = await t.as(w.person).post(`${url}/files/${id}/holds`, { kind: 'legal_hold', reason: 'x' })
    assert.equal(refused.json().code, 'operators_only')
    const made = await staff.post(`${url}/files/${id}/holds`, { kind: 'legal_hold', reason: 'Court order', reference: 'C-1' })
    assert.equal(made.statusCode, 201, made.body)
    const seen = await w.send('GET', `/items/${id}/holds`)
    assert.equal(seen.statusCode, 200, seen.body)
    assert.equal(seen.json().items[0].placedBy, 'operator')
    assert.ok(!seen.body.includes('Court order') && !seen.body.includes('C-1'))
    assert.ok((await staff.get('/v1/operator/holds')).json().items.some((h: { id: string; reason: string }) => h.id === made.json().id && h.reason === 'Court order'))
    assert.equal((await t.as('someone-else').get(`/v1/scopes/${w.scope}/items/${id}/holds`)).statusCode, 404)

    const ended = await staff.post(`${url}/holds/${made.json().id}/release`, { reason: 'Withdrawn' })
    assert.equal(ended.statusCode, 200, ended.body)
    assert.ok(ended.json().endedAt)
  })
})
