// Signed and public media addresses (docs/29-media.md), checked as the media edge checks them.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import sharp from 'sharp'
// @ts-expect-error Plain JavaScript shared with the media edge.
import { sign as edgeSign } from '../../deploy/media-edge/sign.mjs'
import { checkSigned, mediaSecret, signPath, withdraw } from '../src/media-addresses.ts'
import { processMediaJobs, removeOrphanRenditions } from '../src/renditions.ts'
import { removeRetired } from '../src/routes/lifecycle.ts'
import { setup, type MemoryStore } from './helpers.ts'

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')
async function photo(width: number, height: number) {
  const raw = Buffer.alloc(width * height * 3)
  for (let i = 0; i < raw.length; i++) raw[i] = (i * 31 + (i >> 7)) & 255
  return sharp(raw, { raw: { width, height, channels: 3 } }).jpeg({ quality: 80 }).toBuffer()
}

let t: Awaited<ReturnType<typeof setup<MemoryStore>>>
before(async () => {
  t = await setup({ partSize: 1024 * 1024, defaultQuotaBytes: 64 * 1024 * 1024 })
})
after(() => t.close())

async function upload(person: string, name: string, data: Buffer) {
  const headers = { 'x-dev-person': person }
  const p = t.as(person)
  const scope = await p.scope()
  const s = await p.post(`/v1/scopes/${scope}/uploads`, { name, parentId: null, bytes: data.length, sha256: sha(data) })
  assert.equal(s.statusCode, 201, s.body)
  const id = s.json().id
  const part = await t.app.inject({
    method: 'PUT',
    url: `/v1/scopes/${scope}/uploads/${id}/parts/1`,
    headers: { ...headers, 'content-type': 'application/octet-stream', 'x-part-sha256': sha(data) },
    payload: data,
  })
  const done = await p.post(`/v1/scopes/${scope}/uploads/${id}/complete`, { parts: [part.json()] })
  assert.equal(done.statusCode, 202, done.body)
  await processMediaJobs(t.db, t.store)
  return { scope, fileId: done.json().fileId as string, versionId: done.json().versionId as string, headers }
}
const get = (url: string, headers: Record<string, string> = {}) => t.app.inject({ method: 'GET', url, headers })
const links = async (u: Awaited<ReturnType<typeof upload>>) =>
  get(`/v1/scopes/${u.scope}/items/${u.fileId}/versions/${u.versionId}/media-links`, u.headers)

describe('signed addresses', () => {
  test('a viewer gets short signed addresses for every size, readable without signing in', async () => {
    const u = await upload('ama', 'beach.jpg', await photo(1200, 800))
    const r = await links(u)
    assert.equal(r.statusCode, 200, r.body)
    const { sizes, expiresAt } = r.json()
    assert.deepEqual(sizes.map((s: { name: string }) => s.name), ['w360', 'w720', 'w1080', 'w1600'])
    const left = new Date(expiresAt).getTime() - Date.now()
    assert.ok(left > 290_000 && left <= 300_000, 'five minutes')
    const url = sizes[1].url as string
    assert.match(url, /^\/v1\/media\/s\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.webp\?e=\d+&k=donloft\.1&s=[A-Za-z0-9_-]{43}$/)

    const img = await get(url)
    assert.equal(img.statusCode, 200)
    assert.equal(img.headers['content-type'], 'image/webp')
    assert.equal(img.headers['cache-control'], 'private, no-store')
    assert.equal(img.headers['cross-origin-resource-policy'], 'cross-origin')
    assert.equal((await sharp(img.rawPayload).metadata()).width, 720)
    assert.equal((await get(url, { 'if-none-match': img.headers.etag as string })).statusCode, 304)
    const part = await get(url, { range: 'bytes=0-9' })
    assert.equal(part.statusCode, 206)
    assert.equal(part.rawPayload.length, 10)

    // Someone else gets nothing, and a changed address is refused.
    assert.notEqual((await get(`/v1/scopes/${u.scope}/items/${u.fileId}/versions/${u.versionId}/media-links`, { 'x-dev-person': 'kofi' })).statusCode, 200)
    assert.equal((await get(url.replace(/s=(.)/, (_, c: string) => `s=${c === 'A' ? 'B' : 'A'}`))).statusCode, 404)
    assert.equal((await get(url.replace(/e=(\d+)/, (_m, e) => `e=${Number(e) + 1}`))).statusCode, 404)
    assert.equal((await get(url.split('?')[0]!)).statusCode, 404)
  })

  test('the API signs exactly as the edge does', async () => {
    const master = await mediaSecret(t.db)
    const path = `/s/${randomUUID()}/${randomUUID()}.webp`
    assert.equal(signPath(master, 'donloft.1', path, 1893456000), await edgeSign(master.toString('utf8'), 'donloft.1', path, 1893456000))
  })

  test('expired, too long, unknown or revoked keys and withdrawn sizes are refused', async () => {
    const master = await mediaSecret(t.db)
    const scope = randomUUID()
    const path = `/s/${scope}/${randomUUID()}.webp`
    const now = Math.floor(Date.now() / 1000)
    const check = (kid: string, e: number, p = path) => checkSigned(t.db, p, { e: String(e), k: kid, s: signPath(master, kid, p, e) })
    await t.db.query(`INSERT INTO media_key (kid) VALUES ('donloft.1') ON CONFLICT DO NOTHING`)
    assert.equal((await check('donloft.1', now + 60)).ok, true)
    assert.equal((await check('donloft.1', now - 1)).ok, false, 'expired')
    assert.equal((await check('donloft.1', now + 3601)).ok, false, 'longer than an hour')
    assert.equal((await check('donloft.9', now + 60)).ok, false, 'unknown key')
    await withdraw(t.db, [`w:${scope}`])
    assert.equal((await check('donloft.1', now + 60)).ok, false, 'workspace withdrawn')
  })
})

describe('public sizes', () => {
  test('publishing gives a photo public sizes; withdrawing ends them and removes the copies', async () => {
    const u = await upload('esi', 'poster.jpg', await photo(800, 600))
    const p = t.as('esi')
    const pub = await t.app.inject({
      method: 'PUT',
      url: `/v1/scopes/${u.scope}/items/${u.fileId}/publication`,
      headers: { ...u.headers, 'idempotency-key': randomUUID() },
      payload: { versionId: u.versionId },
    })
    assert.equal(pub.statusCode, 200, pub.body)
    const sizes = pub.json().sizes as { name: string; url: string }[]
    assert.deepEqual(sizes.map((s) => s.name), ['w360', 'w720', 'w1080'])
    const url = sizes[0]!.url
    assert.match(url, /^\/v1\/media\/p\/[0-9a-f-]{36}\.webp$/)
    const img = await get(url)
    assert.equal(img.statusCode, 200)
    assert.equal(img.headers['cache-control'], 'public, max-age=86400')
    assert.ok(t.store.keys().some((k) => url.endsWith(k.replace(/^public/, ''))))

    // The public page answer carries them too.
    const page = await get(`/v1/links/${pub.json().id}`)
    assert.deepEqual(page.json().sizes, sizes)

    // Republishing gives fresh addresses; the old ones end.
    const again = await t.app.inject({
      method: 'PUT',
      url: `/v1/scopes/${u.scope}/items/${u.fileId}/publication`,
      headers: { ...u.headers, 'idempotency-key': randomUUID() },
      payload: { versionId: u.versionId },
    })
    assert.notEqual(again.json().sizes[0].url, url)
    assert.equal((await get(url)).statusCode, 404)

    const end = await t.app.inject({
      method: 'DELETE',
      url: `/v1/scopes/${u.scope}/items/${u.fileId}/publication`,
      headers: { ...u.headers, 'idempotency-key': randomUUID() },
    })
    assert.equal(end.statusCode, 204)
    assert.equal((await get(again.json().sizes[0].url)).statusCode, 404)
    const w = await t.db.query(`SELECT key FROM media_withdrawal WHERE key LIKE 'w:p/%'`)
    assert.equal(w.rowCount, 6, 'both publications are on the edge list')
    const { removeWithdrawnPublic } = await import('../src/media-addresses.ts')
    assert.equal(await removeWithdrawnPublic(t.db, t.store), 6)
    assert.equal(t.store.keys().filter((k) => k.startsWith('public/')).length, 0)
    void p
  })

  test('trash ends public sizes and signed addresses; purging puts the sizes on the edge list', async () => {
    const u = await upload('yaw', 'gone.jpg', await photo(500, 400))
    await t.app.inject({
      method: 'PUT',
      url: `/v1/scopes/${u.scope}/items/${u.fileId}/publication`,
      headers: { ...u.headers, 'idempotency-key': randomUUID() },
      payload: { versionId: u.versionId },
    })
    const signed = (await links(u)).json().sizes[0].url as string
    const pub = (await t.db.query<{ name: string }>(`SELECT name FROM media_public WHERE file_id = $1 AND withdrawn_at IS NULL`, [u.fileId])).rows
    assert.equal(pub.length, 2)
    const item = (await get(`/v1/scopes/${u.scope}/items/${u.fileId}`, u.headers)).json()
    const trash = await t.app.inject({
      method: 'POST',
      url: `/v1/scopes/${u.scope}/items/${u.fileId}/trash`,
      headers: { ...u.headers, 'idempotency-key': randomUUID(), 'if-match': `"${item.revision}"` },
    })
    assert.equal(trash.statusCode, 200, trash.body)
    assert.equal((await get(signed)).statusCode, 404, 'a trashed file is not served')
    assert.equal((await get(`/v1/media/p/${pub[0]!.name}.webp`)).statusCode, 404)

    const purge = await t.app.inject({
      method: 'DELETE',
      url: `/v1/scopes/${u.scope}/items/${u.fileId}`,
      headers: { ...u.headers, 'idempotency-key': randomUUID(), 'if-match': `"${trash.json().revision}"` },
    })
    assert.equal(purge.statusCode, 202, purge.body)
    await removeRetired(t.db, t.store)
    assert.equal(await removeOrphanRenditions(t.db, t.store), 2)
    const w = await t.db.query(`SELECT key FROM media_withdrawal WHERE key LIKE $1`, [`w:${u.scope}/%`])
    assert.equal(w.rowCount, 2)
  })
})

describe('blocking', () => {
  test('a blocked file or suspended workspace stops its signed and public sizes at once, and lifting restores signed ones', async () => {
    const u = await upload('kojo', 'blocked.jpg', await photo(500, 400))
    const pub = await t.app.inject({
      method: 'PUT',
      url: `/v1/scopes/${u.scope}/items/${u.fileId}/publication`,
      headers: { ...u.headers, 'idempotency-key': randomUUID() },
      payload: { versionId: u.versionId },
    })
    const publicUrl = pub.json().sizes[0].url as string
    const signed = (await links(u)).json().sizes[0].url as string
    const { mediaTakedown } = await import('../src/media-addresses.ts')
    await t.db.query(
      `INSERT INTO takedown (scope_id, target_kind, target_id, digests, reason, message, created_by)
       SELECT $1, 'file', $2, ARRAY(SELECT c.sha256 FROM file_version v JOIN content c ON c.scope_id = v.scope_id AND c.id = v.content_id WHERE v.file_id = $2), 'other', 'Blocked in a test', principal_id
       FROM scope_binding WHERE scope_id = $1 LIMIT 1`,
      [u.scope, u.fileId],
    )
    await mediaTakedown(t.db, u.scope, 'file', u.fileId)
    assert.equal((await get(signed)).statusCode, 404)
    assert.equal((await get(publicUrl)).statusCode, 404)
    assert.equal((await links(u)).json().code, 'taken_down')
    const keys = await t.db.query(`SELECT key FROM media_withdrawal WHERE key LIKE $1`, [`w:${u.scope}/%`])
    assert.equal(keys.rowCount, 2, 'the edge is told about both sizes')

    await t.db.query(`UPDATE takedown SET lifted_at = now() WHERE target_id = $1`, [u.fileId])
    await mediaTakedown(t.db, u.scope, 'file', u.fileId, true)
    assert.equal((await get(signed)).statusCode, 200)
    assert.equal((await get(publicUrl)).statusCode, 404, 'public sizes wait for the owner to publish again')

    await t.db.query(`UPDATE storage_scope SET state = 'suspended' WHERE id = $1`, [u.scope])
    await mediaTakedown(t.db, u.scope, 'workspace', u.scope)
    assert.equal((await get(signed)).statusCode, 404)
    await t.db.query(`UPDATE storage_scope SET state = 'active' WHERE id = $1`, [u.scope])
  })

  test('a file still being checked gets no addresses, and one the safety check blocks loses them at once', async () => {
    const u = await upload('esi', 'checked.jpg', await photo(500, 400))
    const pub = await t.app.inject({
      method: 'PUT',
      url: `/v1/scopes/${u.scope}/items/${u.fileId}/publication`,
      headers: { ...u.headers, 'idempotency-key': randomUUID() },
      payload: { versionId: u.versionId },
    })
    const publicUrl = pub.json().sizes[0].url as string
    const signed = (await links(u)).json().sizes[0].url as string
    const content = (
      await t.db.query<{ content_id: string }>(`SELECT content_id FROM file_version WHERE scope_id = $1 AND id = $2`, [u.scope, u.versionId])
    ).rows[0]!.content_id
    await t.db.query(`UPDATE content SET safety = 'pending' WHERE scope_id = $1 AND id = $2`, [u.scope, content])
    assert.equal((await links(u)).statusCode, 409, 'no new addresses while it is checked')
    assert.equal((await get(signed)).statusCode, 404)
    await t.db.query(`UPDATE content SET safety = 'clean' WHERE scope_id = $1 AND id = $2`, [u.scope, content])
    assert.equal((await get(signed)).statusCode, 200)

    const { setSafety } = await import('../src/safety.ts')
    await t.db.tx((q) => setSafety(q, u.scope, content, () => ({ safety: 'blocked', reason: 'virus' }), 'test'))
    assert.equal((await get(signed)).statusCode, 404)
    assert.equal((await get(publicUrl)).statusCode, 404)
    const keys = await t.db.query(`SELECT key FROM media_withdrawal WHERE key LIKE $1`, [`w:${u.scope}/%`])
    assert.ok((keys.rowCount ?? 0) >= 2, 'the edge is told')
    const live = await t.db.query(`SELECT 1 FROM media_public WHERE file_id = $1 AND withdrawn_at IS NULL`, [u.fileId])
    assert.equal(live.rowCount, 0, 'public sizes end')
  })
})
