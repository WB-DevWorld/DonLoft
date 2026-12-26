import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import sharp from 'sharp'
import { processMediaJobs } from '../src/renditions.ts'
import { memoryStore, type BlobStore } from '../src/storage.ts'
import { setup } from './helpers.ts'

const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex')
const ORG = '5d1cb0f4-0f0c-4c50-9a57-1f7d0d6c5a69'
const DAY = 86_400_000
type Item = {
  id: string
  name: string
  revision: number
  versionId: string
  parentId: string | null
  actions: string[]
  sensitive?: { kind: string; folder?: string }
}

// A storage that browsers can reach, so an address would be given to whoever may have one.
const store = Object.assign(memoryStore() as BlobStore, {
  direct: { signRead: async () => ({ url: 'https://storage.example/x', expiresAt: new Date() }) } as unknown as BlobStore['direct'],
})
let t: Awaited<ReturnType<typeof setup<BlobStore>>>
before(async () => {
  t = await setup<BlobStore>(
    { rateLimitPerIp: 0, rateLimitPerPerson: 0, devTeams: [{ id: ORG, name: 'Harbour', members: { 'z-boss': 'owner', 'z-editor': 'member' } }] },
    store,
  )
})
after(() => t.close())

function as(person: string) {
  type M = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  const req = (method: M, url: string, payload?: unknown, extra: Record<string, string> = {}) =>
    t.app.inject({ method, url, payload: payload as never, headers: { 'x-dev-person': person, 'idempotency-key': randomUUID(), ...extra } })
  const revision = async (id: string) => (await t.db.query<{ revision: number }>('SELECT revision FROM entry WHERE id = $1', [id])).rows[0]!.revision
  const api = {
    req,
    id: async () => (await req('GET', '/v1/me')).json().principalId as string,
    home: async () => `/v1/scopes/${((await req('GET', '/v1/scopes')).json() as { id: string; kind: string }[]).find((s) => s.kind === 'personal')!.id}`,
    item: async (at: string, id: string) => (await req('GET', `${at}/items/${id}`)).json() as Item,
    async file(at: string, name: string, parentId: string | null = null, body: string | Buffer = name) {
      const data = Buffer.from(body)
      const up = (await req('POST', `${at}/uploads`, { name, parentId, bytes: data.length })).json()
      await req('PUT', `${at}/uploads/${up.id}/parts/1`, data, { 'content-type': 'application/octet-stream', 'x-part-sha256': sha(data) })
      const r = await req('POST', `${at}/uploads/${up.id}/complete`, { parts: [{ index: 1, bytes: data.length, sha256: sha(data) }] })
      assert.equal(r.statusCode, 202, r.body)
      return api.item(at, r.json().fileId)
    },
    async folder(at: string, name: string, parentId: string | null = null) {
      const r = await req('POST', `${at}/folders`, { name, parentId })
      assert.equal(r.statusCode, 201, r.body)
      return r.json() as Item
    },
    mark: async (at: string, x: Item, kind: string | null) =>
      req('PUT', `${at}/items/${x.id}/sensitivity`, { kind }, { 'if-match': `"${await revision(x.id)}"` }),
    share: async (at: string, x: Item, principalId: string, extra: object = {}) =>
      req('POST', `${at}/items/${x.id}/grants`, { principalId, role: 'downloader', ...extra }, { 'if-match': `"${await revision(x.id)}"` }),
    move: async (at: string, x: Item, parentId: string | null) =>
      req('PATCH', `${at}/items/${x.id}`, { parentId }, { 'if-match': `"${await revision(x.id)}"` }),
    names: async (access: string, parentId?: string) => {
      const r = await req('GET', `/v1/shared/${access}/items${parentId ? `?parentId=${parentId}` : ''}`)
      return r.statusCode === 200 ? (r.json().items as Item[]).map((x) => x.name) : r.statusCode
    },
    read: async (access: string, id: string) => (await req('GET', `/v1/shared/${access}/items/${id}/content`)).statusCode,
  }
  return api
}
const anyone = async (url: string) => (await t.app.inject({ method: 'GET', url })).statusCode
const daysLeft = (iso: string) => Math.round((Date.parse(iso) - Date.now()) / DAY)
const jpeg = () => sharp(Buffer.alloc(900 * 600 * 3, 120), { raw: { width: 900, height: 600, channels: 3 } }).jpeg().toBuffer()

test('marking a file closes every way in without a name, for good', async () => {
  const ama = as('z-ama'), kofi = as('z-kofi')
  const home = await ama.home()
  const f = await ama.file(home, 'passport.jpg', null, await jpeg())
  await processMediaJobs(t.db, t.store)
  const review = (await ama.req('POST', `${home}/items/${f.id}/review-links`, { mode: 'pinned', days: 7 })).json().token
  const page = (await ama.req('PUT', `${home}/items/${f.id}/publication`, { versionId: f.versionId })).json()
  const gallery = (await ama.req('PUT', `${home}/collections/${randomUUID()}`, { published: { title: 'Trip', pins: [{ itemId: f.id, versionId: f.versionId, name: 'x' }] } })).json()
  const open = (await ama.req('POST', `${home}/items/${f.id}/invites`, { anyone: true })).json().token
  const signed = (await ama.req('GET', `${home}/items/${f.id}/versions/${f.versionId}/media-links`)).json().sizes[0].url
  const ways = [`/v1/links/${review}`, `/v1/links/${review}/content`, `/v1/links/${page.id}`, `/p/${page.id}`, `/v1/links/gallery/${gallery.published.token}`, page.sizes[0].url, signed]
  for (const w of ways) assert.equal(await anyone(w), 200, w)

  const r = await ama.mark(home, f, 'identity')
  assert.equal(r.statusCode, 200, r.body)
  assert.deepEqual(r.json().sensitive, { kind: 'identity' })
  assert.ok(!r.json().actions.includes('publish'))
  for (const w of ways) assert.equal(await anyone(w), 404, w)
  assert.equal((await kofi.req('POST', '/v1/invites/claim', { token: open })).statusCode, 404)

  const refused = [
    await ama.req('POST', `${home}/items/${f.id}/review-links`, { mode: 'pinned', days: 1 }),
    await ama.req('PUT', `${home}/items/${f.id}/review-link`, { mode: 'latest', days: 1 }),
    await ama.req('PUT', `${home}/items/${f.id}/publication`, { versionId: f.versionId }),
    await ama.req('PUT', `${home}/collections/${randomUUID()}`, { published: { title: 'Trip', pins: [{ itemId: f.id, versionId: f.versionId, name: 'x' }] } }),
    await ama.req('POST', `${home}/items/${f.id}/invites`, { anyone: true }),
    await ama.req('GET', `${home}/items/${f.id}/versions/${f.versionId}/media-links`),
  ]
  for (const x of refused) assert.deepEqual([x.statusCode, x.json().code], [403, 'sensitive_item'], x.body)

  // Its owner opens it as before, through DonLoft and not by an address that works for others.
  const at = `${home}/items/${f.id}/versions/${f.versionId}/content?address=1`
  assert.equal((await ama.req('GET', at)).headers['content-type'], 'image/jpeg')
  const other = await ama.file(home, 'plain.txt')
  assert.match(String((await ama.req('GET', `${home}/items/${other.id}/versions/${other.versionId}/content?address=1`)).headers['content-type']), /address\+json/)

  // Taking the mark off opens nothing again.
  assert.equal((await ama.mark(home, f, null)).json().sensitive, undefined)
  for (const w of ways.slice(0, 6)) assert.equal(await anyone(w), 404, w)
})

test('even a link that was missed does not open a marked file', async () => {
  const ama = as('z-missed'), kofi = as('z-kofi')
  const home = await ama.home()
  const f = await ama.file(home, 'contract.txt')
  const link = (await ama.req('POST', `${home}/items/${f.id}/review-links`, { mode: 'latest', days: 7 })).json().token
  const page = (await ama.req('PUT', `${home}/items/${f.id}/publication`, { versionId: f.versionId })).json().id
  const gallery = (await ama.req('PUT', `${home}/collections/${randomUUID()}`, { published: { title: 'T', pins: [{ itemId: f.id, versionId: f.versionId, name: 'x' }] } })).json().published.token
  const invite = (await ama.req('POST', `${home}/items/${f.id}/invites`, { anyone: true })).json().token
  await t.db.query(`UPDATE entry SET sensitivity = 'legal' WHERE id = $1`, [f.id])
  for (const w of [`/v1/links/${link}`, `/v1/links/${link}/content`, `/p/${page}`, `/v1/links/gallery/${gallery}`]) assert.equal(await anyone(w), 404, w)
  assert.equal((await kofi.req('POST', '/v1/invites/claim', { token: invite })).statusCode, 404)
})

test('named people get a marked file for a limited time, and nobody else does', async () => {
  const ama = as('z-time'), kofi = as('z-kofi'), esi = as('z-esi')
  const home = await ama.home()
  const f = await ama.file(home, 'bank.txt')
  await ama.share(home, f, await kofi.id())
  assert.equal((await ama.mark(home, f, 'money')).statusCode, 200)
  // What had no end gets one.
  const before = (await ama.req('GET', `${home}/items/${f.id}/access`)).json().items[0]
  assert.equal(daysLeft(before.expiresAt), 30)

  const g = (await ama.share(home, f, await esi.id())).json()
  assert.equal(daysLeft(g.expiresAt), 7)
  assert.equal(await esi.read(g.id, f.id), 200)
  assert.equal(await kofi.read(g.id, f.id), 404)
  const in3 = new Date(Date.now() + 3 * DAY).toISOString()
  const short = (await ama.share(home, f, await esi.id(), { expiresAt: in3 })).json()
  assert.equal(daysLeft(short.expiresAt), 3)
  // Changing what someone may do does not give more time.
  assert.equal(daysLeft((await ama.share(home, f, await esi.id(), { role: 'viewer' })).json().expiresAt), 3)
  const long = await ama.share(home, f, await esi.id(), { expiresAt: new Date(Date.now() + 60 * DAY).toISOString() })
  assert.equal(long.json().code, 'sensitive_expiry')

  const abena = as('z-abena')
  const invite = (await ama.req('POST', `${home}/items/${f.id}/invites`, { email: 'z-abena@example.com', days: 30 })).json()
  assert.equal(daysLeft(invite.expiresAt), 7)
  assert.equal((await kofi.req('POST', '/v1/invites/claim', { token: invite.token })).json().code, 'wrong_recipient')
  const claimed = (await abena.req('POST', '/v1/invites/claim', { token: invite.token })).json().accessId
  assert.equal(await abena.read(claimed, f.id), 200)

  const yaw = as('z-yaw')
  await yaw.req('POST', '/v1/access-requests', { itemId: f.id })
  const asked = (await ama.req('GET', `${home}/access-requests`)).json().items[0]
  await ama.req('POST', `${home}/access-requests/${asked.id}/approve`, { role: 'viewer' })
  const all = (await ama.req('GET', `${home}/items/${f.id}/access`)).json().items as { state: string; expiresAt?: string }[]
  for (const x of all.filter((x) => x.state === 'active')) assert.ok(x.expiresAt && daysLeft(x.expiresAt) <= 30)
  await t.db.query(`UPDATE access_grant SET created_at = now() - interval '2 days', expires_at = now() - interval '1 day' WHERE id = $1`, [claimed])
  assert.equal(await abena.read(claimed, f.id), 404)
})

test('sharing a folder does not give away what is marked inside it', async () => {
  const ama = as('z-fold'), kofi = as('z-kofi'), esi = as('z-esi')
  const home = await ama.home()
  const top = await ama.folder(home, 'Staff')
  const ids = await ama.folder(home, 'IDs', top.id)
  const card = await ama.file(home, 'card.txt', ids.id)
  const plan = await ama.file(home, 'plan.txt', top.id)
  const kofis = (await ama.share(home, top, await kofi.id(), { role: 'editor' })).json().id
  assert.equal(await kofi.read(kofis, card.id), 200)

  assert.equal((await ama.mark(home, ids, 'identity')).statusCode, 200)
  assert.deepEqual((await ama.item(home, card.id)).sensitive, { kind: 'identity', folder: 'IDs' })
  assert.deepEqual(await kofi.names(kofis), ['plan.txt'])
  assert.equal(await kofi.names(kofis, ids.id), 404)
  assert.equal(await kofi.read(kofis, card.id), 404)
  assert.equal((await kofi.req('GET', `/v1/shared/find/${card.id}`)).statusCode, 404)
  assert.equal(await kofi.read(kofis, plan.id), 200)
  assert.deepEqual((await ama.req('GET', `${home}/items/${card.id}/access`)).json().inherited, [])
  // The editor can't put anything in it, or take anything out.
  assert.equal((await kofi.req('PATCH', `/v1/shared/${kofis}/items/${plan.id}`, { parentId: ids.id }, { 'if-match': `"${plan.revision}"` })).statusCode, 404)
  assert.equal((await kofi.req('PATCH', `/v1/shared/${kofis}/items/${card.id}`, { name: 'x' }, { 'if-match': `"${card.revision}"` })).statusCode, 404)
  // What a restored backup is compared with agrees.
  const reach = async (g: string) => (await t.db.query('SELECT entry_id FROM share_reach WHERE grant_id = $1', [g])).rows.map((x) => (x as { entry_id: string }).entry_id)
  assert.deepEqual(await reach(kofis), [plan.id])

  // Shared on its own, everything in it is, whatever is marked again inside.
  await ama.mark(home, card, 'legal')
  const esis = (await ama.share(home, ids, await esi.id())).json()
  assert.equal(daysLeft(esis.expiresAt), 7)
  assert.deepEqual(await esi.names(esis.id), ['card.txt'])
  assert.equal(await esi.read(esis.id, card.id), 200)
  assert.deepEqual(await reach(esis.id), [card.id])

  // Taking the mark off gives it to nobody who did not have it.
  assert.equal((await ama.mark(home, ids, null)).statusCode, 200)
  assert.equal((await ama.mark(home, card, null)).statusCode, 200)
  assert.equal(await kofi.read(kofis, card.id), 404)
  assert.deepEqual(await kofi.names(kofis), ['plan.txt'])
  assert.deepEqual(await reach(kofis), [plan.id])
  // Not even back to someone who lost it when the folder's own mark went. Sharing it again is a choice.
  assert.equal(await esi.read(esis.id, card.id), 404)
})

test('the mark goes along with a move out and a copy, and closes what is moved in', async () => {
  const ama = as('z-move')
  const home = await ama.home()
  const safe = await ama.folder(home, 'Legal')
  await ama.mark(home, safe, 'legal')
  const inside = await ama.file(home, 'will.txt', safe.id)
  assert.equal((await ama.mark(home, inside, null)).json().code, 'marked_by_folder')

  const copy = (await ama.req('POST', `${home}/items/${inside.id}/copy`, { parentId: null })).json() as Item
  assert.deepEqual(copy.sensitive, { kind: 'legal' })
  await ama.req('PATCH', `${home}/items/${copy.id}`, { name: 'copy.txt' }, { 'if-match': `"${copy.revision}"` })
  assert.deepEqual((await ama.move(home, inside, null)).json().sensitive, { kind: 'legal' })
  assert.equal((await ama.req('POST', `${home}/items/${inside.id}/invites`, { anyone: true })).json().code, 'sensitive_item')

  const box = await ama.folder(home, 'Box')
  const deed = await ama.file(home, 'deed.txt', box.id)
  const link = (await ama.req('POST', `${home}/items/${deed.id}/review-links`, { mode: 'latest', days: 30 })).json().token
  assert.equal(await anyone(`/v1/links/${link}`), 200)
  assert.equal((await ama.move(home, box, safe.id)).statusCode, 200)
  assert.equal(await anyone(`/v1/links/${link}`), 404)
  assert.equal((await ama.move(home, box, null)).statusCode, 200)
  assert.equal(await anyone(`/v1/links/${link}`), 404)

  // Trash and back.
  const f = await ama.item(home, inside.id)
  const gone = await ama.req('POST', `${home}/items/${f.id}/trash`, undefined, { 'if-match': `"${f.revision}"` })
  const back = await ama.req('POST', `${home}/items/${f.id}/restore`, undefined, { 'if-match': `"${gone.json().revision}"` })
  assert.deepEqual(back.json().sensitive, { kind: 'legal' })
})

test('in a team an editor can mark, and only a manager can take it off or see who opened it', async () => {
  const boss = as('z-boss'), editor = as('z-editor'), kofi = as('z-kofi')
  const scope = (await boss.req('POST', '/v1/team/workspace')).json().workspace.scopeId
  const at = `/v1/scopes/${scope}`
  await editor.req('GET', '/v1/team')
  assert.equal((await boss.req('PUT', `${at}/team/members/${await editor.id()}`, { access: 'editor' })).statusCode, 204)
  const f = await editor.file(at, 'payslip.txt')
  assert.equal((await editor.mark(at, f, 'money')).statusCode, 200)
  assert.equal((await editor.mark(at, f, null)).json().code, 'managers_only')
  assert.equal((await editor.mark(at, f, 'legal')).statusCode, 200)
  assert.equal((await kofi.mark(at, f, 'money')).statusCode, 404)

  const read = `${at}/items/${f.id}/versions/${f.versionId}/content`
  await editor.req('GET', read, undefined, { range: 'bytes=0-1' })
  await editor.req('GET', read, undefined, { range: 'bytes=2-3' })
  await boss.req('GET', read)
  const seen = await boss.req('GET', `${at}/items/${f.id}/opens`)
  assert.deepEqual((seen.json().items as { name: string; how: string; member: boolean }[]).map((x) => [x.name, x.how, x.member]).sort(), [
    ['z-boss', 'download', true],
    ['z-editor', 'download', true],
  ])
  assert.equal((await editor.req('GET', `${at}/items/${f.id}/opens`)).statusCode, 404)
  assert.equal((await kofi.req('GET', `${at}/items/${f.id}/opens`)).statusCode, 404)
  assert.equal((await boss.mark(at, f, null)).statusCode, 200)
})

test('an app gets a marked file for a week at most', async () => {
  const ama = as('z-app')
  const home = await ama.home()
  const scope = randomUUID(), workload = randomUUID()
  await t.db.query(`INSERT INTO principal (id, kind) VALUES ($1, 'workload')`, [workload])
  await t.db.query(`INSERT INTO storage_scope (id, kind, label, owner_ref) VALUES ($1, 'application', 'Books', $2)`, [scope, `app:${scope}`])
  await t.db.query(`INSERT INTO scope_binding (scope_id, principal_id, role) VALUES ($1, $2, 'owner')`, [scope, await ama.id()])
  await t.db.query(`INSERT INTO connected_app (scope_id, principal_id, issuer, accesslobby_id, created_by, last_seen_at) VALUES ($1, $2, 'i', $3, $4, now())`, [
    scope,
    workload,
    randomUUID(),
    await ama.id(),
  ])
  const f = await ama.file(home, 'invoice.txt')
  const give = async () => {
    const r = await ama.req('POST', `${home}/items/${f.id}/handoffs`, { appId: scope, versionId: f.versionId, days: 90 })
    assert.equal(r.statusCode, 201, r.body)
    return daysLeft(r.json().expiresAt)
  }
  assert.equal(await give(), 90)
  await ama.mark(home, f, 'money')
  assert.equal(daysLeft((await ama.req('GET', `${home}/handoffs`)).json().items[0].expiresAt), 7)
  assert.equal(await give(), 7)
})
