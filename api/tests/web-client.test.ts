// The frontend's API client (lib/api.ts) against a real running API, as the browser uses it.
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'
import { apiClient, ApiProblem } from '../../lib/api.ts'
import { setup } from './helpers.ts'

let t: Awaited<ReturnType<typeof setup>>
let base = ''
before(async () => {
  t = await setup({ partSize: 5, defaultQuotaBytes: 1000, corsOrigins: ['https://app.example'] })
  await t.app.listen({ port: 0, host: '127.0.0.1' })
  base = `http://127.0.0.1:${(t.app.server.address() as AddressInfo).port}`
})
after(() => t.close())

test('the web client creates, uploads, versions, downloads, trashes, restores and purges', async () => {
  const api = apiClient({ base, person: 'web' })
  const [scope] = await api.scopes()
  const s = scope!.id
  const folder = await api.createFolder(s, 'Brochures', null)
  const progress: number[] = []
  const file = new Blob(['Hello from the browser!']) // 23 bytes: five parts of 5, 5, 5, 5, 3
  const done = await api.upload(s, file, { name: 'hello.txt', parentId: folder.id }, (sent) => progress.push(sent))
  assert.equal(done.stage, 'ready')
  assert.deepEqual(progress, [0, 5, 10, 15, 20, 23])

  const [entry] = await api.list(s, { parentId: folder.id })
  assert.equal(entry!.name, 'hello.txt')
  assert.equal(entry!.bytes, 23)
  assert.equal(await (await api.download(s, entry!.id, entry!.versionId!)).text(), 'Hello from the browser!')

  await api.upload(s, new Blob(['v2']), { replace: entry! })
  const updated = await api.item(s, entry!.id)
  const versions = await api.versions(s, entry!.id)
  assert.equal(versions.length, 2)
  await api.restoreVersion(s, updated, versions[1]!.id)
  const restored = await api.item(s, entry!.id)
  assert.equal(await (await api.download(s, restored.id, restored.versionId!)).text(), 'Hello from the browser!')

  const renamed = await api.rename(s, restored, 'hi.txt')
  const trashed = await api.trash(s, renamed)
  assert.deepEqual((await api.list(s, { view: 'trash' })).map((e) => e.name), ['hi.txt'])
  const back = await api.restore(s, trashed)
  assert.equal(back.state, 'ready')
  const again = await api.trash(s, back)
  await api.purge(s, again)
  assert.deepEqual(await api.list(s, { view: 'trash' }), [])
  assert.equal((await api.usage(s)).usedBytes, 0)
})

test('the web client reports server problems in plain words', async () => {
  const api = apiClient({ base, person: 'web2' })
  const [scope] = await api.scopes()
  await assert.rejects(api.upload(scope!.id, new Blob([new Uint8Array(2000)]), { name: 'big', parentId: null }), (e) => {
    assert.ok(e instanceof ApiProblem)
    assert.equal(e.status, 413)
    assert.match(e.message, /not enough storage/)
    return true
  })
  await assert.rejects(apiClient({ base }).scopes(), (e) => e instanceof ApiProblem && e.status === 401)
})

test('only configured web origins may call the API from a browser', async () => {
  const pre = (origin: string) =>
    fetch(base + '/v1/scopes', {
      method: 'OPTIONS',
      headers: { Origin: origin, 'Access-Control-Request-Method': 'PUT', 'Access-Control-Request-Headers': 'x-part-sha256' },
    })
  const ok = await pre('https://app.example')
  assert.equal(ok.headers.get('access-control-allow-origin'), 'https://app.example')
  assert.match(ok.headers.get('access-control-allow-headers') ?? '', /x-part-sha256/i)
  const other = await pre('https://evil.example')
  assert.equal(other.headers.get('access-control-allow-origin'), null)
  const get = await fetch(base + '/health', { headers: { Origin: 'https://app.example' } })
  assert.match(get.headers.get('access-control-expose-headers') ?? '', /ETag/)
})

test('the web client reports a sign-in that ended, and nothing else', async () => {
  let ended = 0
  const answer = (status: number, code: string) =>
    apiClient({ base, csrf: 'c', onEnded: () => ended++, fetch: async () => Response.json({ code, message: 'm' }, { status }) })
  await assert.rejects(answer(503, 'sign_in_unconfirmed').scopes(), ApiProblem)
  await assert.rejects(answer(403, 'csrf').scopes(), ApiProblem)
  assert.equal(ended, 0)
  await assert.rejects(answer(401, 'unauthenticated').scopes(), ApiProblem)
  assert.equal(ended, 1)
})

test('the web client lists everything shared with a person, past one page', async () => {
  const owner = apiClient({ base, person: 'many-owner' })
  const reader = apiClient({ base, person: 'many-reader' })
  await reader.scopes()
  const s = (await owner.scopes())[0]!.id
  await owner.upload(s, new Blob(['many']), { name: 'many.txt', parentId: null })
  const [file] = await owner.list(s)
  await owner.share(s, file!, 'many-reader')
  // 449 more versions of the file, each shared on its own.
  await t.db.query(
    `WITH v AS (
       INSERT INTO file_version (scope_id, file_id, sequence, content_id, created_by)
       SELECT v.scope_id, v.file_id, n, v.content_id, v.created_by FROM file_version v, generate_series(2, 450) n
       WHERE v.scope_id = $1 AND v.file_id = $2 RETURNING scope_id, file_id, id, created_by
     )
     INSERT INTO access_grant (scope_id, file_id, version_id, principal_id, role, created_by)
     SELECT v.scope_id, v.file_id, v.id, g.principal_id, 'downloader', v.created_by
     FROM v JOIN access_grant g ON g.scope_id = v.scope_id AND g.file_id = v.file_id`,
    [s, file!.id],
  )
  const shared = await reader.shared()
  assert.equal(shared.length, 450)
  assert.equal(new Set(shared.map((x) => x.access.id)).size, 450)
})
