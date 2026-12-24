// Team workspaces: owned by the organization, opened by its managers, closed to everyone else.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { websiteOf, type DevTeam } from '../src/config.ts'
import { setup } from './helpers.ts'

type T = Awaited<ReturnType<typeof setup>>
const cetech = (): DevTeam => ({
  id: 'cetech',
  name: 'CETECH',
  members: { ama: 'owner', esi: 'administrator', kofi: 'member', yaw: 'member' },
})
async function team(over: Partial<DevTeam> = {}) {
  const org = { ...cetech(), ...over }
  const t = await setup({ devTeams: [org] })
  const call = (person: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object, headers: Record<string, string> = {}) =>
    t.app.inject({ method, url, payload, headers: { 'x-dev-person': person, 'idempotency-key': randomUUID(), ...headers } })
  const open = async () => (await call('ama', 'POST', '/v1/team/workspace')).json().workspace.scopeId as string
  const idOf = async (person: string) => (await call(person, 'GET', '/v1/me')).json().principalId as string
  return { ...t, org, call, open, idOf }
}
async function upload(t: Pick<T, 'app'>, person: string, scope: string, name: string, text: string) {
  const headers = () => ({ 'x-dev-person': person, 'idempotency-key': randomUUID() })
  const up = await t.app.inject({ method: 'POST', url: `/v1/scopes/${scope}/uploads`, headers: headers(), payload: { name, parentId: null, bytes: text.length } })
  assert.equal(up.statusCode, 201, up.body)
  const part = await t.app.inject({
    method: 'PUT',
    url: `/v1/scopes/${scope}/uploads/${up.json().id}/parts/1`,
    headers: { ...headers(), 'content-type': 'application/octet-stream', 'x-part-sha256': createHash('sha256').update(text).digest('hex') },
    payload: Buffer.from(text),
  })
  assert.ok(part.statusCode < 300, part.body)
  const done = await t.app.inject({
    method: 'POST',
    url: `/v1/scopes/${scope}/uploads/${up.json().id}/complete`,
    headers: headers(),
    payload: { parts: [{ index: 1, bytes: text.length, sha256: createHash('sha256').update(text).digest('hex') }] },
  })
  assert.ok(done.statusCode < 300, done.body)
  return done.json() as { fileId: string; versionId: string }
}

test('an owner or administrator opens the workspace once, and members wait for approval', async () => {
  const t = await team()
  try {
    assert.equal((await t.call('kofi', 'POST', '/v1/team/workspace')).json().code, 'managers_only')
    assert.equal((await t.call('stranger', 'POST', '/v1/team/workspace')).json().code, 'no_organization')
    const scope = await t.open()
    assert.equal((await t.call('esi', 'POST', '/v1/team/workspace')).json().workspace.scopeId, scope, 'a second time gives the same one')

    const waiting = (await t.call('kofi', 'GET', '/v1/team')).json()
    assert.deepEqual(waiting.workspace, { scopeId: scope, access: 'pending' })
    assert.equal((await t.call('kofi', 'GET', `/v1/scopes/${scope}/items`)).statusCode, 404)

    const kofi = await t.idOf('kofi')
    const member = `/v1/scopes/${scope}/team/members/${kofi}`
    assert.equal((await t.call('kofi', 'PUT', member, { access: 'editor' })).statusCode, 404, 'nobody approves themselves')
    assert.equal((await t.call('esi', 'PUT', member, { access: 'viewer' })).statusCode, 204)
    assert.equal((await t.call('kofi', 'GET', `/v1/scopes/${scope}/items`)).statusCode, 200)
    const folder = { name: 'Invoices', parentId: null }
    assert.equal((await t.call('kofi', 'POST', `/v1/scopes/${scope}/folders`, folder)).statusCode, 404, 'a viewer changes nothing')
    await t.call('ama', 'PUT', member, { access: 'editor' })
    assert.equal((await t.call('kofi', 'POST', `/v1/scopes/${scope}/folders`, folder)).statusCode, 201)
    assert.equal((await t.call('kofi', 'PATCH', `/v1/scopes/${scope}/team`, { newMembers: 'editor' })).statusCode, 404)
    assert.equal((await t.call('ama', 'PUT', `/v1/scopes/${scope}/team/members/${await t.idOf('esi')}`, { access: 'viewer' })).json().code, 'manager_role')

    const scopes = (await t.call('kofi', 'GET', '/v1/scopes')).json()
    assert.deepEqual(
      scopes.map((s: { kind: string; label: string; role: string }) => [s.kind, s.label, s.role]),
      [
        ['personal', 'Personal', 'owner'],
        ['organization', 'CETECH', 'editor'],
      ],
    )
  } finally {
    await t.close()
  }
})

test('nobody in the organization can reach or learn about a member’s personal workspace', async () => {
  const t = await team()
  try {
    const scope = await t.open()
    const personal = await t.as('kofi').scope()
    const mine = await upload(t, 'kofi', personal, 'Private diary.txt', 'only mine')
    await t.call('ama', 'PUT', `/v1/scopes/${scope}/team/members/${await t.idOf('kofi')}`, { access: 'editor' })

    const item = `/v1/scopes/${personal}/items/${mine.fileId}`
    for (const manager of ['ama', 'esi']) {
      for (const url of [
        `/v1/scopes/${personal}/items`,
        `/v1/scopes/${personal}/usage`,
        `/v1/scopes/${personal}/activity`,
        `/v1/scopes/${personal}/export`,
        `/v1/scopes/${personal}/team`,
        item,
        `${item}/versions/${mine.versionId}/content`,
        // Nor by asking for the file through the team's own workspace.
        `/v1/scopes/${scope}/items/${mine.fileId}`,
        `/v1/scopes/${scope}/items/${mine.fileId}/versions/${mine.versionId}/content`,
      ])
        assert.equal((await t.call(manager, 'GET', url)).statusCode, 404, `${manager} ${url}`)
      const seen = await Promise.all(
        [`/v1/scopes/${scope}/team`, `/v1/scopes/${scope}/activity`, `/v1/scopes/${scope}/export`, '/v1/team', '/v1/scopes', '/v1/shared'].map((u) => t.call(manager, 'GET', u)),
      )
      for (const r of seen) assert.ok(!r.body.includes('diary') && !r.body.includes(personal), r.body)
    }
    assert.equal((await t.call('ama', 'GET', `/v1/scopes/${scope}/usage`)).json().usedBytes, 0, 'personal files never count against the team')
    // Not even the person who owns a personal workspace can treat it as a team.
    assert.equal((await t.call('kofi', 'PATCH', `/v1/scopes/${personal}/team`, { newMembers: 'editor' })).statusCode, 404)
  } finally {
    await t.close()
  }
})

test('leaving the organization ends access at once, and the files stay with the team', async () => {
  const t = await team()
  try {
    const scope = await t.open()
    await t.call('kofi', 'GET', '/v1/team')
    const member = `/v1/scopes/${scope}/team/members/${await t.idOf('kofi')}`
    await t.call('ama', 'PUT', member, { access: 'editor' })
    await t.call('ama', 'PATCH', `/v1/scopes/${scope}/team`, { outsideSharing: 'editors' })
    const f = await upload(t, 'kofi', scope, 'Invoice.txt', 'GHS 100')
    const item = `/v1/scopes/${scope}/items/${f.fileId}`
    assert.equal((await t.call('ama', 'GET', item)).json().addedBy.name, 'kofi')
    const invite = (await t.call('kofi', 'POST', `${item}/invites`, { versionId: f.versionId, anyone: true, label: 'Me, later' })).json()
    const review = (await t.call('kofi', 'PUT', `${item}/review-link`, { mode: 'latest', comments: false, days: 7 })).json()
    assert.equal((await t.app.inject({ method: 'GET', url: `/v1/links/${review.token}` })).statusCode, 200)
    // Kofi's file request emails Kofi, also after a manager renames it.
    const request = `/v1/scopes/${scope}/requests/${randomUUID()}`
    const inbox = (await t.call('kofi', 'POST', `/v1/scopes/${scope}/folders`, { name: 'In', parentId: null })).json().id
    const wanted = { title: 'Receipts', folderId: inbox, expiresAt: new Date(Date.now() + 86400000).toISOString(), notify: true }
    await t.call('kofi', 'PUT', request, wanted)
    const { token } = (await t.call('ama', 'PUT', request, { ...wanted, title: 'All receipts' })).json()
    const told = async () => (await t.db.query<{ notify_email: string | null }>('SELECT notify_email FROM file_request')).rows[0]!.notify_email
    assert.equal(await told(), 'kofi@example.com')

    delete t.org.members.kofi
    assert.equal((await t.call('kofi', 'GET', item)).statusCode, 404)
    assert.equal((await t.call('kofi', 'GET', `${item}/versions/${f.versionId}/content`)).statusCode, 404)
    assert.equal((await t.call('kofi', 'GET', '/v1/team')).json().state === 'chosen', false)
    assert.equal((await t.app.inject({ method: 'GET', url: `/v1/links/${review.token}` })).statusCode, 404)
    assert.equal((await t.call('kofi', 'POST', '/v1/invites/claim', { token: invite.token })).statusCode, 404)
    assert.equal((await t.call('ama', 'GET', item)).statusCode, 200, 'the file is the team’s')
    assert.equal(await told(), null, 'no more emails about the team’s files')
    assert.equal((await t.app.inject({ method: 'GET', url: `/v1/links/drop/${token}` })).statusCode, 200, 'the request is the team’s')

    // Coming back is a new start: a manager decides again.
    t.org.members.kofi = 'member'
    assert.equal((await t.call('kofi', 'GET', '/v1/team')).json().workspace.access, 'pending')
  } finally {
    await t.close()
  }
})

test('a manager takes access away, and it does not come back by itself', async () => {
  const t = await team()
  try {
    const scope = await t.open()
    await t.call('ama', 'PATCH', `/v1/scopes/${scope}/team`, { newMembers: 'editor' })
    await t.call('kofi', 'GET', '/v1/scopes')
    assert.equal((await t.call('kofi', 'GET', `/v1/scopes/${scope}/items`)).statusCode, 200, 'the rule lets new members in at once')
    const f = await upload(t, 'ama', scope, 'Plan.txt', 'plan')
    const kofi = await t.idOf('kofi')
    const etag = (await t.call('ama', 'GET', `/v1/scopes/${scope}/items/${f.fileId}`)).headers.etag as string
    const grant = await t.call('ama', 'POST', `/v1/scopes/${scope}/items/${f.fileId}/grants`, { principalId: kofi, versionId: f.versionId, role: 'downloader' }, { 'if-match': etag })
    assert.equal(grant.statusCode, 201, grant.body)
    // Kofi gave the file to an app of their own.
    t.config.appDevelopers = '*'
    const app = (await t.call('kofi', 'POST', '/v1/apps', { name: 'My app', accessLobbyId: randomUUID() })).json()
    await t.db.query('UPDATE connected_app SET last_seen_at = now() WHERE scope_id = $1', [app.id])
    const give = () => t.call('kofi', 'POST', `/v1/scopes/${scope}/items/${f.fileId}/handoffs`, { appId: app.id, versionId: f.versionId, days: 7 })
    assert.equal((await give()).json().code, 'sharing_restricted', 'an app is outside the team too')
    await t.call('ama', 'PATCH', `/v1/scopes/${scope}/team`, { outsideSharing: 'editors' })
    assert.equal((await give()).statusCode, 201)
    assert.equal((await t.call('ama', 'PUT', `/v1/scopes/${scope}/team/members/${kofi}`, { access: 'none' })).statusCode, 204)
    assert.equal((await t.call('ama', 'GET', `/v1/scopes/${scope}/handoffs`)).json().items[0].state, 'ended', 'what they gave to apps ends')
    assert.equal((await t.call('kofi', 'GET', '/v1/team')).json().workspace.access, 'declined')
    assert.equal((await t.call('kofi', 'GET', `/v1/scopes/${scope}/items`)).statusCode, 404)
    assert.equal((await t.call('kofi', 'GET', '/v1/shared')).json().items.length, 0, 'files shared with them by name end too')
  } finally {
    await t.close()
  }
})

test('losing the administrator role ends managing, and a suspended organization opens nothing', async () => {
  const t = await team()
  try {
    const scope = await t.open()
    assert.equal((await t.call('esi', 'GET', '/v1/team')).json().workspace.access, 'owner')
    t.org.members.esi = 'member'
    assert.equal((await t.call('esi', 'PATCH', `/v1/scopes/${scope}/team`, { newMembers: 'editor' })).statusCode, 404)
    assert.equal((await t.call('esi', 'GET', `/v1/scopes/${scope}/items`)).statusCode, 200)
    t.org.status = 'suspended'
    assert.equal((await t.call('ama', 'GET', `/v1/scopes/${scope}/items`)).statusCode, 404)
    assert.equal((await t.call('ama', 'GET', '/v1/scopes')).json().length, 1)
  } finally {
    await t.close()
  }
})

test('sharing outside the team is for managers unless they allow editors', async () => {
  const t = await team()
  try {
    const scope = await t.open()
    await t.call('kofi', 'GET', '/v1/team')
    await t.call('ama', 'PUT', `/v1/scopes/${scope}/team/members/${await t.idOf('kofi')}`, { access: 'editor' })
    const f = await upload(t, 'kofi', scope, 'Price list.txt', 'prices')
    const item = `/v1/scopes/${scope}/items/${f.fileId}`
    const etag = (await t.call('kofi', 'GET', item)).headers.etag as string
    const folder = (await t.call('kofi', 'POST', `/v1/scopes/${scope}/folders`, { name: 'In', parentId: null })).json().id
    const outside = () => [
      t.call('kofi', 'POST', `${item}/invites`, { versionId: f.versionId, email: 'client@example.com' }),
      t.call('kofi', 'PUT', `${item}/review-link`, { mode: 'latest', comments: false, days: 7 }),
      t.call('kofi', 'PUT', `${item}/publication`, { versionId: f.versionId }),
      t.call('kofi', 'PUT', `/v1/scopes/${scope}/collections/${randomUUID()}`, { published: { title: 'All', description: '', pins: [{ itemId: f.fileId, versionId: f.versionId, name: 'Price list.txt' }] } }),
      t.call('kofi', 'PUT', `/v1/scopes/${scope}/requests/${randomUUID()}`, { title: 'Send', folderId: folder, expiresAt: new Date(Date.now() + 86400000).toISOString(), open: true }),
    ]
    const grant = { principalId: await t.idOf('client'), versionId: f.versionId, role: 'downloader' }
    assert.equal((await t.call('kofi', 'POST', `${item}/grants`, grant, { 'if-match': etag })).json().code, 'sharing_restricted')
    for (const r of await Promise.all(outside())) assert.equal(r.json().code, 'sharing_restricted', r.body)
    await t.call('ama', 'PATCH', `/v1/scopes/${scope}/team`, { outsideSharing: 'editors' })
    for (const r of await Promise.all(outside())) assert.ok(r.statusCode < 300, r.body)
  } finally {
    await t.close()
  }
})

test('one team never reaches another, and only managers see who is waiting', async () => {
  const other: DevTeam = { id: 'other', name: 'Other', members: { nana: 'owner' } }
  const t = await team()
  try {
    t.config.devTeams.push(other)
    const scope = await t.open()
    await t.call('yaw', 'GET', '/v1/team')
    await t.call('kofi', 'GET', '/v1/team')
    await t.call('ama', 'PUT', `/v1/scopes/${scope}/team/members/${await t.idOf('kofi')}`, { access: 'viewer' })
    const names = async (p: string) => (await t.call(p, 'GET', `/v1/scopes/${scope}/team`)).json().members.map((m: { name: string }) => m.name)
    assert.ok((await names('ama')).includes('yaw'))
    assert.ok(!(await names('kofi')).includes('yaw'))
    await t.call('nana', 'POST', '/v1/team/workspace')
    for (const url of [`/v1/scopes/${scope}/items`, `/v1/scopes/${scope}/team`]) assert.equal((await t.call('nana', 'GET', url)).statusCode, 404)
    assert.equal((await t.call('nana', 'PUT', `/v1/scopes/${scope}/team/members/${await t.idOf('nana')}`, { access: 'editor' })).statusCode, 404)
  } finally {
    await t.close()
  }
})

test('a team without a plan has the team limit, also after a plan is taken away', async () => {
  const t = await setup({ devTeams: [cetech()], operators: ['jane'], defaultQuotaBytes: 1000, teamQuotaBytes: 5000 })
  try {
    const call = (person: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) =>
      t.app.inject({ method, url, payload, headers: { 'x-dev-person': person, 'idempotency-key': randomUUID() } })
    const scope = (await call('ama', 'POST', '/v1/team/workspace')).json().workspace.scopeId
    const limit = async () => (await call('ama', 'GET', `/v1/scopes/${scope}/usage`)).json().limitBytes
    assert.equal(await limit(), 5000)
    const plan = randomUUID()
    assert.equal((await call('jane', 'PUT', `/v1/operator/plans/${plan}`, { name: 'Big', storageBytes: 9000, maxUploadBytes: null })).statusCode, 200)
    const assign = (planId: string | null) => call('jane', 'PUT', `/v1/operator/workspaces/${scope}/plan`, { planId })
    assert.equal((await assign(plan)).statusCode, 200)
    assert.equal(await limit(), 9000)
    assert.equal((await assign(null)).statusCode, 200)
    assert.equal(await limit(), 5000)
  } finally {
    await t.close()
  }
})

test('the choose-organization link goes to the right AccessLobby website', () => {
  assert.equal(websiteOf('https://stagingapi.accesslobby.com'), 'https://staging.accesslobby.com')
  assert.equal(websiteOf('https://api.accesslobby.com'), 'https://app.accesslobby.com')
})

test('what someone looked after goes to another member, and gives nobody access', async () => {
  const t = await team()
  try {
    const scope = await t.open()
    const at = `/v1/scopes/${scope}`
    const [ama, kofi, yaw] = [await t.idOf('ama'), await t.idOf('kofi'), await t.idOf('yaw')]
    await t.call('ama', 'PATCH', `${at}/team`, { outsideSharing: 'editors' })
    for (const p of ['kofi', 'yaw']) await t.call(p, 'GET', '/v1/team')
    await t.call('ama', 'PUT', `${at}/team/members/${kofi}`, { access: 'editor' })
    await t.call('ama', 'PUT', `${at}/team/members/${yaw}`, { access: 'viewer' })
    const { fileId } = await upload(t, 'kofi', scope, 'plan.txt', 'plan')
    const folder = (await t.call('kofi', 'POST', `${at}/folders`, { name: 'In', parentId: null })).json().id
    const mine = await upload(t, 'ama', scope, 'mine.txt', 'mine')
    const request = await t.call('kofi', 'PUT', `${at}/requests/${randomUUID()}`, {
      title: 'Receipts', folderId: folder, open: true, expiresAt: new Date(Date.now() + 5 * 86400000).toISOString(),
    })
    assert.equal(request.statusCode, 200, request.body)
    const { token } = (await t.call('kofi', 'POST', `${at}/items/${fileId}/invites`, { anyone: true })).json()
    assert.equal((await t.call('guest', 'POST', '/v1/invites/claim', { token })).statusCode, 200)
    const unused = (await t.call('kofi', 'POST', `${at}/items/${fileId}/invites`, { anyone: true })).json().token

    const over = (by: string, from: string, to: string) => t.call(by, 'POST', `${at}/team/members/${from}/handover`, { to })
    assert.equal((await t.call('kofi', 'GET', `${at}/team/responsibilities`)).statusCode, 404)
    assert.equal((await over('kofi', kofi, ama)).statusCode, 404)
    assert.equal((await over('ama', kofi, yaw)).json().code, 'cannot_look_after')
    assert.equal((await over('ama', kofi, await t.idOf('guest'))).json().code, 'cannot_look_after')
    assert.equal((await over('ama', kofi, kofi)).json().code, 'same_person')
    assert.equal((await over('ama', await t.idOf('guest'), ama)).statusCode, 404)

    assert.equal((await t.call('ama', 'PUT', `${at}/team/members/${kofi}`, { access: 'none' })).statusCode, 204)
    const held = async () => (await t.call('ama', 'GET', `${at}/team/responsibilities`)).json().people
    assert.deepEqual((await held()).find((p: { id: string }) => p.id === kofi), {
      id: kofi, name: 'kofi', left: true, files: 1, folders: 1, requests: 1, shares: 1,
    })
    const done = await over('ama', kofi, ama)
    assert.deepEqual([done.statusCode, done.json()], [200, { files: 1, folders: 1, requests: 1, shares: 1 }], done.body)
    assert.deepEqual((await held()).map((p: { name: string; files: number }) => [p.name, p.files]), [['ama', 2]])
    assert.deepEqual((await over('ama', kofi, ama)).json(), { files: 0, folders: 0, requests: 0, shares: 0 })

    const items = (await t.call('ama', 'GET', `${at}/items`)).json().items as { id: string; addedBy: { name: string }; responsible?: { name: string } }[]
    const plan = items.find((x) => x.id === fileId)!
    assert.deepEqual([plan.addedBy.name, plan.responsible?.name], ['kofi', 'ama'], 'who added it stays written down')
    assert.equal(items.find((x) => x.id === mine.fileId)!.responsible, undefined)
    assert.equal((await t.call('guest', 'GET', '/v1/shared')).json().items.length, 1, 'recipients keep what they have')
    assert.equal((await t.call('kofi', 'GET', `${at}/items`)).statusCode, 404)
    assert.notEqual((await t.call('kofi', 'POST', '/v1/invites/claim', { token: unused })).statusCode, 200, 'an unused invitation is no way back')
    const log = (await t.call('ama', 'GET', `${at}/activity`)).json().items as { action: string }[]
    assert.equal(log.filter((x) => x.action === 'member.handover').length, 1)
  } finally {
    await t.close()
  }
})
