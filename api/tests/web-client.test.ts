// The frontend's API client (lib/api.ts) against a real running API, as the browser uses it.
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'
import { apiClient, ApiProblem, type Carry } from '../../lib/api.ts'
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

test('sending to a file request outlasts lost answers, a pause and a changed file', async () => {
  const owner = apiClient({ base, person: 'asks' })
  const s = (await owner.scopes())[0]!.id
  const folder = await owner.createFolder(s, 'Sent', null)
  const put = async (id: string) =>
    (await (
      await fetch(`${base}/v1/scopes/${s}/requests/${id}`, {
        method: 'PUT',
        headers: { 'X-Dev-Person': 'asks', 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Send', folderId: folder.id, expiresAt: new Date(Date.now() + 86400000).toISOString() }),
      })
    ).json()) as { token: string }
  const { token } = await put(crypto.randomUUID())

  /** Every kind of request is lost once on its way, and once on the way back. */
  let calls: string[] = []
  const lost = new Map<string, number>()
  let cut = false
  const shaky: typeof fetch = async (url, init) => {
    const what = `${init?.method} ${String(url).replace(/.*uploads/, '').replace(/[0-9a-f-]{36}/, 'id')}`
    const n = (lost.get(what) ?? 0) + 1
    lost.set(what, n)
    if (cut || n === 1) throw new TypeError('no connection')
    calls.push(what)
    const answer = await fetch(url, init)
    if (n === 2) throw new TypeError('the answer was lost')
    return answer
  }
  const visitor = apiClient({ base, fetch: shaky })
  let kept: { key: string; id?: string } | null = null
  const waits: boolean[] = []
  const carry = (): Carry => ({ ...kept, save: (u) => (kept = u), waiting: (w) => waits.push(w), retryMs: 1 })
  const to = (name: string) => ({ name, parentId: null })
  const names = async () => (await owner.list(s, { parentId: folder.id })).map((e) => e.name)

  const done = await visitor.uploadToRequest(token, new Blob(['twelve bytes']), to('a.txt'), undefined, undefined, carry())
  assert.equal(done.stage, 'ready')
  assert.equal(kept, null, 'nothing left to carry on')
  assert.deepEqual([waits.includes(true), waits.at(-1)], [true, false])
  assert.deepEqual(await names(), ['a.txt'])

  // Stopped after the second part; the next try sends only the rest.
  const stop = new AbortController()
  const file = new Blob(['0123456789abcdefg'])
  await assert.rejects(
    visitor.uploadToRequest(token, file, to('b.txt'), (sent) => sent === 10 && stop.abort(), stop.signal, carry()),
    { name: 'AbortError' },
  )
  assert.ok(kept!.id)
  calls = []
  await visitor.uploadToRequest(token, file, to('b.txt'), undefined, undefined, carry())
  assert.deepEqual([...new Set(calls.filter((c) => c.startsWith('PUT')))], ['PUT /id/parts/3', 'PUT /id/parts/4'])

  // Other bytes under the same name and size: nothing of the first try is used.
  const again = new AbortController()
  await assert.rejects(visitor.uploadToRequest(token, file, to('c.txt'), (n) => n === 5 && again.abort(), again.signal, carry()))
  await visitor.uploadToRequest(token, new Blob(['ABCDEFGHIJKLMNOPQ']), to('c.txt'), undefined, undefined, carry())
  const c = (await owner.list(s, { parentId: folder.id })).find((e) => e.name === 'c.txt')!
  assert.equal(await (await owner.download(s, c.id, c.versionId!)).text(), 'ABCDEFGHIJKLMNOPQ')

  // A refusal is not tried again, and forgets the upload.
  await assert.rejects(
    visitor.uploadToRequest(token, new Blob(['x']), to('x.exe'), undefined, undefined, carry()),
    (e) => e instanceof ApiProblem && e.code === 'type_not_accepted',
  )
  assert.equal(kept, null)
  // Without a connection it waits until the person stops it, and can still carry on.
  cut = true
  const wait = new AbortController()
  setTimeout(() => wait.abort(), 50)
  await assert.rejects(visitor.uploadToRequest(token, file, to('d.txt'), undefined, wait.signal, carry()), { name: 'AbortError' })
  assert.ok(kept)
  assert.deepEqual((await names()).sort(), ['a.txt', 'b.txt', 'c.txt'])
})
