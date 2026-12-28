import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { expireUploads } from '../src/routes/uploads.ts'
import { setup, type MemoryStore } from './helpers.ts'

const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex')
let t: Awaited<ReturnType<typeof setup<MemoryStore>>>
before(async () => {
  t = await setup({ partSize: 1024, defaultQuotaBytes: 10_000 })
})
after(() => t.close())

function as(person: string) {
  let scope = ''
  const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH', url: string, payload?: unknown, extra: Record<string, string> = {}) =>
    t.app.inject({ method, url, payload: payload as never, headers: { 'x-dev-person': person, 'idempotency-key': randomUUID(), ...extra } })
  const api = {
    req,
    async scope() {
      if (!scope) scope = ((await req('GET', '/v1/scopes')).json() as { id: string }[])[0]!.id
      return scope
    },
    async folder(name: string) {
      return (await req('POST', `/v1/scopes/${await api.scope()}/folders`, { name, parentId: null })).json()
    },
    async file(name: string, text: string) {
      const s = await api.scope()
      const data = Buffer.from(text)
      const up = (await req('POST', `/v1/scopes/${s}/uploads`, { name, parentId: null, bytes: data.length })).json()
      await req('PUT', `/v1/scopes/${s}/uploads/${up.id}/parts/1`, data, { 'content-type': 'application/octet-stream', 'x-part-sha256': sha(data) })
      const done = (await req('POST', `/v1/scopes/${s}/uploads/${up.id}/complete`, { parts: [{ index: 1, bytes: data.length, sha256: sha(data) }] })).json()
      return (await req('GET', `/v1/scopes/${s}/items/${done.fileId}`)).json()
    },
  }
  return api
}
const anon = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown, headers: Record<string, string> = {}) =>
  t.app.inject({ method, url, payload: payload as never, headers })

describe('collections', () => {
  test('publish a set of versions as a gallery anyone can open', async () => {
    const me = as('curator')
    const a = await me.file('a.jpg', 'aaa')
    const b = await me.file('b.txt', 'bbb')
    const s = await me.scope()
    const id = randomUUID()
    const ed = { title: 'Coast', description: 'Six files', pins: [{ itemId: a.id, versionId: a.versionId, name: 'Shore.jpg' }] }
    let r = await me.req('PUT', `/v1/scopes/${s}/collections/${id}`, { draft: ed })
    assert.equal(r.statusCode, 200, r.body)
    assert.equal(r.json().published, undefined)
    assert.equal((await me.req('PUT', `/v1/scopes/${s}/collections/${id}`, { published: { ...ed, pins: [] } })).statusCode, 400)
    const bad = { ...ed, pins: [...ed.pins, { itemId: b.id, versionId: a.versionId, name: 'x' }] }
    assert.equal((await me.req('PUT', `/v1/scopes/${s}/collections/${id}`, { published: bad })).statusCode, 400)

    r = await me.req('PUT', `/v1/scopes/${s}/collections/${id}`, { published: ed })
    const token = r.json().published.token
    assert.ok(token)
    const g = await anon('GET', `/v1/links/gallery/${token}`)
    assert.equal(g.statusCode, 200, g.body)
    assert.deepEqual(g.json().files.map((f: { name: string }) => f.name), ['Shore.jpg'])
    assert.equal((await anon('GET', `/v1/links/gallery/${token}/files/${a.versionId}`)).body, 'aaa')
    assert.equal((await anon('GET', `/v1/links/gallery/${token}/files/${b.versionId}`)).statusCode, 404)

    // Republishing keeps the address; withdrawing ends it.
    r = await me.req('PUT', `/v1/scopes/${s}/collections/${id}`, { published: { ...ed, title: 'Coast 2' } })
    assert.equal(r.json().published.token, token)
    assert.equal((await me.req('GET', `/v1/scopes/${s}/collections`)).json().items.length, 1)
    await me.req('PUT', `/v1/scopes/${s}/collections/${id}`, { draft: ed, published: null })
    assert.equal((await anon('GET', `/v1/links/gallery/${token}`)).statusCode, 404)
    assert.equal((await me.req('DELETE', `/v1/scopes/${s}/collections/${id}`)).statusCode, 204)
  })
})

describe('file requests', () => {
  test('anyone with the link adds files to the folder until it closes', async () => {
    const me = as('requester')
    const s = await me.scope()
    const folder = await me.folder('Submissions')
    const id = randomUUID()
    const expiresAt = new Date(Date.now() + 7 * 86400000).toISOString()
    let r = await me.req('PUT', `/v1/scopes/${s}/requests/${id}`, { title: 'Photos please', folderId: folder.id, expiresAt })
    assert.equal(r.statusCode, 200, r.body)
    const token = r.json().token
    assert.equal((await anon('GET', `/v1/links/drop/${token}`)).json().title, 'Photos please')

    const send = (name: string, data: string, key?: string) =>
      anon('POST', `/v1/links/drop/${token}/files`, Buffer.from(data), {
        'content-type': 'application/octet-stream',
        'x-file-name': encodeURIComponent(name),
        ...(key ? { 'idempotency-key': key } : {}),
      })
    assert.equal((await send('photo.jpg', 'jpeg bytes')).statusCode, 201)
    assert.equal((await send('photo.jpg', 'again')).json().name, 'photo (1).jpg')
    assert.equal((await send('virus.exe', 'x')).statusCode, 415)
    const listed = (await me.req('GET', `/v1/scopes/${s}/items?parentId=${folder.id}`)).json().items.map((x: { name: string }) => x.name)
    assert.deepEqual(listed.sort(), ['photo (1).jpg', 'photo.jpg'])
    assert.equal((await me.req('GET', `/v1/scopes/${s}/requests`)).json().items[0].received, 2)

    // Sending again with the same key, one after another or at once, delivers one file.
    const key = randomUUID()
    const used = async () => (await me.req('GET', `/v1/scopes/${s}/usage`)).json().usedBytes
    const before = await used()
    const stored = t.store.keys().length
    for (const sent of [await send('retry.jpg', '12345', key), ...(await Promise.all([1, 2, 3].map(() => send('retry.jpg', '12345', key))))]) {
      assert.equal(sent.statusCode, 201, sent.body)
      assert.equal(sent.json().name, 'retry.jpg')
    }
    assert.equal(await used(), before + 5)
    assert.equal(t.store.keys().length, stored + 1)
    assert.equal((await me.req('GET', `/v1/scopes/${s}/requests`)).json().items[0].received, 3)
    assert.equal((await send('retry.jpg', 'other', key)).json().code, 'idempotency_key_reused')
    assert.equal(t.store.keys().length, stored + 1)

    // Closing ends the link for good.
    r = await me.req('PUT', `/v1/scopes/${s}/requests/${id}`, { title: 'Photos please', folderId: folder.id, expiresAt, open: false })
    assert.equal(r.json().token, undefined)
    assert.equal((await send('late.jpg', 'x')).statusCode, 404)
    assert.equal((await me.req('PUT', `/v1/scopes/${s}/requests/${id}`, { title: 'Again', folderId: folder.id, expiresAt })).statusCode, 400)
    // Removing the request leaves the received files where they are.
    assert.equal((await me.req('DELETE', `/v1/scopes/${s}/requests/${id}`)).statusCode, 204)
    assert.deepEqual((await me.req('GET', `/v1/scopes/${s}/requests`)).json().items, [])
    assert.equal((await me.req('GET', `/v1/scopes/${s}/items?parentId=${folder.id}`)).json().items.length, 3)
  })

  test('a large file arrives in parts, carries on after a break, and only through its own request', async () => {
    const me = as('large-files')
    const s = await me.scope()
    const folder = await me.folder('Large')
    const expiresAt = new Date(Date.now() + 86400000).toISOString()
    const ask = async (id = randomUUID(), open = true) =>
      (await me.req('PUT', `/v1/scopes/${s}/requests/${id}`, { title: 'Send', folderId: folder.id, expiresAt, open })).json()
    const [one, two] = [await ask(), await ask()]
    const at = `/v1/links/drop/${one.token}/uploads`
    const start = (name: string, bytes: number, more = {}, key = randomUUID()) =>
      anon('POST', at, { name, parentId: null, bytes, ...more }, { 'idempotency-key': key })
    const quota = async () =>
      (await t.db.query<{ reserved_bytes: number; committed_bytes: number }>('SELECT reserved_bytes, committed_bytes FROM quota WHERE scope_id = $1', [s])).rows[0]!

    const data = Buffer.alloc(2500, 'x')
    const pieces = [0, 1, 2].map((i) => data.subarray(i * 1024, (i + 1) * 1024))
    const put = (id: string, i: number, base = at) =>
      anon('PUT', `${base}/${id}/parts/${i + 1}`, pieces[i], { 'content-type': 'application/octet-stream', 'x-part-sha256': sha(pieces[i]!) })
    const key = randomUUID()
    const up = (await start('film.mov', data.length, {}, key)).json()
    assert.equal(up.partCount, 3)
    assert.equal((await start('film.mov', data.length, {}, key)).json().id, up.id, 'a lost answer starts nothing twice')
    assert.equal((await put(up.id, 0)).statusCode, 200)
    // After the break the sender asks what arrived, and sends the rest.
    assert.deepEqual((await anon('GET', `${at}/${up.id}`)).json().parts.map((p: { index: number }) => p.index), [1])

    // Nobody reaches it another way: not through another request, nor as the owner's own upload.
    const other = `/v1/links/drop/${two.token}/uploads`
    assert.equal((await anon('GET', `${other}/${up.id}`)).statusCode, 404)
    assert.equal((await put(up.id, 1, other)).statusCode, 404)
    assert.equal((await me.req('GET', `/v1/scopes/${s}/uploads/${up.id}`)).statusCode, 404)
    const own = (await me.req('POST', `/v1/scopes/${s}/uploads`, { name: 'mine.txt', parentId: null, bytes: 5 })).json()
    assert.equal((await anon('GET', `${at}/${own.id}`)).statusCode, 404)
    assert.equal((await anon('DELETE', `${at}/${own.id}`)).statusCode, 404)
    await me.req('DELETE', `/v1/scopes/${s}/uploads/${own.id}`)

    await put(up.id, 1)
    await put(up.id, 2)
    const seal = { parts: pieces.map((p, i) => ({ index: i + 1, bytes: p.length, sha256: sha(p) })), sha256: sha(data) }
    const finish = (id: string) => anon('POST', `${at}/${id}/complete`, seal)
    assert.equal((await finish(up.id)).statusCode, 202)
    assert.equal((await finish(up.id)).statusCode, 200, 'asked again after a lost answer')
    const again = (await start('film.mov', data.length)).json()
    for (const i of [0, 1, 2]) await put(again.id, i)
    assert.equal((await finish(again.id)).json().stage, 'ready')
    const listed = async () => (await me.req('GET', `/v1/scopes/${s}/items?parentId=${folder.id}`)).json().items.map((x: { name: string }) => x.name).sort()
    assert.deepEqual(await listed(), ['film (1).mov', 'film.mov'])
    assert.equal((await me.req('GET', `/v1/scopes/${s}/requests`)).json().items.find((r: { id: string }) => r.id === one.id).received, 2)
    assert.deepEqual({ ...(await quota()) }, { reserved_bytes: 0, committed_bytes: 5000 })

    // New files in the request's folder only, of the types it takes, within the owner's space.
    const file = (await me.req('GET', `/v1/scopes/${s}/items?parentId=${folder.id}`)).json().items[0]
    assert.equal((await anon('POST', at, { fileId: file.id, expectedRevision: 1, bytes: 5 }, { 'idempotency-key': randomUUID() })).statusCode, 400)
    assert.equal((await start('a.txt', 5, { parentId: folder.id })).statusCode, 400)
    for (const name of ['a.exe', 'a.html', 'a.svg', 'a.docm', 'a.doc', 'zip']) assert.equal((await start(name, 5)).statusCode, 415, name)
    assert.equal((await start('a.zip', 9000)).json().code, 'quota_exceeded')

    // Closing the request ends what is on its way and gives the space back.
    const late = (await start('late.zip', 2500)).json()
    assert.equal(Number((await quota()).reserved_bytes), 2500)
    await expireUploads(t.db, t.store)
    assert.equal(Number((await quota()).reserved_bytes), 2500, 'still open')
    await ask(one.id, false)
    assert.equal((await put(late.id, 0)).json().code, 'request_closed')
    await expireUploads(t.db, t.store)
    assert.equal(Number((await quota()).reserved_bytes), 0)
  })
})
