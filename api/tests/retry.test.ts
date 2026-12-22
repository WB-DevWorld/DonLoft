import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { commit } from '../src/quota.ts'
import { memoryStore } from '../src/storage.ts'
import { setup, type MemoryStore } from './helpers.ts'

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')

let t: Awaited<ReturnType<typeof setup<MemoryStore>>>
before(async () => {
  t = await setup({ partSize: 8, defaultQuotaBytes: 1000 })
})
after(() => t.close())

/** Everything a double count would show up in. */
async function books(scope: string) {
  const one = async (sql: string) => (await t.db.query<{ n: number }>(sql, [scope])).rows[0]!.n
  return {
    used: await one('SELECT committed_bytes AS n FROM quota WHERE scope_id = $1'),
    reserved: await one('SELECT reserved_bytes AS n FROM quota WHERE scope_id = $1'),
    ledger: await one('SELECT coalesce(sum(logical_delta), 0)::bigint AS n FROM usage_entry WHERE scope_id = $1'),
    refs: await one('SELECT coalesce(sum(ref_count), 0)::bigint AS n FROM file_content_ref WHERE scope_id = $1'),
    versions: await one('SELECT count(*) AS n FROM file_version WHERE scope_id = $1'),
    objects: t.store.keys().filter((k) => k.includes(scope)).length,
  }
}

async function sentUpload(person: string, data: Buffer, name = 'a.txt') {
  const me = t.as(person)
  const scope = await me.scope()
  const start = await me.post(`/v1/scopes/${scope}/uploads`, { name, parentId: null, bytes: data.length, sha256: sha(data) })
  assert.equal(start.statusCode, 201, start.body)
  const id = start.json().id as string
  const parts: object[] = []
  for (let i = 0; i * 8 < data.length; i++) {
    const r = await t.app.inject({
      method: 'PUT',
      url: `/v1/scopes/${scope}/uploads/${id}/parts/${i + 1}`,
      payload: data.subarray(i * 8, i * 8 + 8),
      headers: { 'x-dev-person': person, 'content-type': 'application/octet-stream', 'x-part-sha256': sha(data.subarray(i * 8, i * 8 + 8)) },
    })
    assert.equal(r.statusCode, 200, r.body)
    parts.push(r.json())
  }
  return { me, scope, id, finish: () => me.post(`/v1/scopes/${scope}/uploads/${id}/complete`, { parts }) }
}

describe('retried uploads', () => {
  test('finishing again after the answer was lost counts the file once', async () => {
    const u = await sentUpload('ret-one', Buffer.from('twelve bytes'))
    const first = await u.finish()
    for (let i = 0; i < 3; i++) {
      const again = await u.finish()
      assert.equal(again.statusCode, 200, again.body)
      assert.equal(again.json().versionId, first.json().versionId)
    }
    assert.deepEqual(await books(u.scope), { used: 12, reserved: 0, ledger: 12, refs: 1, versions: 1, objects: 1 })
  })

  test('finishing several times at once counts the file once and leaves no spare copy', async () => {
    for (let round = 0; round < 10; round++) {
      const u = await sentUpload(`ret-many-${round}`, Buffer.from('twelve bytes'))
      // Hold each request until all four are assembling the file, so they really overlap.
      const put = t.store.put
      let arrived = 0
      let open = () => {}
      const all = new Promise<void>((r) => (open = r))
      t.store.put = async (key, body) => {
        if (++arrived === 4) open()
        await all
        return put(key, body)
      }
      const answers = await Promise.all([u.finish(), u.finish(), u.finish(), u.finish()]).finally(() => (t.store.put = put))
      assert.equal(arrived, 4)
      assert.deepEqual(
        { ...(await books(u.scope)), failed: answers.filter((r) => r.statusCode >= 300).map((r) => r.body) },
        { used: 12, reserved: 0, ledger: 12, refs: 1, versions: 1, objects: 1, failed: [] },
      )
    }
  })

  test('committing one operation twice keeps the reference count, also after a purge', async () => {
    const u = await sentUpload('ret-commit', Buffer.from('twelve bytes'))
    const { fileId } = (await u.finish()).json()
    const ref = (await t.db.query<{ content_id: string }>('SELECT content_id FROM file_content_ref WHERE scope_id = $1', [u.scope])).rows[0]!
    const good = await books(u.scope)
    await t.db.tx((q) => commit(q, u.scope, fileId, ref.content_id, 12, 12, u.id))
    assert.deepEqual(await books(u.scope), good)
    await t.db.query('UPDATE file_content_ref SET ref_count = 0 WHERE scope_id = $1', [u.scope])
    await t.db.tx((q) => commit(q, u.scope, fileId, ref.content_id, 12, 12, u.id))
    assert.equal((await books(u.scope)).refs, 0)
  })

  test('a late retry with a wrong digest cannot delete the finished file', async () => {
    // A store that assembles in place, so both requests share one object. The first size check
    // after arming waits, which holds the bad request until the good one has finished.
    const store = memoryStore()
    let release = () => {}
    let armed: Promise<void> | null = null
    let reached = () => {}
    const waiting = new Promise<void>((r) => (reached = r))
    const size = store.size
    const none = async (): Promise<never> => assert.fail('one part needs no multipart upload')
    const inPlace = await setup({ partSize: 64 }, {
      ...store,
      multipart: { minPartBytes: 1, begin: none, putPart: none, parts: none, complete: none, abort: none },
      async size(key: string) {
        const wait = armed
        armed = null
        if (wait) {
          reached()
          await wait
        }
        return size(key)
      },
    } as unknown as MemoryStore)
    try {
      const me = inPlace.as('ret-late')
      const scope = await me.scope()
      const data = Buffer.from('one part')
      const base = `/v1/scopes/${scope}/uploads`
      const { id } = (await me.post(base, { name: 'late.txt', parentId: null, bytes: data.length })).json()
      const part = await inPlace.app.inject({
        method: 'PUT',
        url: `${base}/${id}/parts/1`,
        payload: data,
        headers: { 'x-dev-person': 'ret-late', 'content-type': 'application/octet-stream', 'x-part-sha256': sha(data) },
      })
      const parts = [part.json()]
      armed = new Promise((r) => (release = r))
      const bad = me.post(`${base}/${id}/complete`, { parts, sha256: sha(Buffer.from('else')) }).then((r) => r)
      await waiting
      const good = await me.post(`${base}/${id}/complete`, { parts })
      assert.equal(good.json().stage, 'ready', good.body)
      release()
      assert.equal((await bad).statusCode, 422)
      assert.equal(store.keys().length, 1)
      const { fileId, versionId } = good.json()
      assert.equal((await me.get(`/v1/scopes/${scope}/items/${fileId}/versions/${versionId}/content`)).body, 'one part')
    } finally {
      release()
      await inPlace.close()
    }
  })
})
