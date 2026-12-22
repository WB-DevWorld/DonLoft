import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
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
const anon = (method: 'GET' | 'POST', url: string, payload?: Buffer, headers: Record<string, string> = {}) =>
  t.app.inject({ method, url, payload, headers })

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
    assert.equal((await me.req('GET', `/v1/scopes/${s}/items?parentId=${folder.id}`)).json().items.length, 2)
  })
})
