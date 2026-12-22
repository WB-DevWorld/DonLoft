import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { emptyExpiredTrash } from '../src/routes/lifecycle.ts'
import { setup, type MemoryStore } from './helpers.ts'

const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex')

let t: Awaited<ReturnType<typeof setup<MemoryStore>>>
before(async () => {
  t = await setup({ partSize: 1024, defaultQuotaBytes: 10_000 })
})
after(() => t.close())

function client(person: string) {
  let scope = ''
  const call = async (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, payload?: unknown, extra: Record<string, string> = {}) => {
    if (!scope) {
      const r = await t.app.inject({ method: 'GET', url: '/v1/scopes', headers: { 'x-dev-person': person } })
      scope = (r.json() as { id: string }[])[0]!.id
    }
    return t.app.inject({
      method,
      url: `/v1/scopes/${scope}${path}`,
      payload: payload as never,
      headers: { 'x-dev-person': person, 'idempotency-key': randomUUID(), ...extra },
    })
  }
  const api = {
    call,
    folder: async (name: string, parentId: string | null = null) => (await call('POST', '/folders', { name, parentId })).json(),
    async file(name: string, text: string, parentId: string | null = null) {
      const data = Buffer.from(text)
      const up = (await call('POST', '/uploads', { name, parentId, bytes: data.length })).json()
      if (data.length) {
        await t.app.inject({
          method: 'PUT',
          url: `/v1/scopes/${scope}/uploads/${up.id}/parts/1`,
          payload: data,
          headers: { 'x-dev-person': person, 'content-type': 'application/octet-stream', 'x-part-sha256': sha(data) },
        })
      }
      const parts = data.length ? [{ index: 1, bytes: data.length, sha256: sha(data) }] : []
      const done = (await call('POST', `/uploads/${up.id}/complete`, { parts })).json()
      return (await call('GET', `/items/${done.fileId}`)).json()
    },
    get: async (id: string) => call('GET', `/items/${id}`),
    rev: (n: number) => ({ 'if-match': `"${n}"` }),
    list: async (q = '') => ((await call('GET', `/items${q}`)).json().items as { name: string }[]).map((x) => x.name),
    usage: async () => (await call('GET', '/usage')).json(),
  }
  return api
}

describe('rename and move', () => {
  test('renames with a revision check', async () => {
    const me = client('rename')
    const f = await me.folder('Draft')
    assert.equal((await me.call('PATCH', `/items/${f.id}`, { name: 'Final' })).statusCode, 428)
    assert.equal((await me.call('PATCH', `/items/${f.id}`, { name: 'Final' }, me.rev(9))).statusCode, 412)
    const r = await me.call('PATCH', `/items/${f.id}`, { name: 'Final' }, me.rev(1))
    assert.equal(r.statusCode, 200)
    assert.equal(r.json().name, 'Final')
    assert.equal(r.headers.etag, '"2"')
    assert.equal((await me.call('PATCH', `/items/${f.id}`, {}, me.rev(2))).statusCode, 400)
    assert.equal((await me.call('PATCH', `/items/${f.id}`, { tags: ['x'] }, me.rev(2))).statusCode, 400)
  })

  test('moves into folders, refuses cycles and name clashes', async () => {
    const me = client('move')
    const a = await me.folder('A')
    const b = await me.folder('B', a.id)
    const doc = await me.file('doc.txt', 'hello')
    await me.file('doc.txt', 'other', b.id)
    assert.equal((await me.call('PATCH', `/items/${a.id}`, { parentId: b.id }, me.rev(1))).statusCode, 409, 'into its own child')
    assert.equal((await me.call('PATCH', `/items/${a.id}`, { parentId: a.id }, me.rev(1))).statusCode, 409, 'into itself')
    assert.equal((await me.call('PATCH', `/items/${doc.id}`, { parentId: b.id }, me.rev(1))).statusCode, 409, 'name taken')
    const moved = await me.call('PATCH', `/items/${doc.id}`, { parentId: a.id }, me.rev(1))
    assert.equal(moved.statusCode, 200)
    assert.equal(moved.json().parentId, a.id)
    assert.deepEqual(await me.list(`?parentId=${a.id}`), ['B', 'doc.txt'])
    const back = await me.call('PATCH', `/items/${doc.id}`, { parentId: null }, me.rev(2))
    assert.equal(back.json().parentId, null)
    assert.equal((await me.call('PATCH', `/items/${doc.id}`, { parentId: doc.id }, me.rev(3))).statusCode, 400, 'a file is not a folder')
  })
})

describe('trash and restore', () => {
  test('trashing a folder hides everything inside it at once', async () => {
    const me = client('trash')
    const top = await me.folder('Top')
    const inner = await me.folder('Inner', top.id)
    const deep = await me.file('deep.txt', 'deep', inner.id)
    const t1 = await me.call('POST', `/items/${top.id}/trash`, undefined, me.rev(1))
    assert.equal(t1.statusCode, 200)
    assert.equal(t1.json().state, 'trashed')
    for (const id of [top.id, inner.id, deep.id]) assert.equal((await me.get(id)).statusCode, 404)
    assert.equal(
      (await me.call('GET', `/items/${deep.id}/versions/${deep.versionId}/content`)).statusCode,
      404,
      'bytes under a trashed folder are not readable',
    )
    assert.deepEqual(await me.list(), [])
    assert.deepEqual(await me.list('?view=trash'), ['Top'])
    assert.deepEqual(await me.list('?query=deep'), [])
    // Uploading into a trashed folder is refused.
    assert.equal((await me.call('POST', '/uploads', { name: 'x', parentId: inner.id, bytes: 1 })).statusCode, 404)

    const back = await me.call('POST', `/items/${top.id}/restore`, undefined, me.rev(2))
    assert.equal(back.statusCode, 200)
    assert.equal(back.json().state, 'ready')
    assert.equal((await me.get(deep.id)).statusCode, 200)
    assert.deepEqual(await me.list('?query=deep'), ['deep.txt'])
  })

  test('a restore facing a newer item with the same name suggests another name', async () => {
    const me = client('clash')
    const old = await me.file('Report.pdf', 'old')
    await me.call('POST', `/items/${old.id}/trash`, undefined, me.rev(1))
    await me.file('report.pdf', 'new')
    const r = await me.call('POST', `/items/${old.id}/restore`, undefined, me.rev(2))
    assert.equal(r.statusCode, 409)
    assert.match(r.json().message, /Report \(2\)\.pdf/)
    const renamed = await me.call('POST', `/items/${old.id}/restore`, { name: 'Report (2).pdf' }, me.rev(2))
    assert.equal(renamed.statusCode, 200)
    assert.deepEqual(await me.list(), ['Report (2).pdf', 'report.pdf'])
  })

  test('only a trashed item can be restored, and only a live item trashed', async () => {
    const me = client('states')
    const f = await me.folder('F')
    assert.equal((await me.call('POST', `/items/${f.id}/restore`, undefined, me.rev(1))).statusCode, 404)
    await me.call('POST', `/items/${f.id}/trash`, undefined, me.rev(1))
    assert.equal((await me.call('POST', `/items/${f.id}/trash`, undefined, me.rev(2))).statusCode, 404)
  })
})

describe('versions and purge', () => {
  test('restoring an old version makes a new current version without charging again', async () => {
    const me = client('restore-version')
    const f1 = await me.file('memo.txt', 'first draft')
    const up = (await me.call('POST', '/uploads', { fileId: f1.id, expectedRevision: 1, bytes: 6 })).json()
    const data = Buffer.from('second')
    const scope = ((await t.app.inject({ method: 'GET', url: '/v1/scopes', headers: { 'x-dev-person': 'restore-version' } })).json() as { id: string }[])[0]!.id
    await t.app.inject({
      method: 'PUT',
      url: `/v1/scopes/${scope}/uploads/${up.id}/parts/1`,
      payload: data,
      headers: { 'x-dev-person': 'restore-version', 'content-type': 'application/octet-stream', 'x-part-sha256': sha(data) },
    })
    await me.call('POST', `/uploads/${up.id}/complete`, { parts: [{ index: 1, bytes: 6, sha256: sha(data) }] })
    assert.equal((await me.usage()).usedBytes, 17)

    const r = await me.call('POST', `/items/${f1.id}/versions/${f1.versionId}/restore`, undefined, me.rev(2))
    assert.equal(r.statusCode, 201, r.body)
    const v = r.json()
    assert.equal(v.restoredFrom, f1.versionId)
    assert.equal(v.sha256, sha('first draft'))
    assert.equal(r.headers.etag, '"3"')
    assert.equal((await me.usage()).usedBytes, 17, 'restoring retained content costs nothing')
    const item = (await me.get(f1.id)).json()
    assert.equal(item.versionId, v.id)
    const bytes = await me.call('GET', `/items/${f1.id}/versions/${v.id}/content`)
    assert.equal(bytes.rawPayload.toString(), 'first draft')
    const list = (await me.call('GET', `/items/${f1.id}/versions`)).json()
    assert.equal(list.items.length, 3)
    assert.equal((await me.call('POST', `/items/${f1.id}/versions/${f1.versionId}/restore`, undefined, me.rev(2))).statusCode, 412)
  })

  test('purge needs the item in trash, frees its space and deletes its bytes', async () => {
    const me = client('purge')
    const folder = await me.folder('Old')
    const a = await me.file('a.txt', 'aaaa', folder.id)
    const b = await me.file('b.txt', 'bbbbbb', folder.id)
    const keep = await me.file('keep.txt', 'keep')
    assert.equal((await me.usage()).usedBytes, 14)
    assert.equal((await me.call('DELETE', `/items/${folder.id}`, undefined, me.rev(1))).statusCode, 404, 'not in trash')
    await me.call('POST', `/items/${folder.id}/trash`, undefined, me.rev(1))
    const before = t.store.keys().length
    const r = await me.call('DELETE', `/items/${folder.id}`, undefined, me.rev(2))
    assert.equal(r.statusCode, 202, r.body)
    assert.equal(r.json().state, 'purging')
    assert.equal((await me.usage()).usedBytes, 4)
    assert.equal(t.store.keys().length, before - 2, 'both files’ bytes removed')
    for (const id of [folder.id, a.id, b.id]) assert.equal((await me.get(id)).statusCode, 404)
    assert.deepEqual(await me.list('?view=trash'), [])
    assert.equal((await me.get(keep.id)).statusCode, 200)
    assert.equal((await me.call('DELETE', `/items/${folder.id}`, undefined, me.rev(3))).statusCode, 404, 'already gone')
  })
})

describe('automatic trash emptying', () => {
  const age = (id: string, days: number) =>
    t.db.query(`UPDATE entry SET trashed_at = now() - $2::int * interval '1 day' WHERE id = $1`, [id, days])

  test('empties items trashed longer ago than the retention period, and only those', async () => {
    const me = client('retention')
    const old = await me.folder('Old')
    await me.file('inside.txt', 'aaaa', old.id)
    const recent = await me.file('recent.txt', 'bb')
    const live = await me.folder('Live')
    const nested = await me.file('nested.txt', 'ccc', live.id)
    const parent = await me.folder('Parent')
    const child = await me.file('child.txt', 'd', parent.id)
    const keep = await me.file('keep.txt', 'eeeee')
    assert.equal((await me.usage()).usedBytes, 15)

    await me.call('POST', `/items/${old.id}/trash`, undefined, me.rev(1))
    await me.call('POST', `/items/${recent.id}/trash`, undefined, me.rev(1))
    await me.call('POST', `/items/${nested.id}/trash`, undefined, me.rev(1))
    await me.call('POST', `/items/${child.id}/trash`, undefined, me.rev(1))
    await me.call('POST', `/items/${parent.id}/trash`, undefined, me.rev(1))
    await age(old.id, 31)
    await age(nested.id, 31)
    await age(recent.id, 29)
    // The child has been in trash for long, but its folder was trashed recently: it waits for the folder.
    await age(child.id, 40)
    await age(parent.id, 2)

    const keys = t.store.keys().length
    assert.equal(await emptyExpiredTrash(t.db, t.store, 0), 0, '0 days turns it off')
    assert.equal(await emptyExpiredTrash(t.db, t.store, 30), 2)
    assert.deepEqual((await me.list('?view=trash')).sort(), ['Parent', 'child.txt', 'recent.txt'])
    assert.equal((await me.usage()).usedBytes, 15 - 4 - 3)
    assert.equal(t.store.keys().length, keys - 2, 'the purged files’ bytes are removed')
    assert.equal((await me.get(keep.id)).statusCode, 200)
    assert.equal(await emptyExpiredTrash(t.db, t.store, 30), 0, 'nothing left that is due')

    // Restoring before the deadline keeps the item.
    assert.equal((await me.call('POST', `/items/${recent.id}/restore`, {}, me.rev(2))).statusCode, 200)
    assert.equal(await emptyExpiredTrash(t.db, t.store, 30), 0)
    assert.equal((await me.get(recent.id)).statusCode, 200)
  })
})

describe('roles', () => {
  test('someone without access cannot change anything', async () => {
    const owner = client('owner2')
    const f = await owner.folder('Mine')
    const scope = (
      (await t.app.inject({ method: 'GET', url: '/v1/scopes', headers: { 'x-dev-person': 'owner2' } })).json() as { id: string }[]
    )[0]!.id
    const r = await t.app.inject({
      method: 'PATCH',
      url: `/v1/scopes/${scope}/items/${f.id}`,
      payload: { name: 'Theirs' },
      headers: { 'x-dev-person': 'intruder', 'idempotency-key': 'k', 'if-match': '"1"' },
    })
    assert.equal(r.statusCode, 404)
  })
})

describe('whole tree, marks and starred', () => {
  test('lists every live entry, keeps marks per person and lists stars', async () => {
    const me = client('marks')
    const top = await me.folder('Top')
    const inner = await me.folder('Inner', top.id)
    const f = await me.file('deep.txt', 'deep', inner.id)
    const gone = await me.folder('Gone')
    await me.file('hidden.txt', 'x', gone.id)
    await me.call('POST', `/items/${gone.id}/trash`, undefined, me.rev(gone.revision))
    const raw = await me.call('GET', '/items?view=all')
    assert.equal(raw.statusCode, 200, raw.body)
    assert.deepEqual((await me.list('?view=all')).sort(), ['Inner', 'Top', 'deep.txt'])

    const put = (id: string, body: object) => me.call('PUT' as 'POST', `/items/${id}/marks`, body)
    let r = await put(f.id, { starred: true, tags: ['draft', 'draft', 'q1'] })
    assert.equal(r.statusCode, 200)
    assert.deepEqual([r.json().starred, r.json().tags], [true, ['draft', 'q1']])
    r = await put(top.id, { color: 'blue' })
    assert.equal(r.json().color, 'blue')
    assert.equal((await put(top.id, { starred: 'yes' })).statusCode, 400)
    assert.equal((await put(gone.id, { starred: true })).statusCode, 404)

    assert.deepEqual(await me.list('?view=starred'), ['deep.txt'])
    const all = (await me.call('GET', '/items?view=all')).json().items as { name: string; color?: string; tags: string[] }[]
    assert.equal(all.find((x) => x.name === 'Top')!.color, 'blue')
    assert.deepEqual(all.find((x) => x.name === 'deep.txt')!.tags, ['draft', 'q1'])
    // Unchanged fields keep their value.
    r = await put(f.id, { starred: false })
    assert.deepEqual(r.json().tags, ['draft', 'q1'])
    assert.deepEqual(await me.list('?view=starred'), [])

    const trash = (await me.call('GET', '/items?view=trash')).json().items as { trashedAt?: string }[]
    assert.ok(trash[0]?.trashedAt)
  })
})

describe('copy', () => {
  test('copies the current version, charges storage, and survives the original being purged', async () => {
    const me = client('copier')
    const dest = await me.folder('Copies')
    const f = await me.file('plan.txt', 'first plan')
    const before = (await me.usage()).usedBytes
    const r = await me.call('POST', `/items/${f.id}/copy`, { parentId: dest.id })
    assert.equal(r.statusCode, 201, r.body)
    const copy = r.json()
    assert.deepEqual([copy.name, copy.parentId, copy.bytes], ['plan.txt', dest.id, 10])
    assert.notEqual(copy.versionId, f.versionId)
    assert.equal((await me.usage()).usedBytes, before + 10)
    // Same place and name is refused; a new name is fine.
    assert.equal((await me.call('POST', `/items/${f.id}/copy`, { parentId: null })).statusCode, 409)
    assert.equal((await me.call('POST', `/items/${f.id}/copy`, { parentId: null, name: 'plan (1).txt' })).statusCode, 201)
    assert.equal((await me.call('POST', `/items/${dest.id}/copy`, { parentId: null })).statusCode, 409)

    await me.call('POST', `/items/${f.id}/trash`, undefined, me.rev(f.revision))
    const trashed = (await me.get(f.id)).statusCode
    assert.equal(trashed, 404)
    const t = (await me.call('GET', '/items?view=trash')).json().items.find((x: { id: string }) => x.id === f.id)
    assert.equal((await me.call('DELETE', `/items/${f.id}`, undefined, me.rev(t.revision))).statusCode, 202)
    const dl = await me.call('GET', `/items/${copy.id}/versions/${copy.versionId}/content`)
    assert.equal(dl.statusCode, 200)
    assert.equal(dl.body, 'first plan')
  })
})
