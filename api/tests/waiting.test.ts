// What waits for a person (src/routes/waiting.ts): the right person hears, nobody else does.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { setup } from './helpers.ts'

let t: Awaited<ReturnType<typeof setup>>
const ORG = '7a1cb0f4-0f0c-4c50-9a57-1f7d0d6c5a07'
before(async () => {
  t = await setup({
    devTeams: [{ id: ORG, name: 'Harbour', members: { 'w-boss': 'owner', 'w-ann': 'member', 'w-ben': 'member' } }],
  })
})
after(() => t.close())

type Waits = { kind: string; scopeId: string; itemId?: string; name?: string; who?: string; count: number; at: string }
function as(person: string) {
  const req = (method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: unknown, extra: Record<string, string> = {}) =>
    t.app.inject({ method, url, payload: payload as never, headers: { 'x-dev-person': person, 'idempotency-key': randomUUID(), ...extra } })
  const look = async () => {
    const r = await req('GET', '/v1/waiting')
    assert.equal(r.statusCode, 200, r.body)
    return r.json() as { items: Waits[]; scopes: { scopeId: string; mark: string }[] }
  }
  return {
    req,
    look,
    scopes: async () => (await req('GET', '/v1/scopes')).json() as { id: string; kind: string }[],
    home: async () => ((await req('GET', '/v1/scopes')).json() as { id: string; kind: string }[]).find((s) => s.kind === 'personal')!.id,
    folder: async (scope: string, name: string) => (await req('POST', `/v1/scopes/${scope}/folders`, { name, parentId: null })).json().id as string,
    /** What waits, in short. */
    list: async () => (await look()).items.map((x) => [x.kind, x.name ?? null, x.who ?? null, x.count]),
    mark: async (scope: string) => (await look()).scopes.find((s) => s.scopeId === scope)?.mark,
    seen: async (x: Waits) => {
      const r = await req('POST', '/v1/waiting/seen', { scopeId: x.scopeId, kind: x.kind, itemId: x.itemId, until: x.at })
      assert.equal(r.statusCode, 204, r.body)
    },
    ask: async (scope: string, folderId: string, title: string) => {
      const r = await req('PUT', `/v1/scopes/${scope}/requests/${randomUUID()}`, {
        title, folderId, open: true, expiresAt: new Date(Date.now() + 7 * 86400000).toISOString(),
      })
      assert.equal(r.statusCode, 200, r.body)
      return r.json().token as string
    },
  }
}
const send = async (token: string, name: string) => {
  const r = await t.app.inject({
    method: 'POST', url: `/v1/links/drop/${token}/files`, payload: Buffer.from('From a supplier: ' + name),
    headers: { 'content-type': 'application/octet-stream', 'x-file-name': name },
  })
  assert.equal(r.statusCode, 201, r.body)
}

test('files that arrive wait for the owner until they looked, and for nobody else', async () => {
  const ama = as('w-ama'), kofi = as('w-kofi')
  const at = await ama.home()
  const folder = await ama.folder(at, 'Invoices')
  const token = await ama.ask(at, folder, 'Send invoices')
  assert.deepEqual(await ama.list(), [], 'what I did myself does not wait for me')
  const before = await ama.mark(at)
  assert.equal(await ama.mark(at), before, 'the mark stays while nothing changes')

  await send(token, 'one.txt')
  await send(token, 'two.txt')
  assert.deepEqual(await ama.list(), [['files', 'Invoices', null, 2]])
  assert.notEqual(await ama.mark(at), before)
  assert.deepEqual(await kofi.list(), [])
  assert.equal(await kofi.mark(at), undefined, 'nor does anyone learn that something changed there')

  // Somebody else cannot take it off the owner's list.
  const [x] = (await ama.look()).items
  assert.equal((await kofi.req('POST', '/v1/waiting/seen', { scopeId: at, kind: 'files', itemId: folder, until: x!.at })).statusCode, 404)
  assert.equal((await ama.list()).length, 1)

  await ama.seen(x!)
  assert.deepEqual(await ama.list(), [])
  // A file that arrives after the look waits again, on its own.
  await send(token, 'three.txt')
  assert.deepEqual(await ama.list(), [['files', 'Invoices', null, 1]])
  // Marking an older moment afterwards does not hide it, and a moment in the future counts as now.
  await ama.seen(x!)
  assert.equal((await ama.list()).length, 1)
  await ama.seen({ ...x!, at: '2099-01-01T00:00:00.000Z' })
  assert.deepEqual(await ama.list(), [])
  await send(token, 'four.txt')
  assert.equal((await ama.list()).length, 1)
  // An item that does not exist is ignored, without saying so.
  await ama.seen({ ...x!, itemId: randomUUID() })
})

test('a comment waits until it is answered, resolved or done with', async () => {
  const ama = as('w-ama2')
  const at = await ama.home()
  const folder = await ama.folder(at, 'Work')
  const token = await ama.ask(at, folder, 'Send work')
  await send(token, 'draft.txt')
  await ama.seen((await ama.look()).items[0]!)
  const file = ((await ama.req('GET', `/v1/scopes/${at}/items?view=all`)).json().items as { id: string; name: string }[]).find((e) => e.name === 'draft.txt')!
  const link = await ama.req('PUT', `/v1/scopes/${at}/items/${file.id}/review-link`, { mode: 'pinned', days: 7, comments: true })
  assert.ok(link.statusCode < 300, link.body)
  const review = link.json().token as string
  const comment = async (text: string, thread?: string) => {
    const id = randomUUID()
    const r = thread
      ? await t.app.inject({ method: 'POST', url: `/v1/links/${review}/threads/${thread}/messages`, payload: { id, text } })
      : await t.app.inject({ method: 'POST', url: `/v1/links/${review}/threads`, payload: { id, messageId: randomUUID(), text } })
    assert.equal(r.statusCode, 201, r.body)
    return id
  }
  const first = await comment('Can the title be bigger?')
  assert.deepEqual(await ama.list(), [['comments', 'draft.txt', null, 1]])
  assert.equal((await ama.req('POST', `/v1/scopes/${at}/threads/${first}/messages`, { id: randomUUID(), text: 'Yes' })).statusCode, 201)
  assert.deepEqual(await ama.list(), [], 'answered')
  const mark = await ama.mark(at)
  await comment('Thank you, and the colour?', first)
  assert.notEqual(await ama.mark(at), mark, 'a reply changes the mark')
  await comment('Another point')
  assert.deepEqual(await ama.list(), [['comments', 'draft.txt', null, 2]])
  assert.equal((await ama.req('PUT', `/v1/scopes/${at}/threads/${first}`, { resolved: true })).statusCode, 200)
  assert.deepEqual(await ama.list(), [['comments', 'draft.txt', null, 1]])
  await ama.seen((await ama.look()).items[0]!)
  assert.deepEqual(await ama.list(), [])
})

test('asking for access waits for the owner, and a new share changes the mark of who got it', async () => {
  const ama = as('w-ama3'), kofi = as('w-kofi3')
  const at = await ama.home()
  const folder = await ama.folder(at, 'Plans')
  assert.equal((await kofi.req('POST', '/v1/access-requests', { itemId: folder, role: 'viewer' })).statusCode, 202)
  assert.deepEqual(await ama.list(), [['access', 'Plans', 'w-kofi3', 1]])
  assert.deepEqual(await kofi.list(), [], 'the person who asks learns nothing')
  const home = await kofi.home()
  const mark = await kofi.mark(home)
  const [r] = (await ama.req('GET', `/v1/scopes/${at}/access-requests`)).json().items as { id: string }[]
  assert.equal((await ama.req('POST', `/v1/scopes/${at}/access-requests/${r!.id}/approve`, { role: 'viewer' })).statusCode, 200)
  assert.deepEqual(await ama.list(), [])
  assert.notEqual(await kofi.mark(home), mark)
})

test('in a team, managers let people in and files wait for whoever asked for them', async () => {
  const boss = as('w-boss'), ann = as('w-ann'), ben = as('w-ben')
  assert.ok((await boss.req('POST', '/v1/team/workspace')).statusCode < 300)
  const team = (await boss.scopes()).find((s) => s.kind === 'organization')!.id
  await ann.scopes()
  assert.deepEqual(await boss.list(), [['members', null, 'w-ann', 1]])
  assert.deepEqual(await ann.list(), [], 'who waits sees nothing of the team')
  assert.equal(await ann.mark(team), undefined)
  await ben.scopes()
  assert.deepEqual((await boss.list()).map((x) => [x[0], x[3]]), [['members', 2]])
  const mark = await boss.mark(team)
  assert.equal(await boss.mark(team), mark, 'confirming a member again is no change')

  const members = (await boss.req('GET', `/v1/scopes/${team}/team`)).json().members as { id: string; name: string }[]
  for (const name of ['w-ann', 'w-ben']) {
    const r = await boss.req('PUT', `/v1/scopes/${team}/team/members/${members.find((m) => m.name === name)!.id}`, { access: 'editor' })
    assert.ok(r.statusCode < 300, r.body)
  }
  assert.deepEqual(await boss.list(), [])

  assert.equal((await boss.req('PATCH', `/v1/scopes/${team}/team`, { outsideSharing: 'editors' })).statusCode, 200)
  const folder = await ann.folder(team, 'Quotes')
  await send(await ann.ask(team, folder, 'Quotes please'), 'quote.txt')
  assert.deepEqual(await ann.list(), [['files', 'Quotes', null, 1]])
  assert.deepEqual(await ben.list(), [])
  assert.deepEqual(await boss.list(), [], 'the manager is told only when nobody else looks after it')
  // Ann leaves: her place ends, and the managers hear about what still waited.
  const out = await boss.req('PUT', `/v1/scopes/${team}/team/members/${members.find((m) => m.name === 'w-ann')!.id}`, { access: 'none' })
  assert.ok(out.statusCode < 300, out.body)
  assert.deepEqual(await ann.list(), [])
  assert.deepEqual(await boss.list(), [['files', 'Quotes', null, 1]])
  assert.deepEqual(await ben.list(), [])
})
