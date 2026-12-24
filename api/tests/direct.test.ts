// Uploads and downloads that skip the API, against a real S3-compatible server that checks
// signatures and body digests (CI runs Versity's gateway), through the storage-edge worker.
import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { CreateBucketCommand, ListMultipartUploadsCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3'
import { apiClient } from '../../lib/api.ts'
import { expireUploads } from '../src/routes/uploads.ts'
import { s3Store } from '../src/s3.ts'
import { diskStore, type BlobStore } from '../src/storage.ts'
import { setup } from './helpers.ts'

const endpoint = process.env.TEST_S3_ENDPOINT
const MIB = 1024 * 1024
const PART = 5 * MIB
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')

describe('straight to storage', { skip: !endpoint && 'set TEST_S3_ENDPOINT' }, () => {
  const creds = { accessKeyId: 'test', secretAccessKey: 'testsecret' }
  const bucket = `donloft-direct-${randomUUID().slice(0, 8)}`
  const raw = new S3Client({ region: 'us-east-1', endpoint, forcePathStyle: true, credentials: creds })
  type Edge = { url: string; seen: string[]; close(): void }
  let edge: Edge
  let store: BlobStore
  let t: Awaited<ReturnType<typeof setup<BlobStore>>>
  let base = ''
  const apiSaw: string[] = []

  before(async () => {
    await raw.send(new CreateBucketCommand({ Bucket: bucket }))
    // Built at run time: the harness is plain JavaScript outside this package.
    const harness = new URL('../../tests/e2e/storage-edge.mjs', import.meta.url).href
    const { startStorageEdge } = (await import(harness)) as { startStorageEdge(env: object): Promise<Edge> }
    edge = await startStorageEdge({ STORAGE_ENDPOINT: endpoint, BUCKET: bucket })
    store = s3Store({ account: 'direct', bucket, region: 'us-east-1', endpoint, forcePathStyle: true, publicEndpoint: edge.url, ...creds })
    t = await setup<BlobStore>({ partSize: PART, rateLimitPerPerson: 0, rateLimitPerIp: 0 }, store)
    t.app.server.on('request', (req) => apiSaw.push(`${req.method} ${req.url}`))
    await t.app.listen({ port: 0, host: '127.0.0.1' })
    base = `http://127.0.0.1:${(t.app.server.address() as AddressInfo).port}`
  })
  after(async () => {
    edge?.close()
    await t?.close()
  })

  const objects = async (prefix = '') =>
    ((await raw.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix }))).Contents ?? []).map((o) => o.Key!)
  const openMultiparts = async (scope: string) =>
    ((await raw.send(new ListMultipartUploadsCommand({ Bucket: bucket }))).Uploads ?? []).filter((u) => u.Key!.includes(scope)).length
  async function person(name: string, f?: typeof fetch) {
    const api = apiClient({ base, person: name, ...(f ? { fetch: f } : {}) })
    return { api, s: (await api.scopes())[0]!.id }
  }
  const call = async (name: string, method: string, path: string, body?: object) =>
    fetch(`${base}/v1${path}`, {
      method,
      headers: { 'X-Dev-Person': name, 'Idempotency-Key': randomUUID(), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
  async function begin(name: string, s: string, file: string, bytes: number) {
    const r = await call(name, 'POST', `/scopes/${s}/uploads`, { name: file, parentId: null, bytes })
    assert.equal(r.status, 201)
    return (await r.json()) as { id: string; fileId: string; direct?: boolean }
  }
  const address = (name: string, s: string, id: string, n: number, sha256: string) =>
    call(name, 'POST', `/scopes/${s}/uploads/${id}/parts/${n}/address`, { sha256 })
  type Address = { url: string; headers: Record<string, string> }
  const put = (a: Address, body: Uint8Array) => fetch(a.url, { method: 'PUT', headers: a.headers, body: body as BodyInit })

  test('a large file goes up and down without its bytes passing through the API', async () => {
    const { api, s } = await person('direct')
    const data = randomBytes(2 * PART + 1234)
    apiSaw.length = 0
    edge.seen.length = 0
    const done = await api.upload(s, new Blob([data]), { name: 'film.mp4', parentId: null })
    assert.equal(done.stage, 'ready')
    const got = await api.download(s, done.fileId, done.versionId!)
    assert.equal(sha(new Uint8Array(await got.arrayBuffer())), sha(data))
    assert.equal(got.type, 'video/mp4')
    assert.deepEqual(apiSaw.filter((x) => x.startsWith('PUT') || x.endsWith('/content')), [])
    // Three parts up, one file down: nothing read back in between.
    assert.deepEqual(edge.seen.map((x) => x.split(' ')[0]), ['PUT', 'PUT', 'PUT', 'GET'])
    assert.equal((await objects(`content/${s}`)).length, 1)
    assert.deepEqual(await objects('staging/'), [])
    assert.equal(await openMultiparts(s), 0)
    const row = await t.db.query<{ sha256: Uint8Array; digest_basis: string }>(
      `SELECT c.sha256, c.digest_basis FROM content c JOIN file_version v ON v.scope_id = c.scope_id AND v.content_id = c.id WHERE v.id = $1`,
      [done.versionId],
    )
    assert.equal(Buffer.from(row.rows[0]!.sha256).toString('hex'), sha(data))
    assert.equal(row.rows[0]!.digest_basis, 'parts')
  })

  test('a small file is one plain object, and an empty file still works', async () => {
    const { api, s } = await person('small')
    const done = await api.upload(s, new Blob(['hello']), { name: 'a.txt', parentId: null })
    assert.equal(await (await api.download(s, done.fileId, done.versionId!)).text(), 'hello')
    const empty = await api.upload(s, new Blob([]), { name: 'empty.txt', parentId: null })
    assert.equal((await api.download(s, empty.fileId, empty.versionId!)).size, 0)
  })

  test('the storage refuses other bytes, another length and an altered signature', async () => {
    const { s } = await person('strict')
    const good = randomBytes(2000)
    const up = await begin('strict', s, 'x.bin', good.length)
    assert.equal(up.direct, true)
    const a = (await (await address('strict', s, up.id, 1, sha(good))).json()) as Address
    assert.ok(a.url.startsWith(edge.url), 'only the DonLoft address is handed out')
    assert.ok(!JSON.stringify(a).includes(new URL(endpoint!).host))
    assert.equal((await put(a, randomBytes(2000))).ok, false, 'other bytes')
    assert.equal((await put(a, Buffer.concat([good, good]))).ok, false, 'another length')
    assert.equal((await put({ ...a, headers: { ...a.headers, 'x-amz-content-sha256': sha(randomBytes(5)) } }, good)).ok, false)
    assert.equal((await fetch(a.url)).status, 403, 'an unsigned read is refused')
    const other = await address('strict', s, up.id, 1, sha(randomBytes(9)))
    assert.equal(other.status, 409, 'a part keeps the digest it was claimed with')
    // Claiming is not sending: finishing now is refused.
    const seal = { parts: [{ index: 1, bytes: good.length, sha256: sha(good) }] }
    assert.equal((await call('strict', 'POST', `/scopes/${s}/uploads/${up.id}/complete`, seal)).status, 409)
    assert.equal((await put(a, good)).ok, true)
    assert.equal((await call('strict', 'POST', `/scopes/${s}/uploads/${up.id}/complete`, seal)).status, 202)
  })

  test('an interrupted upload lists the parts that arrived and finishes without a whole-file digest', async () => {
    const { api, s } = await person('resume')
    const data = randomBytes(PART + 10)
    const parts = [data.subarray(0, PART), data.subarray(PART)]
    const up = await begin('resume', s, 'r.bin', data.length)
    const send = async (n: number) =>
      put((await (await address('resume', s, up.id, n, sha(parts[n - 1]!))).json()) as Address, parts[n - 1]!)
    assert.ok((await send(2)).ok)
    await address('resume', s, up.id, 1, sha(parts[0]!)) // claimed, never sent
    const mid = (await (await call('resume', 'GET', `/scopes/${s}/uploads/${up.id}`)).json()) as { parts: { index: number }[] }
    assert.deepEqual(mid.parts.map((p) => p.index), [2])
    assert.ok((await send(1)).ok)
    const seal = { parts: parts.map((p, i) => ({ index: i + 1, bytes: p.length, sha256: sha(p) })) }
    const r = await call('resume', 'POST', `/scopes/${s}/uploads/${up.id}/complete`, seal)
    assert.equal(r.status, 202)
    const item = await api.item(s, up.fileId)
    const [v] = await api.versions(s, item.id)
    assert.equal(v!.sha256, sha(data))
  })

  test('a network that blocks the storage address falls back to the API, still without staging copies', async () => {
    const blocked: typeof fetch = (url, init) =>
      String(url).startsWith(edge.url) ? Promise.reject(new TypeError('blocked')) : fetch(url, init)
    // Another base name, so this does not mark the shared one as blocked.
    const own = base.replace('127.0.0.1', 'localhost')
    const api = apiClient({ base: own, person: 'blocked', fetch: blocked })
    const s = (await api.scopes())[0]!.id
    const data = randomBytes(PART + 77)
    const done = await api.upload(s, new Blob([data]), { name: 'b.bin', parentId: null })
    assert.equal(done.stage, 'ready')
    assert.equal(sha(new Uint8Array(await (await api.download(s, done.fileId, done.versionId!)).arrayBuffer())), sha(data))
    assert.deepEqual(await objects('staging/'), [])
  })

  test('cancelling clears the storage, and a late write is swept after its address lapses', async () => {
    const { s } = await person('cancel')
    const data = randomBytes(100)
    const up = await begin('cancel', s, 'c.bin', data.length)
    const a = (await (await address('cancel', s, up.id, 1, sha(data))).json()) as Address
    assert.equal((await call('cancel', 'DELETE', `/scopes/${s}/uploads/${up.id}`)).status, 204)
    assert.ok((await put(a, data)).ok, 'the address still works for a while')
    assert.equal((await objects(`content/${s}`)).length, 1)
    await expireUploads(t.db, store)
    assert.equal((await objects(`content/${s}`)).length, 1, 'not before every address has lapsed')
    await expireUploads(t.db, store, new Date(Date.now() + 21 * 60_000))
    assert.deepEqual(await objects(`content/${s}`), [])

    const big = await begin('cancel', s, 'big.bin', PART + 1)
    const first = randomBytes(PART)
    assert.ok((await put((await (await address('cancel', s, big.id, 1, sha(first))).json()) as Address, first)).ok)
    assert.equal(await openMultiparts(s), 1)
    await call('cancel', 'DELETE', `/scopes/${s}/uploads/${big.id}`)
    assert.equal(await openMultiparts(s), 0)
  })

  test('addresses follow the same permission checks as the file', async () => {
    const { api, s } = await person('owner')
    const friend = await person('friend')
    const done = await api.upload(s, new Blob(['shared bytes']), { name: 's.txt', parentId: null })
    const item = await api.item(s, done.fileId)
    const grant = await api.share(s, item, 'friend')
    edge.seen.length = 0
    assert.equal(await (await friend.api.downloadShared(grant.id, crypto.randomUUID())).text(), 'shared bytes')
    assert.equal(edge.seen.length, 1)
    assert.equal((await call('friend', 'GET', `/scopes/${s}/items/${done.fileId}/versions/${done.versionId}/content?address=1`)).status, 404)
    await api.revoke(s, done.fileId, grant.id)
    assert.equal((await call('friend', 'GET', `/shared/${grant.id}/content?address=1`)).status, 404)
  })

  test('files saved on disk before the switch stay readable and can be deleted', async () => {
    const disk = diskStore(await mkdtemp(join(tmpdir(), 'donloft-old-')), 'local-disk')
    const old = await setup<BlobStore>({ partSize: PART }, disk)
    await old.app.listen({ port: 0, host: '127.0.0.1' })
    const api = apiClient({ base: `http://127.0.0.1:${(old.app.server.address() as AddressInfo).port}`, person: 'p' })
    const s = (await api.scopes())[0]!.id
    const done = await api.upload(s, new Blob(['from disk']), { name: 'old.txt', parentId: null })
    // The server restarts with the bucket set. Same database, new store.
    Object.assign(disk, { ...store, older: [diskCopy(disk)] })
    assert.equal(await (await api.download(s, done.fileId, done.versionId!)).text(), 'from disk')
    const next = await api.upload(s, new Blob(['to bucket']), { name: 'new.txt', parentId: null })
    assert.equal(await (await api.download(s, next.fileId, next.versionId!)).text(), 'to bucket')
    assert.equal((await objects(`content/${s}`)).length, 1)
    for (const id of [done.fileId, next.fileId]) await api.purge(s, await api.trash(s, await api.item(s, id)))
    assert.deepEqual(await objects(`content/${s}`), [])
    await old.close()
  })
})
/** The store as it was, before the test swaps the shared object for the bucket. */
const diskCopy = (s: BlobStore): BlobStore => ({ ...s })
