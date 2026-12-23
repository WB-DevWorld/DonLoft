import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { setup } from './helpers.ts'

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')
let t: Awaited<ReturnType<typeof setup>>
before(async () => {
  t = await setup({ partSize: 1024, defaultQuotaBytes: 10_000 })
})
after(() => t.close())

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE'
const call = (person: string | null, method: Method, url: string, payload?: unknown, extra: Record<string, string> = {}) =>
  t.app.inject({
    method,
    url,
    payload: payload as never,
    headers: { ...(person ? { 'x-dev-person': person } : {}), 'idempotency-key': randomUUID(), ...extra },
  })
async function upload(person: string, scope: string, target: object, text: string) {
  const data = Buffer.from(text)
  const up = (await call(person, 'POST', `/v1/scopes/${scope}/uploads`, { ...target, bytes: data.length })).json()
  await call(person, 'PUT', `/v1/scopes/${scope}/uploads/${up.id}/parts/1`, data, {
    'content-type': 'application/octet-stream',
    'x-part-sha256': sha(data),
  })
  await call(person, 'POST', `/v1/scopes/${scope}/uploads/${up.id}/complete`, {
    parts: [{ index: 1, bytes: data.length, sha256: sha(data) }],
  })
  return (await call(person, 'GET', `/v1/scopes/${scope}/items/${up.fileId}`)).json()
}
const scopeOf = async (person: string) => (await call(person, 'GET', '/v1/scopes')).json()[0].id as string
const etag = (n: number) => ({ 'if-match': `"${n}"` })

describe('about a version', () => {
  test('is saved, checked and cleared by the owner only', async () => {
    const s = await scopeOf('about-a')
    const f = await upload('about-a', s, { name: 'braids.jpg', parentId: null }, 'v1')
    const url = `/v1/scopes/${s}/items/${f.id}/versions/${f.versionId}/about`
    const put = (body: unknown, person = 'about-a') => call(person, 'PUT', url, body)

    let r = await put({ origin: 'ai', description: '  Knotless braids\r\nin a bun\u0000 ', credit: ' ' })
    assert.equal(r.statusCode, 200, r.body)
    assert.deepEqual(r.json().about, { origin: 'ai', description: 'Knotless braids\nin a bun' })

    // A licence or a gift needs a name to credit, and nothing is saved without it.
    assert.equal((await put({ origin: 'creator' })).json().code, 'credit_required')
    assert.equal((await put({ origin: 'licensed', credit: 'Ama' })).json().code, 'licence_required')
    assert.equal((await put({ origin: 'stolen' })).statusCode, 400)
    assert.equal((await put({ prompt: 'secret' })).statusCode, 400)
    assert.equal((await put({ transcript: 'x'.repeat(16_001) })).statusCode, 400)
    const versions = async () => (await call('about-a', 'GET', `/v1/scopes/${s}/items/${f.id}/versions`)).json().items
    assert.equal((await versions())[0].about.origin, 'ai')

    // Someone else cannot tell that the file exists.
    await scopeOf('about-b')
    assert.equal((await put({ origin: 'own' }, 'about-b')).statusCode, 404)

    r = await put({})
    assert.equal(r.statusCode, 200, r.body)
    assert.equal('about' in r.json(), false)
    assert.equal('about' in (await versions())[0], false)
  })

  test('stays with its contents: not on a new upload, but on a copy, a restore and an export', async () => {
    const s = await scopeOf('about-c')
    const f = await upload('about-c', s, { name: 'talk.mp3', parentId: null }, 'v1')
    const about = { origin: 'creator', credit: 'Ama Mensah', transcript: 'Hello Accra' }
    await call('about-c', 'PUT', `/v1/scopes/${s}/items/${f.id}/versions/${f.versionId}/about`, about)

    const copy = (await call('about-c', 'POST', `/v1/scopes/${s}/items/${f.id}/copy`, { parentId: null, name: 'copy.mp3' })).json()
    const v2 = await upload('about-c', s, { fileId: f.id, expectedRevision: f.revision }, 'v2')
    const list = async (id: string) =>
      (await call('about-c', 'GET', `/v1/scopes/${s}/items/${id}/versions`)).json().items as { id: string; about?: object }[]
    assert.deepEqual((await list(copy.id)).map((v) => v.about), [about])
    assert.deepEqual((await list(f.id)).map((v) => v.about), [undefined, about])

    const back = await call('about-c', 'POST', `/v1/scopes/${s}/items/${f.id}/versions/${f.versionId}/restore`, undefined, etag(v2.revision))
    assert.equal(back.statusCode, 201, back.body)
    assert.deepEqual(back.json().about, about)

    // The copy has its own: changing it leaves the original alone.
    await call('about-c', 'PUT', `/v1/scopes/${s}/items/${copy.id}/versions/${copy.versionId}/about`, { origin: 'own' })
    assert.deepEqual((await list(f.id))[0]!.about, about)

    const out = (await call('about-c', 'GET', `/v1/scopes/${s}/export`)).json().items as { id: string; versions: { about?: object }[] }[]
    assert.deepEqual(out.find((x) => x.id === f.id)!.versions.map((v) => v.about), [about, undefined, about])
  })

  test('reaches everyone the version is shared with, and goes when the file is deleted', async () => {
    const s = await scopeOf('about-d')
    await scopeOf('about-e')
    const f = await upload('about-d', s, { name: 'sea.jpg', parentId: null }, 'v1')
    const about = { origin: 'ai', description: 'A quiet beach' }
    await call('about-d', 'PUT', `/v1/scopes/${s}/items/${f.id}/versions/${f.versionId}/about`, about)

    const page = (await call('about-d', 'PUT', `/v1/scopes/${s}/items/${f.id}/publication`, { versionId: f.versionId })).json()
    assert.deepEqual((await call(null, 'GET', `/v1/links/${page.id}`)).json().version.about, about)

    const pins = [{ itemId: f.id, versionId: f.versionId, name: 'sea.jpg' }]
    const c = randomUUID()
    const col = await call('about-d', 'PUT', `/v1/scopes/${s}/collections/${c}`, {
      draft: null,
      published: { title: 'Sea', description: '', pins },
    })
    assert.equal(col.statusCode, 200, col.body)
    const gallery = (await call(null, 'GET', `/v1/links/gallery/${col.json().published.token}`)).json()
    assert.deepEqual(gallery.files[0].about, about)

    const who = (await call('about-e', 'GET', '/v1/me')).json().principalId
    const now = (await call('about-d', 'GET', `/v1/scopes/${s}/items/${f.id}`)).json()
    const g = await call(
      'about-d',
      'POST',
      `/v1/scopes/${s}/items/${f.id}/grants`,
      { principalId: who, versionId: f.versionId, role: 'downloader' },
      etag(now.revision),
    )
    assert.equal(g.statusCode, 201, g.body)
    assert.deepEqual((await call('about-e', 'GET', '/v1/shared')).json().items[0].about, about)

    const gone = (await call('about-d', 'POST', `/v1/scopes/${s}/items/${f.id}/trash`, undefined, etag(now.revision))).json()
    assert.equal((await call('about-d', 'DELETE', `/v1/scopes/${s}/items/${f.id}`, undefined, etag(gone.revision))).statusCode, 202)
    assert.equal((await t.db.query('SELECT 1 FROM version_about WHERE scope_id = $1', [s])).rowCount, 0)
  })
})
