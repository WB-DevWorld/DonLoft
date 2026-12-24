import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { setup } from './helpers.ts'

let t: Awaited<ReturnType<typeof setup>>
const ORG = '5d1cb0f4-0f0c-4c50-9a57-1f7d0d6c5a02'
before(async () => {
  t = await setup({ devTeams: [{ id: ORG, name: 'Harbour', members: { 'ask-boss': 'owner', 'ask-member': 'member' } }] })
})
after(() => t.close())

function as(person: string) {
  const req = (method: 'GET' | 'POST' | 'DELETE' | 'PUT', url: string, payload?: unknown, extra: Record<string, string> = {}) =>
    t.app.inject({ method, url, payload: payload as never, headers: { 'x-dev-person': person, 'idempotency-key': randomUUID(), ...extra } })
  const home = async () => `/v1/scopes/${((await req('GET', '/v1/scopes')).json() as { id: string; kind: string }[]).find((s) => s.kind === 'personal')!.id}`
  return {
    req,
    home,
    id: async () => (await req('GET', '/v1/me')).json().principalId as string,
    folder: async (at: string, name: string, parentId: string | null = null) => (await req('POST', `${at}/folders`, { name, parentId })).json().id as string,
    ask: async (body: object) => {
      const r = await req('POST', '/v1/access-requests', body)
      assert.deepEqual([r.statusCode, r.json()], [202, { received: true }], r.body)
    },
    waiting: async (at: string) => (await req('GET', `${at}/access-requests`)).json().items as { id: string; name: string; role: string; email?: string; itemName: string; message?: string; currentRole?: string }[],
    shared: async () => (await req('GET', '/v1/shared')).json().items as { name: string; access: { id: string; role: string } }[],
  }
}

test('asking is always answered the same, and only the owner decides', async () => {
  const ama = as('ask-ama'), kofi = as('ask-kofi')
  const at = await ama.home()
  const folder = await ama.folder(at, 'Plans')
  const inner = await ama.folder(at, 'Inner', folder)

  await kofi.ask({ itemId: randomUUID() })
  await kofi.ask({ itemId: folder, role: 'viewer' })
  await kofi.ask({ itemId: folder, role: 'editor', message: 'For the trip' })
  assert.deepEqual(await kofi.shared(), [], 'asking gives nothing')
  assert.equal((await kofi.req('GET', `/v1/shared/find/${folder}`)).statusCode, 404)
  assert.equal((await kofi.req('GET', `${at}/access-requests`)).statusCode, 404)
  const waiting = await ama.waiting(at)
  assert.equal(waiting.length, 1, 'asking again changes the waiting request')
  const { name, role, email, itemName, message } = waiting[0]!
  assert.deepEqual([name, role, email, itemName, message], ['ask-kofi', 'editor', 'ask-kofi@example.com', 'Plans', 'For the trip'])

  // Nobody else decides, the person who asks included.
  const url = `${at}/access-requests/${waiting[0]!.id}`
  assert.equal((await kofi.req('POST', url + '/approve', { role: 'editor' })).statusCode, 404)
  const ok = await ama.req('POST', url + '/approve', { role: 'viewer' })
  assert.equal(ok.statusCode, 200, ok.body)
  assert.deepEqual((await kofi.shared()).map((x) => [x.name, x.access.role]), [['Plans', 'viewer']])
  assert.equal((await ama.req('POST', url + '/approve', { role: 'editor' })).statusCode, 404, 'decided once')
  assert.deepEqual((await kofi.req('GET', `/v1/shared/find/${inner}`)).json(), { accessId: ok.json().accessId, kind: 'folder', folderId: inner })
  assert.deepEqual((await kofi.req('GET', `/v1/shared/find/${folder}`)).json(), { accessId: ok.json().accessId, kind: 'folder' })

  // What they already have is not a request; more than that is.
  await kofi.ask({ accessId: ok.json().accessId, role: 'viewer' })
  await kofi.ask({ itemId: inner, role: 'viewer' })
  assert.deepEqual(await ama.waiting(at), [])
  await kofi.ask({ accessId: ok.json().accessId })
  assert.deepEqual((await ama.waiting(at)).map((x) => [x.role, x.currentRole]), [['downloader', 'viewer']])
  // The owner asking about their own item, or naming somebody else's share, is dropped.
  await ama.ask({ itemId: folder })
  await as('ask-esi').ask({ accessId: ok.json().accessId })
  assert.equal((await ama.waiting(at)).length, 1)

  // A no is quiet, and holds for a week.
  assert.equal((await ama.req('POST', `${at}/access-requests/${(await ama.waiting(at))[0]!.id}/decline`)).statusCode, 204)
  await kofi.ask({ itemId: folder })
  assert.deepEqual(await ama.waiting(at), [])
  await t.db.query(`UPDATE access_request SET decided_at = now() - interval '8 days' WHERE state = 'declined'`)
  await kofi.ask({ itemId: folder })
  assert.equal((await ama.waiting(at)).length, 1)
  // Trash ends waiting requests with everything else, and a restore does not bring them back.
  assert.equal((await ama.req('POST', `${at}/items/${folder}/trash`, undefined, { 'if-match': '"1"' })).statusCode, 200)
  await kofi.ask({ itemId: folder })
  assert.equal((await ama.req('POST', `${at}/items/${folder}/restore`, undefined, { 'if-match': '"2"' })).statusCode, 200)
  assert.deepEqual(await ama.waiting(at), [])
  assert.equal((await kofi.req('POST', '/v1/access-requests', { itemId: folder, accessId: randomUUID() })).statusCode, 400)
})

test('an invitation for someone else can be answered with a request', async () => {
  const ama = as('ask-ama2'), esi = as('ask-esi2')
  const at = await ama.home()
  const folder = await ama.folder(at, 'For Kofi')
  const { token } = (await ama.req('POST', `${at}/items/${folder}/invites`, { email: 'kofi@example.com' })).json()
  assert.equal((await esi.req('POST', '/v1/invites/claim', { token })).json().code, 'wrong_recipient')
  await esi.ask({ inviteToken: token })
  await esi.ask({ inviteToken: 'x'.repeat(32) })
  assert.deepEqual((await ama.waiting(at)).map((x) => [x.name, x.itemName]), [['ask-esi2', 'For Kofi']])
})

test('in a team, whoever may share decides, and members do not ask', async () => {
  const boss = as('ask-boss'), member = as('ask-member'), guest = as('ask-guest')
  const at = `/v1/scopes/${(await boss.req('POST', '/v1/team/workspace')).json().workspace.scopeId}`
  await member.req('GET', '/v1/team')
  assert.equal((await boss.req('PUT', `${at}/team/members/${await member.id()}`, { access: 'editor' })).statusCode, 204)
  const folder = await boss.folder(at, 'Team plans')
  await guest.ask({ itemId: folder })
  await member.ask({ itemId: folder })
  assert.equal((await member.req('GET', `${at}/access-requests`)).json().code, 'sharing_restricted')
  const [r, ...more] = await boss.waiting(at)
  assert.deepEqual([r!.name, more.length], ['ask-guest', 0])
  assert.equal((await member.req('POST', `${at}/access-requests/${r!.id}/approve`, { role: 'editor' })).json().code, 'sharing_restricted')
  await t.db.query(`UPDATE storage_scope SET state = 'suspended' WHERE id = $1`, [at.split('/').pop()])
  assert.notEqual((await boss.req('POST', `${at}/access-requests/${r!.id}/approve`, { role: 'editor' })).statusCode, 200)
})
