import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { setup } from './helpers.ts'

const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex')

let t: Awaited<ReturnType<typeof setup>>
before(async () => {
  t = await setup({ partSize: 1024 })
})
after(() => t.close())

function as(person: string) {
  let scope = ''
  const req = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: unknown, extra: Record<string, string> = {}) =>
    t.app.inject({ method, url, payload: payload as never, headers: { 'x-dev-person': person, 'idempotency-key': randomUUID(), ...extra } })
  const api = {
    req,
    async scope() {
      if (!scope) scope = ((await req('GET', '/v1/scopes')).json() as { id: string }[])[0]!.id
      return scope
    },
    async me() {
      return (await req('GET', '/v1/me')).json() as { principalId: string; name: string }
    },
    file: (name: string, text: string) => api.send({ name, parentId: null }, text),
    newVersion: async (file: { id: string }, text: string) => {
      const { revision } = (await req('GET', `/v1/scopes/${await api.scope()}/items/${file.id}`)).json()
      return api.send({ fileId: file.id, expectedRevision: revision }, text)
    },
    async send(target: object, text: string) {
      const s = await api.scope()
      const data = Buffer.from(text)
      const up = (await req('POST', `/v1/scopes/${s}/uploads`, { ...target, bytes: data.length })).json()
      await req('PUT', `/v1/scopes/${s}/uploads/${up.id}/parts/1`, data, {
        'content-type': 'application/octet-stream',
        'x-part-sha256': sha(data),
      })
      const done = (await req('POST', `/v1/scopes/${s}/uploads/${up.id}/complete`, { parts: [{ index: 1, bytes: data.length, sha256: sha(data) }] })).json()
      return (await req('GET', `/v1/scopes/${s}/items/${done.fileId}`)).json()
    },
    async share(file: { id: string; versionId: string; revision: number }, principalId: string, extra: object = {}) {
      return req('POST', `/v1/scopes/${await api.scope()}/items/${file.id}/grants`, { principalId, versionId: file.versionId, role: 'downloader', ...extra }, { 'if-match': `"${file.revision}"` })
    },
    shared: async () => (await req('GET', '/v1/shared')).json().items as { access: { id: string }; name: string; sharedBy: string }[],
  }
  return api
}

describe('named sharing', () => {
  test('share one version with a person, who can list and download it and nothing else', async () => {
    const ama = as('ama')
    const kofi = as('kofi')
    const kofiId = (await kofi.me()).principalId
    const lookup = await ama.req('GET', '/v1/people/lookup?name=kofi')
    assert.equal(lookup.json().principalId, kofiId)
    assert.equal((await ama.req('GET', '/v1/people/lookup?name=nobody')).statusCode, 404)

    const file = await ama.file('contract.pdf', 'signed v1')
    const r = await ama.share(file, kofiId)
    assert.equal(r.statusCode, 201, r.body)
    const access = r.json()
    assert.deepEqual(
      { kind: access.kind, state: access.state, role: access.role, versionId: access.versionId },
      { kind: 'grant', state: 'active', role: 'downloader', versionId: file.versionId },
    )

    const list = await kofi.shared()
    assert.deepEqual(list.map((x) => [x.name, x.sharedBy]), [['contract.pdf', 'ama']])
    const dl = await kofi.req('GET', `/v1/shared/${access.id}/content`)
    assert.equal(dl.statusCode, 200)
    assert.equal(dl.rawPayload.toString(), 'signed v1')
    assert.match(String(dl.headers['content-disposition']), /contract\.pdf/)
    const range = await kofi.req('GET', `/v1/shared/${access.id}/content`, undefined, { range: 'bytes=0-5' })
    assert.equal(range.rawPayload.toString(), 'signed')

    // The owner's listing names who has the file.
    const s = await ama.scope()
    const mine = await ama.req('GET', `/v1/scopes/${s}/items/${file.id}`)
    assert.deepEqual(mine.json().sharedWith, ['kofi'])

    // The grant does not open the owner's workspace.
    for (const url of [`/v1/scopes/${s}/items`, `/v1/scopes/${s}/items/${file.id}`, `/v1/scopes/${s}/items/${file.id}/versions/${file.versionId}/content`])
      assert.equal((await kofi.req('GET', url)).statusCode, 404, url)
    // Somebody else cannot use the grant's ID.
    assert.equal((await as('efua').req('GET', `/v1/shared/${access.id}/content`)).statusCode, 404)
  })

  test('the grant stays on its version when the owner uploads a new one', async () => {
    const ama = as('pin-owner')
    const kofi = as('pin-reader')
    const kofiId = (await kofi.me()).principalId
    const file = await ama.file('plan.txt', 'first')
    const access = (await ama.share(file, kofiId)).json()
    const s = await ama.scope()
    const data = Buffer.from('second')
    const up = (await ama.req('POST', `/v1/scopes/${s}/uploads`, { fileId: file.id, expectedRevision: 1, bytes: data.length })).json()
    await ama.req('PUT', `/v1/scopes/${s}/uploads/${up.id}/parts/1`, data, { 'content-type': 'application/octet-stream', 'x-part-sha256': sha(data) })
    await ama.req('POST', `/v1/scopes/${s}/uploads/${up.id}/complete`, { parts: [{ index: 1, bytes: 6, sha256: sha(data) }] })
    assert.equal((await kofi.req('GET', `/v1/shared/${access.id}/content`)).rawPayload.toString(), 'first')
  })

  test('revoking blocks the next read at once and lists as revoked', async () => {
    const ama = as('rev-owner')
    const kofi = as('rev-reader')
    const file = await ama.file('photo.jpg', 'jpeg bytes')
    const access = (await ama.share(file, (await kofi.me()).principalId)).json()
    const s = await ama.scope()
    const w = await ama.req('DELETE', `/v1/scopes/${s}/items/${file.id}/access/${access.id}`)
    assert.equal(w.statusCode, 202)
    assert.deepEqual([w.json().targetId, w.json().state, w.json().outstanding], [access.id, 'complete', []])
    assert.equal((await kofi.req('GET', `/v1/shared/${access.id}/content`)).statusCode, 404)
    assert.deepEqual(await kofi.shared(), [])
    const listed = (await ama.req('GET', `/v1/scopes/${s}/items/${file.id}/access`)).json().items
    assert.equal(listed[0].state, 'revoked')
    assert.equal(listed[0].name, 'rev-reader')
  })

  test('trashing the file ends access, and restoring does not bring it back', async () => {
    const ama = as('trash-owner')
    const kofi = as('trash-reader')
    const file = await ama.file('notes.md', 'hi')
    const access = (await ama.share(file, (await kofi.me()).principalId)).json()
    const s = await ama.scope()
    await ama.req('POST', `/v1/scopes/${s}/items/${file.id}/trash`, undefined, { 'if-match': '"1"' })
    assert.equal((await kofi.req('GET', `/v1/shared/${access.id}/content`)).statusCode, 404)
    assert.deepEqual(await kofi.shared(), [])
    await ama.req('POST', `/v1/scopes/${s}/items/${file.id}/restore`, undefined, { 'if-match': '"2"' })
    assert.equal((await kofi.req('GET', `/v1/shared/${access.id}/content`)).statusCode, 404)
    assert.deepEqual(await kofi.shared(), [])
  })

  test('expired grants stop working', async () => {
    const ama = as('exp-owner')
    const kofi = as('exp-reader')
    const file = await ama.file('a.txt', 'a')
    const access = (await ama.share(file, (await kofi.me()).principalId, { expiresAt: new Date(Date.now() + 60_000).toISOString() })).json()
    assert.ok(access.expiresAt)
    await t.db.query(`UPDATE access_grant SET created_at = now() - interval '2 hours', expires_at = now() - interval '1 second' WHERE id = $1`, [access.id])
    assert.equal((await kofi.req('GET', `/v1/shared/${access.id}/content`)).statusCode, 404)
    assert.equal((await ama.share(file, (await kofi.me()).principalId, { expiresAt: '2000-01-01T00:00:00Z' })).statusCode, 400)
  })

  test('refuses unknown roles, editing one version, self-sharing, stale revisions and strangers', async () => {
    const ama = as('rules-owner')
    const kofiId = (await as('rules-reader').me()).principalId
    const file = await ama.file('b.txt', 'b')
    assert.equal((await ama.share(file, kofiId, { role: 'owner' })).statusCode, 400)
    assert.equal((await ama.share(file, kofiId, { role: 'editor' })).statusCode, 400)
    assert.equal((await ama.share(file, (await ama.me()).principalId)).statusCode, 400)
    assert.equal((await ama.share({ ...file, revision: 9 }, kofiId)).statusCode, 412)
    assert.equal((await ama.share(file, randomUUID())).statusCode, 404)
    const s = await ama.scope()
    const intruder = await as('rules-intruder').req('POST', `/v1/scopes/${s}/items/${file.id}/grants`, { principalId: kofiId, versionId: file.versionId, role: 'downloader' }, { 'if-match': '"1"' })
    assert.equal(intruder.statusCode, 404)
  })

  test('sharing the same version again replaces the earlier grant', async () => {
    const ama = as('again-owner')
    const kofi = as('again-reader')
    const kofiId = (await kofi.me()).principalId
    const file = await ama.file('c.txt', 'c')
    const first = (await ama.share(file, kofiId)).json()
    const second = (await ama.share(file, kofiId)).json()
    assert.notEqual(first.id, second.id)
    assert.equal((await kofi.req('GET', `/v1/shared/${first.id}/content`)).statusCode, 404)
    assert.equal((await kofi.req('GET', `/v1/shared/${second.id}/content`)).statusCode, 200)
    assert.equal((await kofi.shared()).length, 1)
  })

  test('the shared list comes in pages: every file once, newest first, past files in Trash', async () => {
    const ama = as('pages-owner')
    const kofi = as('pages-reader')
    const kofiId = (await kofi.me()).principalId
    const s = await ama.scope()
    const files = []
    for (const name of ['1.txt', '2.txt', '3.txt', '4.txt', '5.txt']) {
      const file = await ama.file(name, name)
      await ama.share(file, kofiId)
      files.push(file)
    }
    // Shared at the very same moment, as one bulk change would: the order must still be fixed.
    await t.db.query(`UPDATE access_grant SET created_at = '2026-12-01T10:00:00.123456Z' WHERE scope_id = $1 AND file_id = ANY($2::uuid[])`, [
      s,
      files.slice(0, 3).map((f) => f.id),
    ])
    const pages = async () => {
      const names: string[][] = []
      let cursor: string | undefined
      do {
        const r = await kofi.req('GET', '/v1/shared?limit=1' + (cursor ? '&cursor=' + cursor : ''))
        assert.equal(r.statusCode, 200, r.body)
        names.push(r.json().items.map((x: { name: string }) => x.name))
        cursor = r.json().nextCursor
      } while (cursor)
      return names
    }
    const all = await pages()
    assert.deepEqual(all.slice(0, 2), [['5.txt'], ['4.txt']])
    assert.deepEqual(all.slice(2).flat().sort(), ['1.txt', '2.txt', '3.txt'])
    assert.deepEqual((await kofi.shared()).map((x) => x.name), all.flat(), 'one page holds the same')

    // A folder that went to Trash ended the access to the file inside it.
    const folder = (await ama.req('POST', `/v1/scopes/${s}/folders`, { name: 'Old', parentId: null })).json()
    const moved = await ama.req('PATCH', `/v1/scopes/${s}/items/${files[3].id}`, { parentId: folder.id }, { 'if-match': `"${files[3].revision}"` })
    assert.equal(moved.statusCode, 200, moved.body)
    const gone = await ama.req('POST', `/v1/scopes/${s}/items/${folder.id}/trash`, undefined, { 'if-match': `"${folder.revision}"` })
    assert.equal(gone.statusCode, 200, gone.body)
    const left = await pages()
    assert.deepEqual(left[0], ['5.txt'])
    assert.deepEqual(left.flat().sort(), ['1.txt', '2.txt', '3.txt', '5.txt'])

    for (const bad of ['nonsense', Buffer.from('["x","y"]').toString('base64url'), Buffer.from('[]').toString('base64url')]) {
      const r = await kofi.req('GET', '/v1/shared?cursor=' + bad)
      assert.deepEqual([r.statusCode, r.json().code], [400, 'invalid_cursor'])
    }
    assert.equal((await kofi.req('GET', '/v1/shared?limit=201')).statusCode, 400)
  })
})

describe('invitation links', () => {
  test('a link for anyone turns into a grant for whoever signs in with it, once', async () => {
    const owner = as('inviter')
    const file = await owner.file('brief.pdf', 'the brief')
    const s = await owner.scope()
    const make = (body: object) => owner.req('POST', `/v1/scopes/${s}/items/${file.id}/invites`, body)
    assert.equal((await make({ versionId: file.versionId, anyone: true, label: 'x', role: 'editor' })).statusCode, 400)
    const r = await make({ versionId: file.versionId, anyone: true, label: 'Akosua' })
    assert.equal(r.statusCode, 201, r.body)
    const { token, id } = r.json()
    assert.ok(token.length >= 30)

    // The owner cannot claim their own link; a stranger's guess finds nothing.
    assert.equal((await owner.req('POST', '/v1/invites/claim', { token })).statusCode, 400)
    assert.equal((await as('guess').req('POST', '/v1/invites/claim', { token: 'x'.repeat(32) })).statusCode, 404)

    const akosua = as('akosua')
    const c = await akosua.req('POST', '/v1/invites/claim', { token })
    assert.equal(c.statusCode, 200, c.body)
    assert.deepEqual((await akosua.shared()).map((x) => x.name), ['brief.pdf'])
    // Claiming again is harmless for the same person and refused for anyone else.
    assert.equal((await akosua.req('POST', '/v1/invites/claim', { token })).json().accessId, c.json().accessId)
    assert.equal((await as('kweku').req('POST', '/v1/invites/claim', { token })).statusCode, 409)

    const list = (await owner.req('GET', `/v1/scopes/${s}/items/${file.id}/invites`)).json().items
    assert.deepEqual([list[0].id, list[0].state, list[0].claimedBy], [id, 'claimed', 'akosua'])
    assert.equal((await owner.req('DELETE', `/v1/scopes/${s}/items/${file.id}/invites/${id}`)).statusCode, 404, 'claimed links stay')

    // A withdrawn link stops working.
    const second = (await make({ versionId: file.versionId, anyone: true, label: 'Yaw' })).json()
    assert.equal((await owner.req('DELETE', `/v1/scopes/${s}/items/${file.id}/invites/${second.id}`)).statusCode, 204)
    assert.equal((await as('yaw').req('POST', '/v1/invites/claim', { token: second.token })).statusCode, 404)
  })
})

describe('review links and publications', () => {
  test('links resolve without sign-in to the right version and end cleanly', async () => {
    const owner = as('publisher')
    const file = await owner.file('poster.txt', 'draft one')
    const s = await owner.scope()
    const base = `/v1/scopes/${s}/items/${file.id}`
    const anon = (url: string) => t.app.inject({ method: 'GET', url })

    // Approved mode needs a publication first.
    assert.equal((await owner.req('PUT', base + '/review-link', { mode: 'approved', days: 7 })).statusCode, 400)
    const pinned = await owner.req('PUT', base + '/review-link', { mode: 'pinned', days: 7, comments: true })
    assert.equal(pinned.statusCode, 200, pinned.body)
    const review = pinned.json()
    assert.deepEqual([review.mode, review.versionId, review.comments], ['pinned', file.versionId, true])

    let info = await anon(`/v1/links/${review.token}`)
    assert.equal(info.statusCode, 200, info.body)
    assert.deepEqual([info.json().name, info.json().version.id, info.json().kind], ['poster.txt', file.versionId, 'review'])
    assert.equal((await anon(`/v1/links/${review.token}/content`)).body, 'draft one')

    const pub = (await owner.req('PUT', base + '/publication', { versionId: file.versionId, name: 'Poster.txt' })).json()
    assert.equal((await anon(`/v1/links/${pub.id}`)).json().name, 'Poster.txt')
    // Republishing keeps the address.
    assert.equal((await owner.req('PUT', base + '/publication', { versionId: file.versionId })).json().id, pub.id)

    // The owner's listing carries both links.
    const listed = (await owner.req('GET', base)).json()
    assert.equal(listed.review.token, review.token)
    assert.equal(listed.publication.id, pub.id)

    // A new review link replaces the old one.
    const latest = (await owner.req('PUT', base + '/review-link', { mode: 'latest', days: 1 })).json()
    assert.equal((await anon(`/v1/links/${review.token}`)).statusCode, 404)
    assert.equal((await anon(`/v1/links/${latest.token}`)).statusCode, 200)

    // A latest-version link never sends another version's bytes under the one it was opened with.
    const content = (version: string) => anon(`/v1/links/${latest.token}/content?version=${version}`)
    assert.equal((await content(file.versionId)).body, 'draft one')
    const edited = await owner.newVersion(file, 'draft two')
    const moved = await content(file.versionId)
    assert.deepEqual([moved.statusCode, moved.json().code], [409, 'version_changed'])
    const now = (await anon(`/v1/links/${latest.token}`)).json().version.id
    assert.notEqual(now, file.versionId)
    assert.equal((await content(now)).body, 'draft two')
    assert.equal((await anon(`/v1/links/${latest.token}/content`)).body, 'draft two', 'no version named')

    // Withdrawing ends the page; trashing ends every link.
    assert.equal((await owner.req('DELETE', base + '/publication')).statusCode, 204)
    assert.equal((await anon(`/v1/links/${pub.id}`)).statusCode, 404)
    await owner.req('POST', base + '/trash', undefined, { 'if-match': `"${edited.revision}"` })
    assert.equal((await anon(`/v1/links/${latest.token}`)).statusCode, 404)
    assert.equal((await anon('/v1/links/not-a-real-token-at-all')).statusCode, 404)
  })
})
