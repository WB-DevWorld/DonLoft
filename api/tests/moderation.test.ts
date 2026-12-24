import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { pruneReports } from '../src/routes/moderation.ts'
import { setup } from './helpers.ts'

let s: Awaited<ReturnType<typeof setup>>
before(async () => {
  s = await setup({
    operators: ['jane'],
    clientIpHeader: 'x-test-ip',
    devTeams: [{ id: 'org-1', name: 'Harbour', members: { olu: 'owner', tola: 'member' } }],
  })
})
after(() => s.close())

type Method = 'GET' | 'PUT' | 'POST' | 'DELETE'
const send = (person: string, method: Method, url: string, payload?: object, headers: Record<string, string> = {}) =>
  s.app.inject({
    method,
    url,
    headers: { 'x-dev-person': person, ...(method === 'POST' ? { 'idempotency-key': randomUUID() } : {}), ...headers },
    ...(payload ? { payload } : {}),
  })
/** Someone without an account. */
const visit = (method: Method, url: string, payload?: object, ip = '192.0.2.1') =>
  s.app.inject({ method, url, headers: { 'x-test-ip': ip }, ...(payload ? { payload } : {}) })
const staff = (method: Method, path: string, payload?: object) => send('jane', method, '/v1/operator/' + path, payload)

async function addFile(person: string, text: string, name = randomUUID() + '.txt', scope?: string) {
  scope ??= await s.as(person).scope()
  const body = Buffer.from(text)
  const u = (await s.as(person).post(`/v1/scopes/${scope}/uploads`, { name, parentId: null, bytes: body.length })).json()
  const sha256 = createHash('sha256').update(body).digest('hex')
  await s.app.inject({
    method: 'PUT',
    url: `/v1/scopes/${scope}/uploads/${u.id}/parts/1`,
    headers: { 'x-dev-person': person, 'x-part-sha256': sha256, 'content-type': 'application/octet-stream' },
    payload: body,
  })
  const done = await s.as(person).post(`/v1/scopes/${scope}/uploads/${u.id}/complete`, { parts: [{ index: 1, bytes: body.length, sha256 }] })
  assert.equal(done.json().stage, 'ready', done.body)
  const item = `/v1/scopes/${scope}/items/${u.fileId}`
  return { scope, uploadId: u.id as string, fileId: u.fileId as string, versionId: done.json().versionId as string, item }
}
type File = Awaited<ReturnType<typeof addFile>>
const publish = async (person: string, f: File) => {
  const r = await send(person, 'PUT', `${f.item}/publication`, { versionId: f.versionId })
  assert.equal(r.statusCode, 200, r.body)
  return r.json().id as string
}
const block = (f: File, more: object = {}) =>
  staff('POST', 'takedowns', { kind: 'file', workspaceId: f.scope, targetId: f.fileId, reason: 'malware', message: 'It holds a virus.', ...more })
const revision = async (person: string, f: File) => (await send(person, 'GET', f.item)).json().revision as number
const actions = async (scope: string) =>
  (await staff('GET', `audit?workspaceId=${scope}`)).json().items.map((a: { action: string }) => a.action) as string[]

test('only operators reach reports, blocks, lookups and audit records', async () => {
  const id = randomUUID()
  for (const [method, path] of [
    ['GET', 'reports'],
    ['GET', `reports/${id}`],
    ['POST', `reports/${id}/dismiss`],
    ['GET', 'takedowns'],
    ['POST', 'takedowns'],
    ['POST', `takedowns/${id}/lift`],
    ['GET', `lookup?id=${id}`],
    ['GET', 'audit'],
  ] as const) {
    const r = await send('ama', method, '/v1/operator/' + path)
    assert.deepEqual([r.statusCode, r.json().code], [403, 'operators_only'], path)
    assert.equal((await visit(method, '/v1/operator/' + path)).statusCode, 401, path)
  }
})

test('anyone can report a public page, and staff see it without the list repeating it', async () => {
  const f = await addFile('ama', 'bad page', 'Free money.txt')
  const token = await publish('ama', f)
  const r = await visit('POST', `/v1/links/${token}/report`, { reason: 'scam', details: 'Asks me to sign in', contact: 'kofi@example.com' })
  assert.equal(r.statusCode, 201, r.body)
  await visit('POST', `/v1/links/${token}/report`, { reason: 'scam' })
  const list = await staff('GET', 'reports')
  const mine = list.json().items.filter((x: { workspaceId: string }) => x.workspaceId === f.scope)
  assert.equal(mine.length, 2)
  assert.equal(mine[1].openReports, 2)
  for (const hidden of ['Free money', 'sign in', 'kofi@', token]) assert.ok(!list.body.includes(hidden), hidden)
  assert.equal((await staff('GET', 'overview')).json().openReports, list.json().open)

  const one = (await staff('GET', `reports/${mine[1].id}`)).json()
  assert.deepEqual([one.name, one.details, one.contact, one.link], ['Free money.txt', 'Asks me to sign in', 'kofi@example.com', `public/${token}`])
  assert.deepEqual([one.targetId, one.file.openTo.links, one.workspace.owner.name], [f.fileId, 1, 'ama'])
  assert.ok((await actions(f.scope)).includes('report.open'))

  const page = (await staff('GET', 'reports?limit=1')).json()
  assert.equal(page.items.length, 1)
  assert.notEqual((await staff('GET', `reports?limit=1&cursor=${encodeURIComponent(page.nextCursor)}`)).json().items[0].id, page.items[0].id)

  assert.equal((await staff('POST', `reports/${one.id}/dismiss`, { note: 'A joke' })).statusCode, 204)
  assert.equal((await staff('POST', `reports/${one.id}/dismiss`, {})).json().code, 'already_closed')
  const closed = (await staff('GET', 'reports?state=closed')).json().items.filter((x: { workspaceId: string }) => x.workspaceId === f.scope)
  assert.deepEqual(closed.map((x: { outcome: string }) => x.outcome), ['no_action', 'no_action'])
  assert.equal((await visit('GET', `/v1/links/${token}`)).statusCode, 200)
})

test('a private link reaches staff only when the reporter allows it', async () => {
  const f = await addFile('ama', 'private review')
  const link = await send('ama', 'PUT', `${f.item}/review-link`, { mode: 'latest', days: 7 })
  const token = link.json().token
  const latest = async () => {
    const { items } = (await staff('GET', 'reports')).json()
    return (await staff('GET', `reports/${items[0].id}`)).json()
  }
  await visit('POST', `/v1/links/${token}/report`, { reason: 'privacy' })
  assert.equal((await latest()).link, undefined)
  await visit('POST', `/v1/links/${token}/report`, { reason: 'privacy', allowOpen: true })
  assert.equal((await latest()).link, `review/${token}`)
  assert.equal((await visit('POST', `/v1/links/${'x'.repeat(24)}/report`, { reason: 'privacy' })).statusCode, 404)
  assert.equal((await visit('POST', `/v1/links/${token}/report`, { reason: 'boring' })).statusCode, 400)
})

test('one address cannot flood staff with reports', async () => {
  const token = await publish('ama', await addFile('ama', 'flooded'))
  const codes = []
  for (let i = 0; i < 21; i++) codes.push((await visit('POST', `/v1/links/${token}/report`, { reason: 'other' }, '192.0.2.99')).statusCode)
  assert.deepEqual([codes[19], codes[20]], [201, 429])
})

test('a blocked file is closed to everyone outside its workspace, and opens again when the block is lifted', async () => {
  const f = await addFile('esi', 'evil bytes')
  const kofi = (await send('kofi', 'GET', '/v1/me')).json().principalId
  const token = await publish('esi', f)
  const review = (await send('esi', 'PUT', `${f.item}/review-link`, { mode: 'latest', days: 7 })).json().token
  const grant = await send('esi', 'POST', `${f.item}/grants`, { principalId: kofi, versionId: f.versionId, role: 'downloader' }, { 'if-match': `"${await revision('esi', f)}"` })
  const access = grant.json().id
  const invite = (await send('esi', 'POST', `${f.item}/invites`, { versionId: f.versionId, anyone: true })).json().token
  const collection = randomUUID()
  const other = await addFile('esi', 'harmless')
  const pin = (x: File) => ({ itemId: x.fileId, versionId: x.versionId, name: 'a.txt' })
  const saved = await send('esi', 'PUT', `/v1/scopes/${f.scope}/collections/${collection}`, { published: { title: 'Set', pins: [pin(f), pin(other)] } })
  const set = saved.json().published.token
  await visit('POST', `/v1/links/gallery/${set}/report`, { reason: 'malware', versionId: f.versionId })
  await send('kofi', 'POST', `/v1/shared/${access}/report`, { reason: 'malware' })
  assert.equal((await send('ama', 'POST', `/v1/shared/${access}/report`, { reason: 'malware' })).statusCode, 404)

  const outside = async () => ({
    page: (await visit('GET', `/v1/links/${token}`)).statusCode,
    bytes: (await visit('GET', `/v1/links/${token}/content`)).statusCode,
    review: (await visit('GET', `/v1/links/${review}/content`)).statusCode,
    shared: (await send('kofi', 'GET', `/v1/shared/${access}/content`)).statusCode,
    listed: (await send('kofi', 'GET', '/v1/shared')).json().items.length,
    gallery: (await visit('GET', `/v1/links/gallery/${set}`)).json().files.length,
  })
  const open = { page: 200, bytes: 200, review: 200, shared: 200, listed: 1, gallery: 2 }
  assert.deepEqual(await outside(), open)

  const made = await block(f, { note: 'Scanner agreed' })
  assert.equal(made.statusCode, 201, made.body)
  assert.equal((await block(f)).json().code, 'already_taken_down')
  assert.deepEqual(await outside(), { page: 404, bytes: 404, review: 404, shared: 404, listed: 0, gallery: 1 })
  assert.equal((await send('kwame', 'POST', '/v1/invites/claim', { token: invite })).statusCode, 404)
  const left = (await staff('GET', 'reports')).json().items.filter((x: { workspaceId: string }) => x.workspaceId === f.scope)
  assert.equal(left.length, 0, 'the reports about it are closed')

  // The owner can open it, is told why, and cannot share it or a copy of it again.
  assert.equal((await send('esi', 'GET', `${f.item}/versions/${f.versionId}/content`)).statusCode, 200)
  const entry = (await send('esi', 'GET', f.item)).json()
  assert.deepEqual([entry.takenDown.reason, entry.takenDown.message], ['malware', 'It holds a virus.'])
  const history = (await send('esi', 'GET', `/v1/scopes/${f.scope}/activity`)).json().items[0]
  assert.deepEqual([history.action, history.itemId], ['staff.blocked', f.fileId])
  const copy = (await send('esi', 'POST', `${f.item}/copy`, { parentId: null, name: 'copy.txt' })).json()
  for (const [item, versionId] of [
    [f.item, f.versionId],
    [`/v1/scopes/${f.scope}/items/${copy.id}`, copy.versionId],
  ]) {
    const tries = [
      await send('esi', 'PUT', `${item}/publication`, { versionId }),
      await send('esi', 'PUT', `${item}/review-link`, { mode: 'latest', days: 7 }),
      await send('esi', 'POST', `${item}/invites`, { versionId, anyone: true }),
      await send('esi', 'POST', `${item}/grants`, { principalId: kofi, versionId, role: 'downloader' }, { 'if-match': '"1"' }),
    ]
    assert.deepEqual(tries.slice(0, 3).map((r) => r.json().code), ['taken_down', 'taken_down', 'taken_down'])
    assert.ok(tries[3]!.statusCode === 412 || tries[3]!.json().code === 'taken_down')
  }
  assert.equal((await send('esi', 'PUT', `/v1/scopes/${f.scope}/collections/${collection}`, { published: { title: 'Set', pins: [pin(f)] } })).json().code, 'taken_down')

  assert.equal((await staff('POST', `takedowns/${made.json().id}/lift`, { note: 'False alarm' })).statusCode, 204)
  assert.equal((await staff('POST', `takedowns/${made.json().id}/lift`, {})).json().code, 'already_lifted')
  assert.deepEqual(await outside(), open)
  assert.equal((await send('esi', 'GET', f.item)).json().takenDown, undefined)
  const log = (await staff('GET', `audit?workspaceId=${f.scope}&action=takedown`)).json().items
  assert.deepEqual(log.map((a: { action: string }) => a.action), ['takedown.lift', 'takedown.create'])
  assert.deepEqual([log[1].detail.note, log[1].by.name], ['Scanner agreed', 'jane'])
})

test('collections and file requests can be blocked', async () => {
  const f = await addFile('yaw', 'in a set')
  const id = randomUUID()
  const url = `/v1/scopes/${f.scope}/collections/${id}`
  const body = { published: { title: 'Bad set', pins: [{ itemId: f.fileId, versionId: f.versionId, name: 'a.txt' }] } }
  const token = (await send('yaw', 'PUT', url, body)).json().published.token
  await visit('POST', `/v1/links/gallery/${token}/report`, { reason: 'copyright' }, '192.0.2.2')
  const target = { workspaceId: f.scope, reason: 'copyright', message: 'The owner of the pictures asked.' }
  assert.equal((await staff('POST', 'takedowns', { kind: 'collection', targetId: id, ...target })).statusCode, 201)
  assert.equal((await visit('GET', `/v1/links/gallery/${token}`)).statusCode, 404)
  assert.equal((await send('yaw', 'PUT', url, body)).json().code, 'taken_down')
  assert.equal((await send('yaw', 'GET', `/v1/scopes/${f.scope}/collections`)).json().items[0].takenDown.reason, 'copyright')

  const folder = (await send('yaw', 'POST', `/v1/scopes/${f.scope}/folders`, { name: 'In', parentId: null })).json().id
  const request = randomUUID()
  const ask = { title: 'Send your ID card', folderId: folder, expiresAt: new Date(Date.now() + 86400000).toISOString(), open: true }
  const drop = (await send('yaw', 'PUT', `/v1/scopes/${f.scope}/requests/${request}`, ask)).json().token
  assert.equal((await visit('POST', `/v1/links/drop/${drop}/report`, { reason: 'scam' }, '192.0.2.2')).statusCode, 201)
  assert.equal((await staff('POST', 'takedowns', { kind: 'request', targetId: request, ...target })).statusCode, 201)
  assert.equal((await visit('GET', `/v1/links/drop/${drop}`)).statusCode, 404)
  assert.equal((await send('yaw', 'PUT', `/v1/scopes/${f.scope}/requests/${request}`, ask)).json().code, 'taken_down')
  assert.equal((await staff('GET', 'takedowns')).json().items.filter((t: { workspaceId: string }) => t.workspaceId === f.scope).length, 2)
})

test('a suspended workspace can be read by its owner, changed by nobody and seen by no one else', async () => {
  const f = await addFile('adwoa', 'my own file')
  const token = await publish('adwoa', f)
  const made = await staff('POST', 'takedowns', { kind: 'workspace', workspaceId: f.scope, targetId: f.scope, reason: 'scam', message: 'Several scam pages.' })
  assert.equal(made.statusCode, 201, made.body)
  assert.equal((await visit('GET', `/v1/links/${token}`)).statusCode, 404)
  const scopes = (await send('adwoa', 'GET', '/v1/scopes')).json()
  assert.deepEqual([scopes.length, scopes[0].id, scopes[0].suspended.message], [1, f.scope, 'Several scam pages.'])
  for (const path of [`items`, `export`, `export/versions/${f.versionId}/content`, `items/${f.fileId}/access`, `items/${f.fileId}/invites`, 'webhooks', 'usage'])
    assert.equal((await send('adwoa', 'GET', `/v1/scopes/${f.scope}/${path}`)).statusCode, 200, path)
  const refused = [
    await s.as('adwoa').post(`/v1/scopes/${f.scope}/uploads`, { name: 'b.txt', parentId: null, bytes: 3 }),
    await send('adwoa', 'POST', `/v1/scopes/${f.scope}/folders`, { name: 'New', parentId: null }),
    await send('adwoa', 'PUT', `${f.item}/publication`, { versionId: f.versionId }),
    await send('adwoa', 'POST', `${f.item}/trash`, undefined, { 'if-match': '"1"' }),
  ]
  assert.deepEqual(refused.map((r) => r.json().code), Array(4).fill('workspace_suspended'))
  assert.equal((await send('ama', 'GET', `/v1/scopes/${f.scope}/items`)).statusCode, 404)
  await staff('POST', `takedowns/${made.json().id}/lift`, {})
  assert.equal((await visit('GET', `/v1/links/${token}`)).statusCode, 200)
  assert.equal((await send('adwoa', 'POST', `/v1/scopes/${f.scope}/folders`, { name: 'New', parentId: null })).statusCode, 201)
})

test('a suspended team cannot open a second workspace', async () => {
  const id = (await send('olu', 'POST', '/v1/team/workspace')).json().workspace.scopeId
  await staff('POST', 'takedowns', { kind: 'workspace', workspaceId: id, targetId: id, reason: 'other', message: 'Paused.' })
  assert.equal((await send('olu', 'POST', '/v1/team/workspace')).json().workspace.scopeId, id)
  assert.equal((await send('olu', 'GET', '/v1/team')).json().canCreate, false)
  assert.equal((await send('olu', 'GET', '/v1/scopes')).json().filter((x: { kind: string }) => x.kind === 'organization').length, 1)
})

test('support finds a failed upload or a file by what the customer can give, without names', async () => {
  const f = await addFile('kojo', '%PDF-1.7 tax return', 'Salary secret.pdf')
  const started = (await s.as('kojo').post(`/v1/scopes/${f.scope}/uploads`, { name: 'Diary secret.MOV', parentId: null, bytes: 900 })).json()
  await s.db.query(`UPDATE upload SET stage = 'failed', reason_code = 'storage_unavailable' WHERE id = $1`, [started.id])
  const look = async (id: string) => {
    const r = await staff('GET', `lookup?id=${encodeURIComponent(id)}`)
    assert.ok(!/secret/i.test(r.body), 'no names')
    return r
  }
  const upload = (await look(started.id)).json()
  assert.deepEqual([upload.uploads.length, upload.uploads[0].stage, upload.uploads[0].reason, upload.uploads[0].extension, upload.uploads[0].bytes], [1, 'failed', 'storage_unavailable', 'mov', 900])
  assert.equal(upload.workspace.owner.name, 'kojo')
  assert.deepEqual((await look(f.scope)).json().uploads.map((u: { id: string }) => u.id), [started.id])
  const token = await publish('kojo', f)
  for (const id of [f.fileId, f.versionId, `https://donloft.example/#public/${token}`]) {
    const r = (await look(id)).json()
    assert.deepEqual([r.file.id, r.file.readable, r.file.versions, r.file.mediaType], [f.fileId, true, 1, 'application/pdf'], id)
  }
  const asked = randomUUID()
  await send('kojo', 'POST', `${f.item}/invites`, { versionId: f.versionId, anyone: true }, { 'request-id': asked })
  assert.deepEqual((await look(asked)).json().records.map((a: { action: string }) => a.action), ['invite.create'])
  assert.equal((await staff('GET', `lookup?id=${randomUUID()}`)).statusCode, 404)
  assert.ok((await actions(f.scope)).filter((a) => a === 'support.lookup').length >= 5)
})

test('audit records are read page by page, and reading them is recorded once', async () => {
  const first = (await staff('GET', 'audit?limit=2')).json()
  assert.equal(first.items.length, 2)
  const reads = async () => (await s.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM audit_event WHERE action = 'audit.read'`)).rows[0]!.n
  const before = await reads()
  const second = (await staff('GET', `audit?limit=2&cursor=${encodeURIComponent(first.nextCursor)}`)).json()
  assert.ok(second.items[0].at <= first.items[1].at)
  assert.equal(await reads(), before)
  assert.equal((await staff('GET', 'audit?cursor=nonsense')).statusCode, 400)
})

test('what reporters wrote is forgotten half a year after the case closed', async () => {
  const kept = async () => (await s.db.query<{ n: number }>('SELECT count(*)::int AS n FROM abuse_report WHERE contact IS NOT NULL OR token IS NOT NULL')).rows[0]!.n
  const before = await kept()
  await pruneReports(s.db)
  assert.equal(await kept(), before)
  await s.db.query(`UPDATE abuse_report SET closed_at = now() - interval '181 days' WHERE state = 'closed'`)
  await pruneReports(s.db)
  const open = (await s.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM abuse_report WHERE state = 'open' AND (contact IS NOT NULL OR token IS NOT NULL)`)).rows[0]!.n
  assert.equal(await kept(), open)
})

test('a blocked file is kept as evidence until the block is lifted', async () => {
  const f = await addFile('abena', 'evidence')
  const made = await block(f)
  assert.equal(made.statusCode, 201, made.body)
  const trashed = await send('abena', 'POST', `${f.item}/trash`, undefined, { 'if-match': `"${await revision('abena', f)}"` })
  assert.ok(trashed.statusCode < 300, trashed.body)
  const purge = () => send('abena', 'DELETE', f.item, undefined, { 'if-match': `"${trashed.json().revision}"`, 'idempotency-key': randomUUID() })
  const refused = await purge()
  assert.deepEqual([refused.statusCode, refused.json().code], [409, 'file_held'], refused.body)
  assert.equal((await staff('POST', `takedowns/${made.json().id}/lift`, { note: '' })).statusCode, 204)
  const gone = await purge()
  assert.ok(gone.statusCode < 300, gone.body)
  const seen = await actions(f.scope)
  assert.ok(seen.includes('hold.place') && seen.includes('hold.release'))
})
