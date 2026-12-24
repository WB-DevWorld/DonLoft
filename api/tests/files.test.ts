import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { expireUploads, partLength, VERIFY_GRACE_MS } from '../src/routes/uploads.ts'
import { parseRange } from '../src/routes/versions.ts'
import { setup, type MemoryStore } from './helpers.ts'

const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex')

let t: Awaited<ReturnType<typeof setup<MemoryStore>>>
before(async () => {
  // Tiny parts and allowance so the rules are easy to exercise.
  t = await setup({ partSize: 8, defaultQuotaBytes: 64 })
})
after(() => t.close())

function client(person: string) {
  const headers = (extra: Record<string, string> = {}) => ({ 'x-dev-person': person, ...extra })
  const send = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown, extra: Record<string, string> = {}) =>
    t.app.inject({ method, url, payload: payload as never, headers: headers(extra) })
  let scope = ''
  const api = {
    async scope() {
      if (!scope) scope = ((await send('GET', '/v1/scopes')).json() as { id: string }[])[0]!.id
      return scope
    },
    send,
    async start(intent: object, key: string = randomUUID()) {
      return send('POST', `/v1/scopes/${await api.scope()}/uploads`, intent, { 'idempotency-key': key })
    },
    async part(uploadId: string, index: number, bytes: Buffer, digest = sha(bytes)) {
      return send('PUT', `/v1/scopes/${await api.scope()}/uploads/${uploadId}/parts/${index}`, bytes, {
        'content-type': 'application/octet-stream',
        'x-part-sha256': digest,
      })
    },
    async seal(uploadId: string, parts: { index: number; bytes: number; sha256: string }[], extra: object = {}) {
      return send('POST', `/v1/scopes/${await api.scope()}/uploads/${uploadId}/complete`, { parts, ...extra }, {
        'idempotency-key': randomUUID(),
      })
    },
    /** Upload a whole file in 8-byte parts and return the finished upload. */
    async upload(name: string, data: Buffer, parentId: string | null = null) {
      const s = await api.start({ name, parentId, bytes: data.length, sha256: sha(data) })
      assert.equal(s.statusCode, 201, s.body)
      return api.finish(s.json().id, data)
    },
    async finish(uploadId: string, data: Buffer) {
      const parts = []
      for (let i = 0; i * 8 < data.length; i++) {
        const chunk = data.subarray(i * 8, i * 8 + 8)
        const r = await api.part(uploadId, i + 1, chunk)
        assert.equal(r.statusCode, 200, r.body)
        parts.push(r.json())
      }
      return api.seal(uploadId, parts)
    },
    async usage() {
      return (await send('GET', `/v1/scopes/${await api.scope()}/usage`)).json()
    },
    async download(fileId: string, versionId: string, range?: string) {
      return send('GET', `/v1/scopes/${await api.scope()}/items/${fileId}/versions/${versionId}/content`, undefined, range ? { range } : {})
    },
  }
  return api
}

describe('helpers', () => {
  test('part lengths: full parts and a short final part', () => {
    const u = { declared_bytes: 20, part_size: 8, part_count: 3 }
    assert.deepEqual([0, 1, 2, 3, 4].map((n) => partLength(u, n)), [null, 8, 8, 4, null])
  })
  test('byte ranges', () => {
    assert.deepEqual(parseRange('bytes=2-5', 10), { start: 2, end: 5 })
    assert.deepEqual(parseRange('bytes=7-', 10), { start: 7, end: 9 })
    assert.deepEqual(parseRange('bytes=-3', 10), { start: 7, end: 9 })
    assert.deepEqual(parseRange('bytes=5-100', 10), { start: 5, end: 9 })
    assert.equal(parseRange('bytes=10-', 10), 'unsatisfiable')
    assert.equal(parseRange('bytes=0-1,4-5', 10), null)
    assert.equal(parseRange(undefined, 10), null)
  })
})

describe('one file end to end', () => {
  test('upload in parts, verify, list, download whole and in ranges', async () => {
    const me = client('journey')
    const data = Buffer.from('DonLoft keeps files!') // 20 bytes: parts of 8, 8 and 4
    const start = await me.start({ name: 'notes.txt', parentId: null, bytes: data.length, sha256: sha(data) })
    assert.equal(start.statusCode, 201)
    const up = start.json()
    assert.equal(up.partCount, 3)
    assert.equal(up.stage, 'created')
    assert.deepEqual(await me.usage().then((u) => [u.usedBytes, u.reservedBytes]), [0, 20])

    // Parts can arrive in any order, and resending identical bytes is harmless.
    const p3 = (await me.part(up.id, 3, data.subarray(16))).json()
    const p1 = (await me.part(up.id, 1, data.subarray(0, 8))).json()
    assert.equal((await me.part(up.id, 1, data.subarray(0, 8))).statusCode, 200)
    const p2 = (await me.part(up.id, 2, data.subarray(8, 16))).json()
    const midway = (await me.send('GET', `/v1/scopes/${await me.scope()}/uploads/${up.id}`)).json()
    assert.equal(midway.stage, 'uploading')
    assert.equal(midway.parts.length, 3)

    const done = await me.seal(up.id, [p1, p2, p3], { sha256: sha(data) })
    assert.equal(done.statusCode, 202, done.body)
    const ready = done.json()
    assert.equal(ready.stage, 'ready')
    assert.ok(ready.versionId)

    const item = (await me.send('GET', `/v1/scopes/${await me.scope()}/items/${up.fileId}`)).json()
    assert.equal(item.name, 'notes.txt')
    assert.equal(item.kind, 'file')
    assert.equal(item.bytes, 20)
    assert.equal(item.mediaType, 'text/plain')
    assert.equal(item.versionId, ready.versionId)
    assert.ok(item.actions.includes('download'))

    const whole = await me.download(up.fileId, ready.versionId)
    assert.equal(whole.statusCode, 200)
    assert.equal(whole.rawPayload.toString(), data.toString())
    assert.equal(whole.headers.etag, `"${sha(data)}"`)
    assert.equal(whole.headers['content-length'], '20')
    assert.match(String(whole.headers['content-disposition']), /^attachment; filename="notes.txt"/)
    assert.equal(whole.headers['x-content-type-options'], 'nosniff')
    assert.equal(whole.headers['x-robots-tag'], 'noindex, nofollow')

    const part = await me.download(up.fileId, ready.versionId, 'bytes=8-14')
    assert.equal(part.statusCode, 206)
    assert.equal(part.rawPayload.toString(), 'keeps f')
    assert.equal(part.headers['content-range'], 'bytes 8-14/20')
    const tail = await me.download(up.fileId, ready.versionId, 'bytes=-6')
    assert.equal(tail.rawPayload.toString(), 'files!')
    const beyond = await me.download(up.fileId, ready.versionId, 'bytes=20-')
    assert.equal(beyond.statusCode, 416)
    assert.equal(beyond.headers['content-range'], 'bytes */20')

    assert.deepEqual(await me.usage().then((u) => [u.usedBytes, u.reservedBytes]), [20, 0])
    // Staged parts are gone; only the assembled object remains, under an opaque key.
    const keys = t.store.keys().filter((k) => k.includes(up.id))
    assert.deepEqual(keys, [])
    assert.doesNotMatch(JSON.stringify([ready, item]), /staging|content\//)
  })

  test('a new version needs the current revision and keeps the old one readable', async () => {
    const me = client('versions')
    const first = (await me.upload('plan.md', Buffer.from('v1'))).json()
    const fileId = first.fileId
    const stale = await me.start({ fileId, expectedRevision: 2, bytes: 2 })
    assert.equal(stale.statusCode, 412)
    const s = await me.start({ fileId, expectedRevision: 1, bytes: 9 })
    assert.equal(s.statusCode, 201)
    const second = (await me.finish(s.json().id, Buffer.from('version 2'))).json()
    assert.equal(second.stage, 'ready')

    const item = (await me.send('GET', `/v1/scopes/${await me.scope()}/items/${fileId}`)).json()
    assert.equal(item.revision, 2)
    assert.equal(item.versionId, second.versionId)
    const list = (await me.send('GET', `/v1/scopes/${await me.scope()}/items/${fileId}/versions`)).json()
    assert.deepEqual(
      list.items.map((v: { id: string }) => v.id),
      [second.versionId, first.versionId],
    )
    assert.equal(list.items[1].sha256, sha('v1'))
    assert.equal((await me.download(fileId, first.versionId)).rawPayload.toString(), 'v1')
    assert.equal((await me.usage()).usedBytes, 11)
  })

  test('a zero-byte file has no parts', async () => {
    const me = client('empty')
    const s = (await me.start({ name: 'empty.txt', parentId: null, bytes: 0 })).json()
    assert.equal(s.partCount, 0)
    const done = await me.seal(s.id, [])
    assert.equal(done.json().stage, 'ready')
    const r = await me.download(s.fileId, done.json().versionId)
    assert.equal(r.statusCode, 200)
    assert.equal(r.rawPayload.length, 0)
    assert.equal(r.headers.etag, `"${sha('')}"`)
  })

  test('files go into folders and keep sibling names unique', async () => {
    const me = client('foldered')
    const folder = (
      await me.send('POST', `/v1/scopes/${await me.scope()}/folders`, { name: 'Docs', parentId: null }, { 'idempotency-key': 'f' })
    ).json()
    assert.equal((await me.upload('a.pdf', Buffer.from('%PDF'), folder.id)).json().stage, 'ready')
    assert.equal((await me.start({ name: 'A.PDF', parentId: folder.id, bytes: 1 })).statusCode, 409)
    assert.equal((await me.start({ name: 'Docs', parentId: null, bytes: 1 })).statusCode, 409)
    const inside = (await me.send('GET', `/v1/scopes/${await me.scope()}/items?parentId=${folder.id}`)).json()
    assert.deepEqual(
      inside.items.map((x: { name: string; mediaType: string }) => [x.name, x.mediaType]),
      [['a.pdf', 'application/pdf']],
    )
  })
})

describe('integrity', () => {
  test('rejects a part with the wrong digest, length or number', async () => {
    const me = client('integrity')
    const up = (await me.start({ name: 'x.bin', parentId: null, bytes: 12 })).json()
    const eight = Buffer.alloc(8, 1)
    assert.equal((await me.part(up.id, 1, eight, sha('other'))).statusCode, 422)
    assert.equal((await me.part(up.id, 1, Buffer.alloc(7))).statusCode, 400)
    assert.equal((await me.part(up.id, 2, eight)).statusCode, 400, 'final part must be 4 bytes')
    assert.equal((await me.part(up.id, 3, Buffer.alloc(4))).statusCode, 400)
    assert.equal((await me.part(up.id, 1, eight, 'nothex')).statusCode, 400)
    assert.equal((await me.part(up.id, 1, eight)).statusCode, 200)
    const clash = await me.part(up.id, 1, Buffer.alloc(8, 2))
    assert.equal(clash.statusCode, 409)
    assert.equal(clash.json().code, 'part_conflict')
  })

  test('cannot finish until every listed part matches what was received', async () => {
    const me = client('sealing')
    const up = (await me.start({ name: 'y.bin', parentId: null, bytes: 12 })).json()
    const p1 = (await me.part(up.id, 1, Buffer.alloc(8, 1))).json()
    assert.equal((await me.seal(up.id, [p1])).statusCode, 409)
    const p2 = (await me.part(up.id, 2, Buffer.alloc(4, 2))).json()
    assert.equal((await me.seal(up.id, [p2, p1])).statusCode, 409, 'order matters')
    assert.equal((await me.seal(up.id, [p1, { ...p2, sha256: sha('x') }])).statusCode, 409)
  })

  test('a whole-file SHA-256 mismatch rejects the upload and returns the space', async () => {
    const me = client('mismatch')
    const data = Buffer.from('twelve bytes')
    const up = (await me.start({ name: 'z.bin', parentId: null, bytes: 12, sha256: sha('something else') })).json()
    const r = await me.finish(up.id, data)
    assert.equal(r.statusCode, 422)
    const after = (await me.send('GET', `/v1/scopes/${await me.scope()}/uploads/${up.id}`)).json()
    assert.equal(after.stage, 'rejected')
    assert.deepEqual(await me.usage().then((u) => [u.usedBytes, u.reservedBytes]), [0, 0])
    assert.equal((await me.send('GET', `/v1/scopes/${await me.scope()}/items/${up.fileId}`)).statusCode, 404)
    assert.deepEqual(t.store.keys().filter((k) => k.includes(up.id)), [])
  })

  test('a name taken during the upload ends it as a conflict without a file', async () => {
    const me = client('race')
    const up = (await me.start({ name: 'same.txt', parentId: null, bytes: 3 })).json()
    await me.part(up.id, 1, Buffer.from('abc'))
    assert.equal((await me.upload('same.txt', Buffer.from('xyz'))).json().stage, 'ready')
    const r = await me.seal(up.id, [{ index: 1, bytes: 3, sha256: sha('abc') }])
    assert.equal(r.statusCode, 409)
    assert.equal(r.json().stage, 'conflict')
    assert.deepEqual(await me.usage().then((u) => [u.usedBytes, u.reservedBytes]), [3, 0])
  })
})

describe('quota and lifecycle', () => {
  test('reserves space up front and refuses what does not fit', async () => {
    const me = client('quota')
    const a = await me.start({ name: 'a', parentId: null, bytes: 40 })
    assert.equal(a.statusCode, 201)
    const b = await me.start({ name: 'b', parentId: null, bytes: 30 })
    assert.equal(b.statusCode, 413)
    assert.equal(b.json().code, 'quota_exceeded')
    assert.equal((await me.send('DELETE', `/v1/scopes/${await me.scope()}/uploads/${a.json().id}`)).statusCode, 204)
    assert.equal((await me.usage()).reservedBytes, 0)
    assert.equal((await me.start({ name: 'b', parentId: null, bytes: 30 })).statusCode, 201)
  })

  test('aborting twice releases the space once', async () => {
    const me = client('abort')
    const up = (await me.start({ name: 'a', parentId: null, bytes: 10 })).json()
    await me.part(up.id, 1, Buffer.alloc(8))
    const url = `/v1/scopes/${await me.scope()}/uploads/${up.id}`
    assert.equal((await me.send('DELETE', url)).statusCode, 204)
    assert.equal((await me.send('DELETE', url)).statusCode, 204)
    assert.equal((await me.usage()).reservedBytes, 0)
    assert.equal((await me.part(up.id, 2, Buffer.alloc(2))).statusCode, 409)
    assert.deepEqual(t.store.keys().filter((k) => k.includes(up.id)), [])
  })

  test('expired uploads stop accepting parts and return their space', async () => {
    const me = client('expiry')
    const up = (await me.start({ name: 'late', parentId: null, bytes: 10 })).json()
    await me.part(up.id, 1, Buffer.alloc(8))
    const swept = await expireUploads(t.db, t.store, new Date(Date.now() + 2 * 86_400_000))
    assert.ok(swept >= 1)
    const state = (await me.send('GET', `/v1/scopes/${await me.scope()}/uploads/${up.id}`)).json()
    assert.equal(state.stage, 'expired')
    assert.equal((await me.usage()).reservedBytes, 0)
    assert.equal((await me.part(up.id, 2, Buffer.alloc(2))).statusCode, 409)
  })

  test('an upload cut off while verifying is expired after the grace period', async () => {
    const me = client('stuck')
    const up = (await me.start({ name: 'stuck', parentId: null, bytes: 10 })).json()
    await me.part(up.id, 1, Buffer.alloc(8))
    // As if the server stopped while assembling the parts.
    await t.db.query(`UPDATE upload SET stage = 'verifying' WHERE id = $1`, [up.id])
    const deadline = new Date(up.expiresAt).getTime()
    await expireUploads(t.db, t.store, new Date(deadline + 1000))
    const url = `/v1/scopes/${await me.scope()}/uploads/${up.id}`
    assert.equal((await me.send('GET', url)).json().stage, 'verifying')
    await expireUploads(t.db, t.store, new Date(deadline + VERIFY_GRACE_MS + 1000))
    assert.equal((await me.send('GET', url)).json().stage, 'expired')
    assert.equal((await me.usage()).reservedBytes, 0)
  })

  test('retrying the start with the same key returns the same upload', async () => {
    const me = client('idem')
    const intent = { name: 'once', parentId: null, bytes: 5 }
    const one = (await me.start(intent, 'same-key')).json()
    const two = (await me.start(intent, 'same-key')).json()
    assert.equal(one.id, two.id)
    assert.equal((await me.usage()).reservedBytes, 5)
  })

  test('limits the declared size', async () => {
    const me = client('huge')
    const r = await me.start({ name: 'big', parentId: null, bytes: t.config.maxUploadBytes + 1 })
    assert.equal(r.statusCode, 413)
  })
})

describe('privacy', () => {
  test("nobody else can see an upload, a file or its bytes", async () => {
    const owner = client('owner')
    const done = (await owner.upload('secret.txt', Buffer.from('mine'))).json()
    const other = client('stranger')
    const scope = await owner.scope()
    for (const url of [
      `/v1/scopes/${scope}/uploads/${done.id}`,
      `/v1/scopes/${scope}/items/${done.fileId}`,
      `/v1/scopes/${scope}/items/${done.fileId}/versions`,
      `/v1/scopes/${scope}/items/${done.fileId}/versions/${done.versionId}/content`,
    ])
      assert.equal((await other.send('GET', url)).statusCode, 404, url)
  })
})
