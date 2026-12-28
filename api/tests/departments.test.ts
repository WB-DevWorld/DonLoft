// Department folders: only their members and the managers know what is in them.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { built, operations } from './contract.ts'
import { setup } from './helpers.ts'

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')
const ORG = '7b0f2c11-5a55-4d0c-8f0e-2f6f7f5b1a01'
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
type Item = { id: string; name: string; revision: number; versionId: string; parentId: string | null; actions: string[]; department?: true }

let t: Awaited<ReturnType<typeof setup>>
let S = ''
/** Boss manages the team. In "Finance": clerk edits (a viewer elsewhere), reader only reads (an editor elsewhere). Other edits the workspace. */
const ids: Record<string, string> = {}
before(async () => {
  t = await setup({
    rateLimitPerIp: 0,
    rateLimitPerPerson: 0,
    devTeams: [{ id: ORG, name: 'Harbour', members: { boss: 'owner', clerk: 'member', reader: 'member', other: 'member' } }],
  })
  S = `/v1/scopes/${(await call('boss', 'POST', '/v1/team/workspace')).json().workspace.scopeId}`
  for (const p of ['boss', 'clerk', 'reader', 'other', 'outsider']) {
    ids[p] = (await call(p, 'GET', '/v1/me')).json().principalId
    await call(p, 'GET', '/v1/team')
  }
  for (const [p, access] of [['clerk', 'viewer'], ['reader', 'editor'], ['other', 'editor']] as const) await join(p, access)
  assert.ok((await call('boss', 'PATCH', `${S}/team`, { outsideSharing: 'editors' })).statusCode < 300)
})
after(() => t.close())

const call = (person: string, method: Method, url: string, payload?: unknown, extra: Record<string, string> = {}) =>
  t.app.inject({ method, url, payload: payload as never, headers: { 'x-dev-person': person, 'idempotency-key': randomUUID(), ...extra } })
const join = async (person: string, access: string) => assert.equal((await call('boss', 'PUT', `${S}/team/members/${ids[person]}`, { access })).statusCode, 204)
const revision = async (id: string) => (await t.db.query<{ revision: number }>('SELECT revision FROM entry WHERE id = $1', [id])).rows[0]!.revision
const match = async (id: string) => ({ 'if-match': `"${await revision(id)}"` })
const as = (members: Record<string, 'viewer' | 'editor'>) => Object.entries(members).map(([p, access]) => ({ id: ids[p], access }))
const department = async (name: string, members: Record<string, 'viewer' | 'editor'> = { clerk: 'editor', reader: 'viewer' }) => {
  const r = await call('boss', 'POST', `${S}/departments`, { name, members: as(members) })
  assert.equal(r.statusCode, 201, r.body)
  return r.json().folderId as string
}
const folder = async (person: string, name: string, parentId: string | null = null) => {
  const r = await call(person, 'POST', `${S}/folders`, { name, parentId })
  assert.equal(r.statusCode, 201, r.body)
  return r.json() as Item
}
async function file(person: string, name: string, parentId: string | null, at = S) {
  const data = Buffer.from(name)
  const up = await call(person, 'POST', `${at}/uploads`, { name, parentId, bytes: data.length })
  assert.equal(up.statusCode, 201, up.body)
  const one = `${at}/uploads/${up.json().id}`
  await call(person, 'PUT', `${one}/parts/1`, data, { 'content-type': 'application/octet-stream', 'x-part-sha256': sha(data) })
  const done = await call(person, 'POST', `${one}/complete`, { parts: [{ index: 1, bytes: data.length, sha256: sha(data) }] })
  assert.equal(done.statusCode, 202, done.body)
  return (await call(person, 'GET', `${at}/items/${done.json().fileId}`)).json() as Item
}
const sees = async (person: string, id: string) => (await call(person, 'GET', `${S}/items/${id}`)).statusCode
const names = async (person: string, query: string) => {
  const r = await call(person, 'GET', `${S}/items?${query}`)
  return r.statusCode === 200 ? (r.json().items as Item[]).map((x) => x.name).sort() : r.statusCode
}
const move = async (person: string, id: string, parentId: string | null) => call(person, 'PATCH', `${S}/items/${id}`, { parentId }, await match(id))
const share = async (person: string, id: string, to: string) =>
  call(person, 'POST', `${S}/items/${id}/grants`, { principalId: ids[to], role: 'downloader' }, await match(id))
const review = async (person: string, id: string) => {
  const r = await call(person, 'POST', `${S}/items/${id}/review-links`, { mode: 'latest', days: 7 }, await match(id))
  assert.equal(r.statusCode, 201, r.body)
  return r.json() as { id: string; token: string }
}
const opens = async (token: string) => (await t.app.inject({ method: 'GET', url: `/v1/links/${token}` })).statusCode

test('every route that names an item refuses a colleague outside its department, and changes need an editor there', async () => {
  const dep = await department('Finance')
  const f = await file('clerk', 'salaries.txt', dep)
  const link = await review('clerk', f.id)
  const uuid = randomUUID()
  /** What to send to each route with an item in it. */
  const bodies: Record<string, unknown> = {
    'PATCH /items/{}': { name: 'x.txt' },
    'POST /items/{}/versions/remove': { keepLatest: 1, expectedVersions: 0 },
    'PUT /items/{}/sensitivity': { kind: 'money' },
    'POST /items/{}/restore': {},
    'POST /items/{}/copy': { parentId: null },
    'PUT /items/{}/marks': { starred: true },
    'PUT /items/{}/versions/{}/about': { credit: 'Me' },
    'POST /items/{}/grants': { principalId: ids.outsider, role: 'viewer' },
    'POST /items/{}/invites': { anyone: true, label: 'x' },
    'POST /items/{}/review-links': { mode: 'latest', days: 7 },
    'PATCH /items/{}/review-links/{}': { label: 'x' },
    'PUT /items/{}/review-link': { mode: 'latest', days: 7 },
    'PUT /items/{}/publication': { versionId: f.versionId },
    'POST /items/{}/handoffs': { appId: uuid, versionId: f.versionId, days: 7 },
  }
  /** Only apps have these, in their own workspace. Any person is refused, whatever the item. */
  const APPS = ['POST /items/{}/holds', 'PUT /items/{}/versions/{}/renditions/{}/{}']
  const fill = (path: string) =>
    path
      .replace('{scopeId}', S.split('/')[3]!)
      .replace('{itemId}', f.id)
      .replace('{versionId}', f.versionId)
      .replace('{linkId}', link.id)
      .replace('{variant}', 'thumb')
      .replace('{profile}', 'photos')
      .replace(/\{\w+\}/g, uuid)
  const seen: string[] = []
  const check = async (person: string, only: (method: string, short: string) => boolean) => {
    for (const [path, item] of Object.entries(built.paths as Record<string, object>)) {
      if (!path.startsWith('/v1/scopes/{scopeId}/items/{itemId}')) continue
      for (const m of ['get', 'post', 'put', 'patch', 'delete']) {
        if (!(m in item)) continue
        const method = m.toUpperCase() as Method
        const short = `${method} ${path.slice('/v1/scopes/{scopeId}'.length).replace(/\{\w+\}/g, '{}')}`
        if (APPS.includes(short) || !only(method, short)) continue
        const r = await call(person, method, fill(path), bodies[short], await match(f.id))
        assert.equal(r.statusCode, 404, `${person}: ${short} answered ${r.statusCode} ${r.body.slice(0, 200)}`)
        seen.push(short)
      }
    }
  }
  await check('other', () => true)
  assert.equal(new Set(seen).size, operations(built).filter((o) => o.key.includes(' /v1/scopes/{}/items/{}')).length - APPS.length)
  assert.ok(seen.length > 25)
  await check('outsider', () => true)
  // Someone who only reads in the department has their own stars and nothing else to change.
  await check('reader', (method, short) => method !== 'GET' && short !== 'PUT /items/{}/marks')
  await check('reader', (_m, short) => short === 'GET /items/{}/opens')
  await check('reader', (_m, short) => short === 'GET /items/{}/answers' || short === 'GET /items/{}/receipts')

  // The refusals say nothing about whether the item exists: the same words as for one that does not.
  const [there, nowhere] = [await call('other', 'GET', `${S}/items/${f.id}`), await call('other', 'GET', `${S}/items/${uuid}`)]
  assert.deepEqual([there.json().code, there.json().message], [nowhere.json().code, nowhere.json().message])

  // The same requests by those who may: nothing above was refused for another reason.
  for (const [person, method, path, body] of [
    ['boss', 'GET', '', undefined],
    ['reader', 'GET', `/versions/${f.versionId}/content`, undefined],
    ['reader', 'PUT', '/marks', { starred: true }],
    ['clerk', 'PUT', `/versions/${f.versionId}/about`, { credit: 'Me' }],
    ['clerk', 'PUT', '/sensitivity', { kind: 'money' }],
    ['clerk', 'PATCH', '', { name: 'pay.txt' }],
    ['clerk', 'POST', '/copy', { parentId: dep, name: 'pay (copy).txt' }],
  ] as const) {
    const r = await call(person, method, `${S}/items/${f.id}${path}`, body, await match(f.id))
    assert.ok(r.statusCode < 300, `${person} ${method} ${path}: ${r.statusCode} ${r.body}`)
  }

  // Routes that take the item in the body, or something that belongs to it.
  const thread = { id: randomUUID(), messageId: randomUUID(), text: 'Hi', itemId: f.id, versionId: f.versionId }
  assert.equal((await call('clerk', 'POST', `${S}/threads`, thread)).statusCode, 201)
  const request = (folderId: string) => ({ title: 'Receipts', folderId, expiresAt: new Date(Date.now() + 86_400_000).toISOString() })
  const asked = randomUUID()
  assert.ok((await call('clerk', 'PUT', `${S}/requests/${asked}`, request(dep))).statusCode < 300)
  const up = (await call('clerk', 'POST', `${S}/uploads`, { name: 'new.txt', parentId: dep, bytes: 3 })).json().id as string
  const tries: [Method, string, unknown?][] = [
    ['POST', '/folders', { name: 'In', parentId: dep }],
    ['POST', '/uploads', { name: 'a.txt', parentId: dep, bytes: 1 }],
    ['POST', '/uploads', { fileId: f.id, expectedRevision: await revision(f.id), bytes: 1 }],
    ['GET', `/uploads/${up}`],
    ['DELETE', `/uploads/${up}`],
    ['POST', '/threads', { ...thread, id: randomUUID(), messageId: randomUUID() }],
    ['POST', `/threads/${thread.id}/messages`, { id: randomUUID(), text: 'Me too' }],
    ['PUT', `/threads/${thread.id}`, { resolved: true }],
    ['PUT', `/requests/${randomUUID()}`, request(dep)],
    ['PUT', `/requests/${asked}`, request(dep)],
    ['DELETE', `/requests/${asked}`],
    ['PUT', `/departments/${dep}`, { members: [] }],
    ['DELETE', `/departments/${dep}`],
    ['GET', `/cleanup/versions?keepLatest=1&fileId=${f.id}`],
  ]
  for (const [method, path, body] of tries) {
    const r = await call('other', method, `${S}${path}`, body)
    if (path.startsWith('/cleanup')) assert.ok(!r.body.includes(f.id) && !r.body.includes('pay.txt'), r.body)
    else assert.equal(r.statusCode, 404, `${method} ${path} answered ${r.statusCode} ${r.body}`)
  }
  assert.deepEqual(await names('other', `parentId=${dep}&view=all`), await names('other', `parentId=${uuid}&view=all`))
  const pin = { title: 'C', description: '', pins: [{ itemId: f.id, versionId: f.versionId, name: 'x' }] }
  const collection = await call('other', 'PUT', `${S}/collections/${randomUUID()}`, { draft: pin })
  assert.ok(collection.statusCode >= 400, collection.body)

  // No list, search, count or history names it either.
  const loose = await file('other', 'open.txt', null)
  const lists = ['/items?view=all', '/items?view=private', '/items?view=recent', '/items?view=starred', '/items?view=shared', '/items?view=public', '/items?view=trash', '/items?query=pay&view=all', '/activity', '/threads', '/requests', '/access-requests', '/handoffs', '/collections', '/departments', '/cleanup', '/references']
  for (const path of lists) {
    const r = await call('other', 'GET', `${S}${path}`)
    assert.ok(r.statusCode === 200 || r.statusCode === 404, `${path}: ${r.statusCode}`)
    for (const word of [f.id, dep, 'pay.txt', 'salaries', 'Finance', 'Receipts']) assert.ok(!r.body.includes(word), `${path} shows ${word}`)
  }
  assert.ok((await call('other', 'GET', `${S}/items?view=all`)).body.includes(loose.id), 'their own things are still there')
  assert.deepEqual(await names('reader', `parentId=${dep}`), ['pay (copy).txt', 'pay.txt'])
  assert.ok((await call('reader', 'GET', `${S}/activity`)).body.includes(f.id))
})

test('the role in the department counts there, and the role in the workspace outside it', async () => {
  const dep = await department('Sales')
  const inside = await folder('clerk', 'Quotes', dep)
  assert.equal((await call('clerk', 'POST', `${S}/folders`, { name: 'Outside', parentId: null })).statusCode, 404, 'a viewer of the workspace')
  assert.equal((await call('reader', 'POST', `${S}/folders`, { name: 'No', parentId: inside.id })).statusCode, 404, 'only reads here')
  await folder('reader', 'Yes')
  assert.equal(await sees('boss', inside.id), 200, 'a manager needs no membership')
  const seen = async (person: string, id: string) => (await call(person, 'GET', `${S}/items/${id}`)).json() as Item
  assert.equal((await seen('clerk', dep)).department, true)
  assert.ok((await seen('clerk', inside.id)).actions.includes('manage'))
  assert.ok(!(await seen('reader', inside.id)).actions.includes('manage'))
  assert.equal((await seen('clerk', inside.id)).department, undefined)
})

test('only managers make, change, move, trash or open up a department', async () => {
  const members = as({ clerk: 'editor' })
  for (const p of ['clerk', 'reader', 'other', 'outsider']) assert.equal((await call(p, 'POST', `${S}/departments`, { name: 'Mine', members })).statusCode, 404)
  const dep = await department('Logistics')
  const f = await file('clerk', 'route.txt', dep)
  for (const [method, path, body] of [
    ['PATCH', '', { name: 'Ours' }],
    ['POST', '/trash', undefined],
  ] as const) {
    const r = await call('clerk', method, `${S}/items/${dep}${path}`, body, await match(dep))
    assert.ok([403, 404].includes(r.statusCode), `${method} ${path}: ${r.statusCode}`)
  }
  const top = await folder('other', 'Plain')
  assert.ok((await move('boss', dep, top.id)).statusCode >= 400, 'it stays at the top')
  assert.equal((await call('boss', 'PATCH', `${S}/items/${dep}`, { name: 'Transport' }, await match(dep))).statusCode, 200)

  const put = (id: string, m: unknown) => call('boss', 'PUT', `${S}/departments/${id}`, { members: m })
  const sub = await folder('other', 'Inner', top.id)
  assert.equal((await put(sub.id, members)).json().code, 'not_at_top')
  assert.equal((await put((await file('other', 'note.txt', null)).id, members)).json().code, 'not_a_folder')
  assert.equal((await put(dep, as({ outsider: 'viewer' }))).json().code, 'not_a_member')
  assert.equal((await put(dep, as({ boss: 'editor' }))).json().code, 'manager_role')
  assert.equal((await put(dep, [...members, ...members])).json().code, 'duplicate_member')

  // A department goes to the trash and back whole, still closed to the others.
  assert.ok((await call('boss', 'POST', `${S}/items/${dep}/trash`, undefined, await match(dep))).statusCode < 300)
  assert.ok(!((await names('other', 'view=trash')) as string[]).includes('Transport'))
  assert.equal((await call('clerk', 'POST', `${S}/items/${dep}/restore`, {}, await match(dep))).statusCode, 403)
  assert.ok((await call('boss', 'POST', `${S}/items/${dep}/restore`, {}, await match(dep))).statusCode < 300)
  assert.deepEqual([await sees('clerk', f.id), await sees('other', f.id)], [200, 404])

  assert.equal((await call('clerk', 'DELETE', `${S}/departments/${dep}`)).statusCode, 404)
  assert.equal((await call('boss', 'DELETE', `${S}/departments/${dep}`)).statusCode, 204)
  assert.deepEqual([await sees('other', dep), await sees('other', f.id)], [200, 200], 'an ordinary folder now')
  assert.equal((await call('boss', 'DELETE', `${S}/departments/${dep}`)).statusCode, 404)
})

test('making a folder a department ends what colleagues outside it had, and nothing of its members', async () => {
  const top = await folder('other', 'Operations')
  const f = await file('other', 'plan.txt', top.id)
  assert.equal((await share('reader', f.id, 'outsider')).statusCode, 201)
  const mine = await review('other', f.id)
  const theirs = await review('reader', f.id)
  const invite = (await call('other', 'POST', `${S}/items/${f.id}/invites`, { anyone: true, label: 'x' }, await match(f.id))).json()
  assert.deepEqual([await opens(mine.token), await opens(theirs.token)], [200, 200])

  const r = await call('boss', 'PUT', `${S}/departments/${top.id}`, { members: as({ reader: 'editor', clerk: 'viewer' }) })
  assert.equal(r.statusCode, 200, r.body)
  assert.deepEqual(r.json().members.map((m: { id: string; access: string }) => [m.id, m.access]).sort(), [[ids.reader, 'editor'], [ids.clerk, 'viewer']].sort())
  assert.equal(await sees('other', f.id), 404)
  assert.deepEqual([await opens(mine.token), await opens(theirs.token)], [404, 200])
  assert.ok((await call('outsider', 'POST', '/v1/invites/claim', { token: invite.token })).statusCode >= 400)

  // Taken out of the department: the same for them.
  await call('boss', 'PUT', `${S}/departments/${top.id}`, { members: as({ clerk: 'viewer' }) })
  assert.deepEqual([await sees('reader', f.id), await opens(theirs.token)], [404, 404])

  const list = (await call('clerk', 'GET', `${S}/departments`)).json().items as { folderId: string; access: string }[]
  assert.equal(list.find((d) => d.folderId === top.id)?.access, 'viewer')
  assert.ok(!(await call('reader', 'GET', `${S}/departments`)).body.includes(top.id))
})

test('moving and copying across the edge of a department', async () => {
  const dep = await department('Marketing')
  const top = await folder('reader', 'Shelf')
  const f = await file('clerk', 'logo.txt', dep)
  assert.equal((await move('clerk', f.id, top.id)).statusCode, 404, 'only reads outside')
  assert.equal((await move('reader', f.id, top.id)).statusCode, 404, 'only reads inside')
  assert.equal((await call('reader', 'POST', `${S}/items/${f.id}/copy`, { parentId: null })).statusCode, 404, 'a reader copies nothing out')
  const loose = await file('other', 'loose.txt', top.id)
  const link = await review('other', loose.id)
  assert.equal((await move('other', loose.id, dep)).statusCode, 404)
  assert.equal(await opens(link.token), 200)
  assert.equal((await move('boss', loose.id, dep)).statusCode, 200)
  assert.deepEqual([await sees('other', loose.id), await sees('clerk', loose.id), await opens(link.token)], [404, 200, 404])

  // A folder moved in takes everything in it along, and out again opens it.
  const deep = await folder('other', 'Deep', (await folder('other', 'Box', top.id)).id)
  const low = await file('other', 'low.txt', deep.id)
  assert.equal((await move('boss', deep.parentId!, dep)).statusCode, 200)
  assert.equal(await sees('other', low.id), 404)
  assert.equal((await move('boss', deep.parentId!, null)).statusCode, 200)
  assert.equal(await sees('other', low.id), 200)
})

test('leaving the team, or no longer managing it, ends the place in departments', async () => {
  const dep = await department('People')
  const f = await file('clerk', 'contract.txt', dep)
  const link = await review('clerk', f.id)
  assert.equal((await call('boss', 'PUT', `${S}/team/members/${ids.clerk}`, { access: 'none' })).statusCode, 204)
  assert.equal(await opens(link.token), 404)
  await join('clerk', 'editor')
  assert.equal(await sees('clerk', f.id), 404, 'coming back does not bring the department back')
  assert.equal((await t.db.query('SELECT 1 FROM department_member WHERE principal_id = $1', [ids.clerk])).rows.length, 0)
})

test('a personal workspace has no departments, and repeating a request makes one', async () => {
  const mine = `/v1/scopes/${((await call('outsider', 'GET', '/v1/scopes')).json() as { id: string }[])[0]!.id}`
  assert.equal((await call('outsider', 'GET', `${mine}/departments`)).statusCode, 404)
  assert.equal((await call('outsider', 'POST', `${mine}/departments`, { name: 'x', members: [] })).statusCode, 404)
  const key = { 'idempotency-key': randomUUID() }
  const body = { name: 'Legal', members: [] }
  const [a, b] = [await call('boss', 'POST', `${S}/departments`, body, key), await call('boss', 'POST', `${S}/departments`, body, key)]
  assert.deepEqual([a.statusCode, a.json().folderId], [201, b.json().folderId])
  assert.equal((await call('boss', 'POST', `${S}/departments`, body)).statusCode, 409)
})
