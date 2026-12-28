// Client approval: an answer given through a review link, tied to the exact version.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { setup } from './helpers.ts'

let t: Awaited<ReturnType<typeof setup>>
before(async () => {
  t = await setup({ rateLimitPerIp: 0, rateLimitPerPerson: 0 })
})
after(() => t.close())

const sha = (text: string) => createHash('sha256').update(text).digest('hex')
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

async function owner(name: string, text = 'first') {
  const s = await t.as(name).scope()
  const req = (method: Method, path: string, payload?: object, extra = {}) =>
    t.app.inject({ method, url: `/v1/scopes/${s}${path}`, payload, headers: { 'x-dev-person': name, 'idempotency-key': randomUUID(), ...extra } })
  const revision = async (id: string) => ({ 'if-match': `"${(await req('GET', `/items/${id}`)).json().revision}"` })
  async function upload(path: string, body: object, bytes: string) {
    const u = await req('POST', path, { bytes: bytes.length, ...body })
    assert.equal(u.statusCode, 201, u.body)
    const at = `/uploads/${u.json().id}`
    await t.app.inject({
      method: 'PUT',
      url: `/v1/scopes/${s}${at}/parts/1`,
      payload: Buffer.from(bytes),
      headers: { 'x-dev-person': name, 'content-type': 'application/octet-stream', 'x-part-sha256': sha(bytes) },
    })
    const r = await req('POST', at + '/complete', { parts: [{ index: 1, bytes: bytes.length, sha256: sha(bytes) }] })
    assert.ok(r.statusCode < 300, r.body)
    return r.json().fileId as string
  }
  const id = await upload('/uploads', { name: 'logo.txt', parentId: null }, text)
  const at = `/items/${id}`
  return {
    s,
    id,
    at,
    req,
    revision: () => revision(id),
    replace: async (bytes: string) => upload('/uploads', { fileId: id, expectedRevision: (await req('GET', at)).json().revision }, bytes),
    link: async (body: object = {}) => {
      const r = await req('POST', at + '/review-links', { mode: 'pinned', days: 7, answers: true, ...body })
      assert.equal(r.statusCode, 201, r.body)
      return r.json() as { id: string; token: string; answers: boolean }
    },
    answers: async () => (await req('GET', at + '/answers')).json().items,
    version: async () => (await req('GET', at)).json().versionId as string,
  }
}
const see = (token: string, headers = {}) => t.app.inject({ method: 'GET', url: `/v1/links/${token}`, headers })
const answer = (token: string, body: object, headers = {}, remoteAddress = '10.0.0.1') =>
  t.app.inject({ method: 'POST', url: `/v1/links/${token}/answers`, payload: { id: randomUUID(), answer: 'approved', name: 'Kofi', ...body }, headers, remoteAddress })
const code = (r: { statusCode: number; json: () => { code: string } }) => [r.statusCode, r.json().code]

test('a client approves the version they were shown, and it is kept with its digest', async () => {
  const o = await owner('approve')
  const link = await o.link({ label: 'Ama' })
  assert.equal(link.answers, true)
  const page = (await see(link.token)).json()
  assert.equal(page.answers, true)
  assert.equal(page.answered, undefined)
  const r = await answer(link.token, { versionId: page.version.id, note: 'Lovely' })
  assert.equal(r.statusCode, 201, r.body)
  assert.deepEqual(Object.keys(r.json()).sort(), ['answer', 'createdAt', 'name'])
  const [a, ...more] = await o.answers()
  assert.equal(more.length, 0)
  assert.deepEqual(
    [a.answer, a.name, a.note, a.versionId, a.versionNumber, a.sha256, a.fileName, a.linkId, a.label],
    ['approved', 'Kofi', 'Lovely', page.version.id, 1, sha('first'), 'logo.txt', link.id, 'Ama'],
  )
  // Others with the link see who answered, not what was written to the owner.
  const again = await see(link.token)
  assert.equal(again.json().answered.name, 'Kofi')
  assert.ok(!again.body.includes('Lovely') && !again.body.includes('Ama'))
  const log = (await o.req('GET', '/activity')).json().items as { action: string; by: string; detail: object }[]
  assert.ok(log.some((x) => x.action === 'review.approved' && x.by === 'guest'))
  const out = await t.db.query<{ payload: object }>(`SELECT payload FROM outbox WHERE event_type = 'review.answered' AND scope_id = $1`, [o.s])
  assert.deepEqual(out.rows[0]!.payload, { versionId: page.version.id, linkId: link.id, answer: 'approved' })
})

test('an answer never carries over to a later version', async () => {
  const o = await owner('later')
  const link = await o.link({ mode: 'latest' })
  const first = await o.version()
  assert.equal((await answer(link.token, { versionId: first })).statusCode, 201)
  await o.replace('second')
  const page = (await see(link.token)).json()
  assert.notEqual(page.version.id, first)
  assert.equal(page.answered, undefined, 'the new version has no answer')
  assert.deepEqual(code(await answer(link.token, { versionId: first })), [409, 'version_changed'], 'nor can the old one be answered now')
  assert.equal((await answer(link.token, { versionId: page.version.id, answer: 'changes', note: 'Darker' })).statusCode, 201)
  assert.deepEqual(
    (await o.answers()).map((a: { answer: string; versionNumber: number; sha256: string }) => [a.answer, a.versionNumber, a.sha256]),
    [['changes', 2, sha('second')], ['approved', 1, sha('first')]],
  )
})

test('asking for changes needs words, and a name is always needed', async () => {
  const o = await owner('words')
  const link = await o.link()
  const versionId = await o.version()
  for (const bad of [{ answer: 'changes' }, { answer: 'changes', note: '  ' }, { name: ' ' }, { answer: 'maybe' }, { name: 'x'.repeat(81) }])
    assert.equal((await answer(link.token, { versionId, ...bad })).statusCode, 400, JSON.stringify(bad))
  assert.deepEqual(await o.answers(), [])
})

test('sending the same answer again saves it once, and a changed mind is added next to it', async () => {
  const o = await owner('again')
  const link = await o.link()
  const same = { id: randomUUID(), versionId: await o.version() }
  const [a, b] = await Promise.all([answer(link.token, same), answer(link.token, same)])
  assert.deepEqual([a.statusCode, b.statusCode], [201, 201])
  assert.deepEqual(a.json(), b.json())
  assert.deepEqual(code(await answer(link.token, { ...same, answer: 'changes', note: 'No' })), [409, 'duplicate'])
  assert.equal((await answer(link.token, { versionId: same.versionId, answer: 'changes', note: 'Wait' })).statusCode, 201)
  assert.deepEqual((await o.answers()).map((x: { answer: string }) => x.answer), ['changes', 'approved'])
  assert.equal((await see(link.token)).json().answered.answer, 'changes')
})

test('only a live link that asks, opened with its password, takes an answer', async () => {
  const o = await owner('closed')
  const versionId = await o.version()
  const silent = await o.link({ answers: false })
  assert.equal((await see(silent.token)).json().answers, undefined)
  assert.deepEqual(code(await answer(silent.token, { versionId })), [404, 'answers_off'])
  await o.req('PUT', o.at + '/publication', { versionId })
  const { publication } = (await o.req('GET', o.at)).json()
  assert.deepEqual(code(await answer(publication.id, { versionId })), [404, 'answers_off'])
  const locked = await o.link({ password: 'open sesame' })
  assert.deepEqual(code(await answer(locked.token, { versionId })), [403, 'password_required'])
  const open = await t.app.inject({ method: 'POST', url: `/v1/links/${locked.token}/unlock`, payload: { password: 'open sesame' } })
  const cookie = String(open.headers['set-cookie']).split(';')[0]!
  assert.equal((await answer(locked.token, { versionId }, { cookie })).statusCode, 201)
  const link = await o.link()
  // An answer's ID says nothing about another link's answers.
  const [known] = await o.answers()
  assert.deepEqual(code(await answer(link.token, { id: known.id, versionId })), [409, 'duplicate'])
  await o.req('DELETE', `${o.at}/review-links/${link.id}`)
  assert.equal((await answer(link.token, { versionId })).statusCode, 404)
})

test('someone else cannot read the answers', async () => {
  const o = await owner('private-answers')
  const link = await o.link()
  await answer(link.token, { versionId: await o.version() })
  const url = `/v1/scopes/${o.s}${o.at}/answers`
  assert.equal((await t.app.inject({ method: 'GET', url })).statusCode, 401)
  assert.equal((await t.as('nosy').get(url)).statusCode, 404)
})

test('with the downloads used up a client can still answer, and not read the file', async () => {
  const o = await owner('spent')
  const link = await o.link({ maxDownloads: 1 })
  assert.equal((await t.app.inject({ method: 'GET', url: `/v1/links/${link.token}/content` })).statusCode, 200)
  const page = (await see(link.token)).json()
  assert.equal(page.spent, true)
  assert.equal((await t.app.inject({ method: 'GET', url: `/v1/links/${link.token}/content` })).statusCode, 403)
  assert.equal((await answer(link.token, { versionId: page.version.id })).statusCode, 201)
})

test('answers outlive their link, and go when the file is deleted for good', async () => {
  const o = await owner('gone')
  const link = await o.link()
  await answer(link.token, { versionId: await o.version() })
  await o.req('DELETE', `${o.at}/review-links/${link.id}`)
  assert.equal((await o.answers()).length, 1)
  const trashed = await o.req('POST', o.at + '/trash', undefined, await o.revision())
  assert.ok(trashed.statusCode < 300, trashed.body)
  const purged = await o.req('DELETE', o.at, undefined, { 'if-match': `"${trashed.json().revision}"` })
  assert.ok(purged.statusCode < 300, purged.body)
  assert.equal((await t.db.query('SELECT 1 FROM link_answer WHERE scope_id = $1', [o.s])).rowCount, 0)
})

test('an approved version is kept when earlier versions are removed', async () => {
  const o = await owner('tidy')
  const link = await o.link()
  const first = await o.version()
  assert.equal((await answer(link.token, { versionId: first })).statusCode, 201)
  assert.equal((await o.req('DELETE', `${o.at}/review-links/${link.id}`)).statusCode, 204)
  await o.replace('second')
  await o.replace('third')
  const r = await o.req('POST', o.at + '/versions/remove', { keepLatest: 1, expectedVersions: 1 })
  assert.ok(r.statusCode < 300, r.body)
  const [a] = await o.answers()
  assert.deepEqual([a.versionId, a.sha256], [first, sha('first')])
  const left = await t.db.query<{ n: number }>('SELECT sequence::int AS n FROM file_version WHERE scope_id = $1 AND removed_at IS NULL ORDER BY sequence', [o.s])
  assert.deepEqual(left.rows.map((v) => v.n), [1, 3])
})

test('one address cannot flood a link', async () => {
  const o = await owner('flood')
  const link = await o.link()
  const versionId = await o.version()
  let last = 0
  for (let i = 0; i < 31; i++) last = (await answer(link.token, { versionId }, {}, '10.9.9.9')).statusCode
  assert.equal(last, 429)
})

test('an answer waits for the owner until they saw it or there is a newer version', async () => {
  const o = await owner('waits')
  const { token } = await o.link({ mode: 'latest' })
  const waits = async () =>
    (await t.app.inject({ method: 'GET', url: '/v1/waiting', headers: { 'x-dev-person': 'waits' } })).json().items as {
      kind: string; name: string; who: string; count: number; answer: string; at: string
    }[]
  const say = async (body: object) => assert.equal((await answer(token, { versionId: await o.version(), ...body })).statusCode, 201)
  const list = async () => (await waits()).map((x) => [x.kind, x.name, x.who, x.count, x.answer])
  await say({ answer: 'changes', note: 'Darker' })
  assert.deepEqual(await list(), [['answers', 'logo.txt', 'Kofi', 1, 'changes']])
  await say({ name: 'Esi' })
  assert.deepEqual(await list(), [['answers', 'logo.txt', 'Esi', 2, 'approved']], 'the newest one is named')
  const seen = await t.app.inject({
    method: 'POST', url: '/v1/waiting/seen', headers: { 'x-dev-person': 'waits', 'idempotency-key': randomUUID() },
    payload: { scopeId: o.s, kind: 'answers', itemId: o.id, until: (await waits())[0]!.at },
  })
  assert.equal(seen.statusCode, 204, seen.body)
  assert.deepEqual(await list(), [])
  await say({ answer: 'changes', note: 'Darker still' })
  assert.equal((await list()).length, 1)
  await o.replace('second')
  assert.deepEqual(await list(), [], 'the new version is the reply')
})
