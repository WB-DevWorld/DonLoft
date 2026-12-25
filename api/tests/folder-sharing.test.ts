import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { after, before, test } from 'node:test'
import { processMediaJobs, queueHevc } from '../src/renditions.ts'
import { setup } from './helpers.ts'

const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex')
const ORG = '5d1cb0f4-0f0c-4c50-9a57-1f7d0d6c5a01'
type Item = { id: string; name: string; revision: number; versionId?: string; parentId: string | null }

let t: Awaited<ReturnType<typeof setup>>
before(async () => {
  t = await setup({
    devTeams: [{ id: ORG, name: 'Harbour', members: { 'team-boss': 'owner', 'team-editor': 'member' } }],
  })
})
after(() => t.close())

/** A person and what they do. `at` is a workspace (/v1/scopes/…) or something shared with them (/v1/shared/…). */
function as(person: string) {
  const req = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: unknown, extra: Record<string, string> = {}) =>
    t.app.inject({ method, url, payload: payload as never, headers: { 'x-dev-person': person, 'idempotency-key': randomUUID(), ...extra } })
  const api = {
    req,
    id: async () => (await req('GET', '/v1/me')).json().principalId as string,
    home: async () => `/v1/scopes/${((await req('GET', '/v1/scopes')).json() as { id: string; kind: string }[]).find((s) => s.kind === 'personal')!.id}`,
    async put(at: string, target: object, body: string | Buffer) {
      const data = Buffer.from(body)
      const up = await req('POST', `${at}/uploads`, { ...target, bytes: data.length })
      if (up.statusCode !== 201) return up
      const { id } = up.json()
      await req('PUT', `${at}/uploads/${id}/parts/1`, data, { 'content-type': 'application/octet-stream', 'x-part-sha256': sha(data) })
      return req('POST', `${at}/uploads/${id}/complete`, { parts: [{ index: 1, bytes: data.length, sha256: sha(data) }] })
    },
    item: async (at: string, id: string) => (await req('GET', `${at}/items/${id}`)).json() as Item,
    async file(at: string, name: string, parentId: string | null, body: string | Buffer = name) {
      const r = await api.put(at, { name, parentId }, body)
      assert.equal(r.statusCode, 202, r.body)
      return api.item(at, r.json().fileId)
    },
    async folder(at: string, name: string, parentId: string | null = null) {
      const r = await req('POST', `${at}/folders`, { name, parentId })
      assert.equal(r.statusCode, 201, r.body)
      return r.json() as Item
    },
    share: async (at: string, x: Item, principalId: string, role = 'downloader', extra: object = {}) =>
      req('POST', `${at}/items/${x.id}/grants`, { principalId, role, ...extra }, { 'if-match': `"${(await api.item(at, x.id)).revision}"` }),
    change: async (at: string, x: Item, what: '' | '/trash' | '/restore', body?: object) =>
      req(what ? 'POST' : 'PATCH', `${at}/items/${x.id}${what}`, body, { 'if-match': `"${(await revision(x.id))}"` }),
    shared: async () => (await req('GET', '/v1/shared')).json().items as { access: { id: string; role: string }; kind: string; name: string; versionId?: string }[],
    names: async (access: string, parentId?: string) => {
      const r = await req('GET', `/v1/shared/${access}/items${parentId ? `?parentId=${parentId}` : ''}`)
      return r.statusCode === 200 ? (r.json().items as Item[]).map((x) => x.name) : r.statusCode
    },
    read: async (access: string, id: string, how = 'content') => req('GET', `/v1/shared/${access}/items/${id}/${how}`),
  }
  return api
}
const revision = async (id: string) => (await t.db.query<{ revision: number }>('SELECT revision FROM entry WHERE id = $1', [id])).rows[0]!.revision

test('a shared folder shows what is in it, now and later, and nothing above or beside it', async () => {
  const ama = as('f-ama'), kofi = as('f-kofi')
  const home = await ama.home()
  const top = await ama.folder(home, 'Clients')
  const beside = await ama.file(home, 'salaries.csv', top.id)
  const folder = await ama.folder(home, 'Harbour', top.id)
  const inner = await ama.folder(home, 'Photos', folder.id)
  const plan = await ama.file(home, 'plan.txt', folder.id, 'one')
  const r = await ama.share(home, folder, await kofi.id())
  assert.equal(r.statusCode, 201, r.body)
  assert.equal(r.json().versionId, undefined)
  const access = r.json().id

  const [x] = await kofi.shared()
  assert.deepEqual([x!.kind, x!.name, x!.access.role], ['folder', 'Harbour', 'downloader'])
  assert.deepEqual(await kofi.names(access), ['Photos', 'plan.txt'])
  const later = await ama.file(home, 'later.txt', inner.id)
  assert.deepEqual(await kofi.names(access, inner.id), ['later.txt'])
  assert.equal((await kofi.read(access, later.id)).body, 'later.txt')
  const deep = (await kofi.req('GET', `/v1/shared/${access}/items?parentId=${inner.id}`)).json()
  assert.deepEqual(deep.path, [{ id: inner.id, name: 'Photos' }])

  // Always the latest version, and a caller who expects another one is told.
  const v2 = await ama.put(home, { fileId: plan.id, expectedRevision: plan.revision }, 'two')
  assert.equal(v2.statusCode, 202)
  assert.equal((await kofi.read(access, plan.id)).body, 'two')
  assert.equal((await kofi.req('GET', `/v1/shared/${access}/items/${plan.id}/content?version=${plan.versionId}`)).statusCode, 409)

  for (const id of [top.id, beside.id, randomUUID(), 'x']) assert.equal((await kofi.read(access, id)).statusCode, 404)
  assert.equal(await kofi.names(access, top.id), 404)
  assert.equal(await as('f-esi').names(access), 404)
  assert.equal((await kofi.req('GET', `${home}/items`)).statusCode, 404)
  // The owner sees on a file inside that a folder above it is shared.
  const seen = (await ama.req('GET', `${home}/items/${plan.id}/access`)).json()
  assert.deepEqual([seen.items.length, seen.inherited[0].name, seen.inherited[0].folderName], [0, 'f-kofi', 'Harbour'])

  // Not an editor: nothing can be changed.
  for (const x of [
    await kofi.req('POST', `/v1/shared/${access}/folders`, { name: 'Mine', parentId: null }),
    await kofi.put(`/v1/shared/${access}`, { name: 'mine.txt', parentId: null }, 'x'),
    await kofi.req('PATCH', `/v1/shared/${access}/items/${plan.id}`, { name: 'x.txt' }, { 'if-match': '"2"' }),
  ])
    assert.deepEqual([x.statusCode, x.json().code], [403, 'not_an_editor'])

  // Withdrawing ends all of it at once, and names the browser that still holds a copy.
  const device = randomUUID()
  await kofi.req('GET', `/v1/shared/${access}/items/${plan.id}/content`, undefined, { 'x-device-id': device })
  const w = await ama.req('DELETE', `${home}/items/${folder.id}/access/${access}`)
  assert.equal(w.json().state, 'pending')
  assert.equal(await kofi.names(access), 404)
  assert.equal((await kofi.read(access, later.id)).statusCode, 404)
  assert.deepEqual((await kofi.req('GET', `/v1/shared/ended?deviceId=${device}`)).json().items, [access])
})

test('trash and restore end access through a shared folder too', async () => {
  const ama = as('t-ama'), kofi = as('t-kofi'), esi = as('t-esi')
  const home = await ama.home()
  const folder = await ama.folder(home, 'Shared')
  const sub = await ama.folder(home, 'Sub', folder.id)
  const secret = await ama.file(home, 'secret.txt', sub.id)
  const other = await ama.file(home, 'other.txt', folder.id)
  const access = (await ama.share(home, folder, await kofi.id())).json().id

  await ama.change(home, sub, '/trash')
  assert.deepEqual(await kofi.names(access), ['other.txt'])
  assert.equal((await kofi.read(access, secret.id)).statusCode, 404)
  // Somebody who gets the folder while the item is in Trash does not get it by its restore either.
  const late = (await ama.share(home, folder, await esi.id())).json().id
  assert.equal((await ama.change(home, sub, '/restore')).statusCode, 200)
  for (const [who, id] of [[kofi, access], [esi, late]] as const) {
    assert.deepEqual(await who.names(id), ['other.txt'])
    assert.equal(await who.names(id, sub.id), 404)
    assert.equal((await who.read(id, secret.id)).statusCode, 404)
  }
  // The owner is told whose access ended, with what they could do, to share it again on purpose.
  const ended = (await ama.req('GET', `${home}/items/${sub.id}/ended-sharing`)).json().items
  assert.deepEqual(ended.map((x: { label: string; role: string }) => [x.label, x.role]), [['t-kofi', 'downloader']])

  // Changing what Kofi may do, or moving the item around inside the folder, does not bring it back.
  const editor = (await ama.share(home, folder, await kofi.id(), 'editor')).json().id
  assert.equal(await kofi.names(access), 404)
  const deep = await ama.folder(home, 'Deep', folder.id)
  await ama.change(home, sub, '', { parentId: deep.id })
  assert.equal((await kofi.read(editor, secret.id)).statusCode, 404)
  // Taking it out and putting it in again is on purpose.
  await ama.change(home, sub, '', { parentId: null })
  await ama.change(home, sub, '', { parentId: folder.id })
  assert.equal((await kofi.read(editor, secret.id)).statusCode, 200)
  // Moving something out ends access to it.
  await ama.change(home, other, '', { parentId: null })
  assert.equal((await kofi.read(editor, other.id)).statusCode, 404)
  // Trashing the shared folder ends the share itself, and a restore keeps it ended.
  await ama.change(home, folder, '/trash')
  assert.deepEqual(await kofi.shared(), [])
  await ama.change(home, folder, '/restore')
  assert.deepEqual(await kofi.shared(), [])
  assert.equal(await kofi.names(editor), 404)
})

test('an editor adds and changes files in the shared folder, and the workspace owns them', async () => {
  const ama = as('e-ama'), kofi = as('e-kofi')
  const home = await ama.home()
  const folder = await ama.folder(home, 'Work')
  const outside = await ama.folder(home, 'Outside')
  const plan = await ama.file(home, 'plan.txt', folder.id, 'one')
  const access = (await ama.share(home, folder, await kofi.id(), 'editor')).json().id
  const at = `/v1/shared/${access}`
  const used = async (who: typeof ama) => (await who.req('GET', `${await who.home()}/usage`)).json().usedBytes as number
  const before = [await used(ama), await used(kofi)]

  const made = await kofi.req('POST', `${at}/folders`, { name: 'Drafts', parentId: null })
  assert.equal(made.statusCode, 201, made.body)
  assert.equal((await kofi.put(at, { name: 'draft.txt', parentId: made.json().id }, 'draft')).statusCode, 202)
  assert.equal((await kofi.put(at, { name: 'top.txt', parentId: null }, 'top')).statusCode, 202)
  assert.deepEqual(await kofi.names(access), ['Drafts', 'plan.txt', 'top.txt'])
  assert.deepEqual([await used(ama), await used(kofi)], [before[0]! + 8, before[1]])
  const mine = (await ama.req('GET', `${home}/items?parentId=${folder.id}`)).json().items as { name: string; addedBy: { name: string } }[]
  assert.equal(mine.find((x) => x.name === 'top.txt')!.addedBy.name, 'e-kofi')

  assert.equal((await kofi.put(at, { fileId: plan.id, expectedRevision: 1 }, 'two')).statusCode, 202)
  assert.equal((await ama.item(home, plan.id)).revision, 2)
  assert.equal((await kofi.put(at, { fileId: plan.id, expectedRevision: 1 }, 'late')).statusCode, 412)
  const edit = (id: string, body: object, rev: number) => kofi.req('PATCH', `${at}/items/${id}`, body, { 'if-match': `"${rev}"` })
  const moved = await edit(plan.id, { name: 'final.txt', parentId: made.json().id }, 2)
  assert.deepEqual([moved.statusCode, moved.json().name], [200, 'final.txt'])

  // Never outside the folder, never the folder itself.
  assert.equal((await kofi.put(at, { name: 'x.txt', parentId: outside.id }, 'x')).statusCode, 404)
  assert.equal((await kofi.req('POST', `${at}/folders`, { name: 'x', parentId: outside.id })).statusCode, 404)
  assert.equal((await edit(plan.id, { parentId: outside.id }, 3)).statusCode, 404)
  assert.equal((await edit(folder.id, { name: 'Mine now' }, 1)).json().code, 'shared_item_fixed')
  assert.equal((await kofi.req('POST', `${home}/items/${plan.id}/trash`, undefined, { 'if-match': '"3"' })).statusCode, 404)
  // Nor into a part of it that is shared with somebody else.
  await ama.share(home, made.json(), await as('e-esi').id())
  assert.equal((await edit(((await kofi.req('GET', `${at}/items`)).json().items as Item[]).find((x) => x.name === 'top.txt')!.id, { parentId: made.json().id }, 1)).json().code, 'sharing_restricted')

  // An upload that is still running when access ends does not become a file.
  const up = (await kofi.req('POST', `${at}/uploads`, { name: 'slow.txt', parentId: null, bytes: 1 })).json()
  await kofi.req('PUT', `${at}/uploads/${up.id}/parts/1`, Buffer.from('x'), { 'content-type': 'application/octet-stream', 'x-part-sha256': sha('x') })
  const store = t.store as { put: (key: string, body: never) => Promise<unknown>; size: (key: string) => Promise<number | null> }
  const { put, size } = store
  const withdraw = async () => {
    store.put = put
    store.size = size
    assert.equal((await ama.req('DELETE', `${home}/items/${folder.id}/access/${access}`)).statusCode, 202)
  }
  // The store is asked while the file is put together, whichever way it does that.
  store.put = async (key, body) => { await withdraw(); return put.call(store, key, body) }
  store.size = async (key) => { await withdraw(); return size.call(store, key) }
  const done = await kofi.req('POST', `${at}/uploads/${up.id}/complete`, { parts: [{ index: 1, bytes: 1, sha256: sha('x') }] })
  store.put = put
  store.size = size
  assert.notEqual(done.statusCode, 202, done.body)
  assert.ok(!((await ama.req('GET', `${home}/items?parentId=${folder.id}`)).json().items as Item[]).some((x) => x.name === 'slow.txt'))
  assert.equal((await ama.req('GET', `${home}/usage`)).json().reservedBytes, 0)
})

test('view only: a look in the page, and no download by any route', async () => {
  const { default: sharp } = await import('sharp')
  const ama = as('v-ama'), kofi = as('v-kofi')
  const home = await ama.home()
  const folder = await ama.folder(home, 'Look')
  const photo = await sharp({ create: { width: 2000, height: 1000, channels: 3, background: '#369' } }).jpeg().toBuffer()
  const jpg = await ama.file(home, 'a.jpg', folder.id, photo)
  const txt = await ama.file(home, 'b.txt', folder.id, 'words')
  const zip = await ama.file(home, 'c.zip', folder.id, 'PK')
  const heic = await ama.file(home, 'd.heic', folder.id, readFileSync(new URL('./fixtures/turned.heic', import.meta.url)))
  const access = (await ama.share(home, folder, await kofi.id(), 'viewer')).json().id

  assert.equal((await kofi.read(access, jpg.id, 'preview')).statusCode, 503)
  assert.equal((await kofi.read(access, heic.id, 'preview')).statusCode, 503)
  await processMediaJobs(t.db, t.store)
  // An iPhone photo cannot be shown as it is, only a size of it (src/hevc.ts).
  assert.equal((await kofi.read(access, heic.id, 'preview')).json().code, 'preview_unavailable')
  process.env.DONLOFT_HEVC = 'on'
  await queueHevc(t.db)
  await processMediaJobs(t.db, t.store)
  delete process.env.DONLOFT_HEVC
  assert.equal((await kofi.read(access, heic.id, 'preview')).headers['content-type'], 'image/webp')
  const seen = await kofi.read(access, jpg.id, 'preview')
  assert.deepEqual([seen.statusCode, seen.headers['content-type'], seen.headers['content-disposition']], [200, 'image/webp', 'inline'])
  assert.notEqual(sha(seen.rawPayload), sha(photo), 'not the original')

  // A small size for a list. A file without one never sends its original instead.
  const small = (who: typeof kofi, id: string, width: number | string, grant = access) => who.req('GET', `/v1/shared/${grant}/items/${id}/preview?width=${width}`)
  for (const [asked, given] of [[200, 360], [360, 360], [361, 720], [4000, 1600]] as const)
    assert.equal((await sharp((await small(kofi, jpg.id, asked)).rawPayload).metadata()).width, given)
  assert.equal((await small(kofi, txt.id, 360)).json().code, 'no_size')
  assert.equal((await small(kofi, jpg.id, 'x')).statusCode, 400)
  const esi = as('v-esi')
  await esi.home()
  assert.equal((await small(esi, jpg.id, 360)).statusCode, 404, 'only for the person it was shared with')
  const other = await ama.file(home, 'private.jpg', null, photo)
  await processMediaJobs(t.db, t.store)
  assert.equal((await small(kofi, other.id, 360)).statusCode, 404, 'and only what was shared')
  const brief = (await ama.share(home, jpg, await esi.id(), 'viewer')).json().id
  assert.equal((await small(esi, jpg.id, 360, brief)).statusCode, 200)
  await ama.req('DELETE', `${home}/items/${jpg.id}/access/${brief}`)
  assert.equal((await small(esi, jpg.id, 360, brief)).statusCode, 404, 'gone with the access')
  const words = await kofi.req('GET', `/v1/shared/${access}/items/${txt.id}/preview`)
  assert.deepEqual([words.body, words.headers['content-disposition']], ['words', 'inline'])
  assert.match(String(words.headers['content-security-policy']), /sandbox/)
  assert.equal((await kofi.read(access, zip.id, 'preview')).json().code, 'preview_unavailable')
  for (const x of [jpg, txt, zip, heic]) assert.deepEqual([(await kofi.read(access, x.id)).statusCode, (await kofi.read(access, x.id)).json().code], [403, 'view_only'])

  // One file, one version: the older route refuses too.
  const one = (await ama.share(home, txt, await kofi.id(), 'viewer', { versionId: txt.versionId })).json().id
  assert.equal((await kofi.req('GET', `/v1/shared/${one}/content`)).json().code, 'view_only')
  assert.equal((await kofi.read(one, txt.id, 'preview')).body, 'words')
})

test('one file: always the latest, or one version, and which roles go with which', async () => {
  const ama = as('o-ama'), kofi = as('o-kofi')
  const home = await ama.home()
  const folder = await ama.folder(home, 'Any')
  const file = await ama.file(home, 'letter.txt', null, 'one')
  const id = await kofi.id()
  const follows = (await ama.share(home, file, id)).json().id
  const pinned = (await ama.share(home, file, id, 'downloader', { versionId: file.versionId })).json().id
  await ama.put(home, { fileId: file.id, expectedRevision: 1 }, 'two')
  assert.equal((await kofi.read(follows, file.id)).body, 'two')
  assert.equal((await kofi.req('GET', `/v1/shared/${follows}/content`)).body, 'two')
  assert.equal((await kofi.read(pinned, file.id)).body, 'one')
  assert.equal((await kofi.shared()).length, 2)

  assert.equal((await ama.share(home, folder, id, 'viewer', { versionId: file.versionId })).json().code, 'folder_version')
  assert.equal((await ama.share(home, file, id, 'editor', { versionId: file.versionId })).json().code, 'editor_version')
  // Editing one file means new versions of it. A new role takes the place of the old one.
  const edits = (await ama.share(home, file, id, 'editor')).json().id
  assert.equal((await kofi.read(follows, file.id)).statusCode, 404)
  assert.equal((await kofi.put(`/v1/shared/${edits}`, { fileId: file.id, expectedRevision: 2 }, 'three')).statusCode, 202)
  assert.equal((await ama.item(home, file.id)).revision, 3)
  assert.equal((await kofi.put(`/v1/shared/${edits}`, { name: 'n.txt', parentId: null }, 'x')).statusCode, 400)

  // Kofi takes it out of the list. That ends the access, and the owner can see it.
  assert.equal((await kofi.req('DELETE', `/v1/shared/${edits}`)).statusCode, 204)
  assert.equal((await kofi.req('DELETE', `/v1/shared/${edits}`)).statusCode, 404)
  assert.equal((await kofi.read(edits, file.id)).statusCode, 404)
  assert.equal((await ama.req('GET', `${home}/activity`)).json().items[0].action, 'access.left')
})

test('an invitation can be to a folder, with a role', async () => {
  const ama = as('i-ama'), kofi = as('i-kofi')
  const home = await ama.home()
  const folder = await ama.folder(home, 'Trip')
  const file = await ama.file(home, 'route.txt', folder.id)
  const bad = await ama.req('POST', `${home}/items/${folder.id}/invites`, { anyone: true, versionId: file.versionId })
  assert.equal(bad.json().code, 'folder_version')
  const { token } = (await ama.req('POST', `${home}/items/${folder.id}/invites`, { email: 'i-kofi@example.com', role: 'editor' })).json()
  const claimed = await kofi.req('POST', '/v1/invites/claim', { token })
  assert.equal(claimed.statusCode, 200, claimed.body)
  assert.deepEqual(await kofi.names(claimed.json().accessId), ['route.txt'])
  assert.equal((await kofi.shared())[0]!.access.role, 'editor')
})

test('in a team, moving or copying into a folder shared outside needs whoever may share', async () => {
  const boss = as('team-boss'), editor = as('team-editor'), kofi = as('team-guest')
  const open = await boss.req('POST', '/v1/team/workspace')
  const at = `/v1/scopes/${open.json().workspace.scopeId}`
  await editor.req('GET', '/v1/team')
  const editorId = await editor.id()
  assert.equal((await boss.req('PUT', `${at}/team/members/${editorId}`, { access: 'editor' })).statusCode, 204)
  const folder = await boss.folder(at, 'For guests')
  const file = await boss.file(at, 'private.txt', null)
  const access = (await boss.share(at, folder, await kofi.id())).json().id

  assert.equal((await editor.change(at, file, '', { parentId: folder.id })).json().code, 'sharing_restricted')
  assert.equal((await editor.req('POST', `${at}/items/${file.id}/copy`, { parentId: folder.id })).json().code, 'sharing_restricted')
  assert.deepEqual(await kofi.names(access), [])
  // Working in the folder is what it was shared for.
  await editor.file(at, 'new.txt', folder.id)
  assert.equal((await boss.change(at, file, '', { parentId: folder.id })).statusCode, 200)
  assert.deepEqual(await kofi.names(access), ['new.txt', 'private.txt'])
  // Within the folder an editor moves freely.
  const sub = await editor.folder(at, 'Sub', folder.id)
  assert.equal((await editor.change(at, file, '', { parentId: sub.id })).statusCode, 200)
  // Suspending the workspace closes everything shared from it.
  await t.db.query(`UPDATE storage_scope SET state = 'suspended' WHERE id = $1`, [at.split('/').pop()])
  assert.equal(await kofi.names(access), 404)
  assert.equal((await kofi.read(access, file.id, 'preview')).statusCode, 404)
  assert.deepEqual(await kofi.shared(), [])
})

test('a file blocked by staff leaves the shared folder, and can be reported from it', async () => {
  const ama = as('b-ama'), kofi = as('b-kofi')
  const home = await ama.home()
  const folder = await ama.folder(home, 'Mixed')
  const good = await ama.file(home, 'good.txt', folder.id)
  const bad = await ama.file(home, 'bad.txt', folder.id)
  const access = (await ama.share(home, folder, await kofi.id(), 'editor')).json().id
  const report = (body: object) => kofi.req('POST', `/v1/shared/${access}/report`, { reason: 'scam', ...body })
  assert.equal((await report({})).json().code, 'not_a_file')
  assert.equal((await report({ itemId: randomUUID() })).statusCode, 404)
  assert.equal((await report({ itemId: bad.id })).statusCode, 201)

  await t.db.query(
    `INSERT INTO takedown (scope_id, target_kind, target_id, reason, message, digests, created_by) VALUES ($1, 'file', $2, 'scam', 'No', '{}', $3)`,
    [home.split('/').pop(), bad.id, await ama.id()],
  )
  assert.deepEqual(await kofi.names(access), ['good.txt'])
  for (const how of ['content', 'preview']) assert.equal((await kofi.read(access, bad.id, how)).statusCode, 404)
  assert.equal((await kofi.req('PATCH', `/v1/shared/${access}/items/${bad.id}`, { name: 'x' }, { 'if-match': '"1"' })).statusCode, 404)
  assert.equal((await kofi.put(`/v1/shared/${access}`, { fileId: bad.id, expectedRevision: 1 }, 'x')).statusCode, 404)
  assert.equal((await kofi.read(access, good.id)).statusCode, 200)
  assert.equal((await ama.share(home, bad, await kofi.id())).json().code, 'taken_down')
})

test('a file waiting for its virus check, or blocked, opens for nobody it is shared with', async () => {
  const ama = as('s-ama'), kofi = as('s-kofi'), esi = as('s-esi')
  const home = await ama.home()
  const folder = await ama.folder(home, 'Drop')
  const old = await ama.file(home, 'plan.txt', folder.id, 'one')
  const direct = await ama.file(home, 'offer.txt', null, 'offer one')
  const editing = (await ama.share(home, folder, await kofi.id(), 'editor')).json().id
  const looking = (await ama.share(home, folder, await esi.id(), 'viewer')).json().id
  const latest = (await ama.share(home, direct, await esi.id())).json().id
  const set = (safety: string, versionId: string) =>
    t.db.query(`UPDATE content c SET safety = $1 FROM file_version v WHERE v.id = $2 AND c.scope_id = v.scope_id AND c.id = v.content_id`, [safety, versionId])
  const listed = async (who: typeof kofi, access: string, name: string) =>
    ((await who.req('GET', `/v1/shared/${access}/items`)).json().items as (Item & { safety?: string; by?: string })[]).find((x) => x.name === name)!

  t.config.scanner = { host: '127.0.0.1', port: 1 }
  try {
    // What an editor adds waits as well, and is listed as waiting.
    const added = await kofi.put(`/v1/shared/${editing}`, { name: 'new.txt', parentId: null }, 'new')
    assert.equal(added.statusCode, 202, added.body)
    const fresh = added.json()
    assert.equal((await listed(esi, looking, 'new.txt')).safety, 'pending')
    assert.equal((await kofi.read(editing, fresh.fileId)).json().code, 'being_checked')
    assert.equal((await esi.read(looking, fresh.fileId, 'preview')).json().code, 'being_checked')
    // It cannot be shared on its own yet, by a grant, an invitation or an answered request.
    const waiting = await ama.item(home, fresh.fileId)
    assert.equal((await ama.share(home, waiting, await esi.id())).json().code, 'being_checked')
    assert.equal((await ama.req('POST', `${home}/items/${fresh.fileId}/invites`, { anyone: true })).json().code, 'being_checked')

    // A new version that waits does not take the place of the one before it.
    const now = await ama.item(home, old.id)
    const v2 = await kofi.put(`/v1/shared/${editing}`, { fileId: old.id, expectedRevision: now.revision }, 'two')
    assert.equal(v2.statusCode, 202, v2.body)
    const shown = await listed(esi, looking, 'plan.txt')
    assert.deepEqual([shown.versionId, shown.safety, shown.by], [old.versionId, undefined, 's-ama'])
    assert.equal((await kofi.read(editing, old.id)).body, 'one')
    // The editor can still rename it meanwhile, and the answer names the version they can open.
    const renamed = await kofi.change(`/v1/shared/${editing}`, old, '', { name: 'plan b.txt' })
    assert.deepEqual([renamed.statusCode, renamed.json().versionId], [200, old.versionId], renamed.body)
    await set('blocked', v2.json().versionId)
    assert.equal((await kofi.read(editing, old.id)).body, 'one')
    await set('clean', v2.json().versionId)
    assert.equal((await kofi.read(editing, old.id)).body, 'two')

    // A single file shared as always the latest.
    const d = await ama.item(home, direct.id)
    const next = await ama.put(home, { fileId: d.id, expectedRevision: d.revision }, 'offer two')
    assert.equal((await esi.req('GET', `/v1/shared/${latest}/content`)).body, 'offer one')
    assert.equal((await esi.shared()).find((x) => x.name === 'offer.txt')!.versionId, direct.versionId)
    await set('clean', next.json().versionId)
    assert.equal((await esi.req('GET', `/v1/shared/${latest}/content`)).body, 'offer two')

    await set('blocked', fresh.versionId)
    assert.equal((await listed(kofi, editing, 'new.txt')).safety, 'blocked')
    assert.equal((await kofi.read(editing, fresh.fileId)).json().code, 'file_blocked')
  } finally {
    t.config.scanner = null
  }
})
