import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { setup } from './helpers.ts'

const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex')
let t: Awaited<ReturnType<typeof setup>>
before(async () => {
  t = await setup({ partSize: 1024, defaultQuotaBytes: 10_000 })
})
after(() => t.close())

function as(person: string) {
  let scope = ''
  const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH', url: string, payload?: unknown, extra: Record<string, string> = {}) =>
    t.app.inject({ method, url, payload: payload as never, headers: { 'x-dev-person': person, 'idempotency-key': randomUUID(), ...extra } })
  const api = {
    req,
    async scope() {
      if (!scope) scope = ((await req('GET', '/v1/scopes')).json() as { id: string }[])[0]!.id
      return scope
    },
    async folder(name: string) {
      return (await req('POST', `/v1/scopes/${await api.scope()}/folders`, { name, parentId: null })).json()
    },
    async file(name: string, text: string) {
      const s = await api.scope()
      const data = Buffer.from(text)
      const up = (await req('POST', `/v1/scopes/${s}/uploads`, { name, parentId: null, bytes: data.length })).json()
      await req('PUT', `/v1/scopes/${s}/uploads/${up.id}/parts/1`, data, { 'content-type': 'application/octet-stream', 'x-part-sha256': sha(data) })
      const done = (await req('POST', `/v1/scopes/${s}/uploads/${up.id}/complete`, { parts: [{ index: 1, bytes: data.length, sha256: sha(data) }] })).json()
      return (await req('GET', `/v1/scopes/${s}/items/${done.fileId}`)).json()
    },
  }
  return api
}
const anon = (method: 'GET' | 'POST', url: string, payload?: unknown) => t.app.inject({ method, url, payload: payload as never })

describe('review comments', () => {
  test('the workspace and reviewers on a link discuss one version', async () => {
    const me = as('owner-c')
    const f = await me.file('poster.pdf', '%PDF-1.4 test')
    const s = await me.scope()
    // A private note, then a review link with comments.
    const note = { id: randomUUID(), messageId: randomUUID(), itemId: f.id, versionId: f.versionId, text: 'Check the margins' }
    let r = await me.req('POST', `/v1/scopes/${s}/threads`, note)
    assert.equal(r.statusCode, 201, r.body)
    assert.equal((await me.req('POST', `/v1/scopes/${s}/threads`, { ...note, messageId: randomUUID() })).statusCode, 409)
    // Sharing needs a review link with comments on this version.
    const shared = { ...note, id: randomUUID(), messageId: randomUUID(), shared: true }
    assert.equal((await me.req('POST', `/v1/scopes/${s}/threads`, shared)).statusCode, 409)
    r = await me.req('PUT', `/v1/scopes/${s}/items/${f.id}/review-link`, { mode: 'pinned', days: 7, comments: true })
    const token = r.json().token
    r = await me.req('POST', `/v1/scopes/${s}/threads`, { ...shared, anchor: { page: 2, x: 0.1, y: 0.1, width: 0.2, height: 0.2 } })
    assert.equal(r.statusCode, 201, r.body)
    assert.equal(r.json().room, token)

    // The reviewer sees only the shared thread, adds one and replies.
    r = await anon('GET', `/v1/links/${token}/threads`)
    assert.equal(r.statusCode, 200, r.body)
    assert.deepEqual(r.json().items.map((x: { id: string }) => x.id), [shared.id])
    assert.equal(r.json().items[0].itemId, undefined)
    const mine = { id: randomUUID(), messageId: randomUUID(), text: 'Logo is too small', anchor: { page: 1, x: 0.5, y: 0.5, width: 0, height: 0 } }
    assert.equal((await anon('POST', `/v1/links/${token}/threads`, mine)).statusCode, 201)
    const bad = { ...mine, id: randomUUID(), messageId: randomUUID(), anchor: { page: 1, x: 0.9, y: 0, width: 0.5, height: 0.1 } }
    assert.equal((await anon('POST', `/v1/links/${token}/threads`, bad)).statusCode, 400)
    assert.equal((await anon('POST', `/v1/links/${token}/threads/${shared.id}/messages`, { id: randomUUID(), text: 'Agreed' })).statusCode, 201)
    // Not the private note.
    assert.equal((await anon('POST', `/v1/links/${token}/threads/${note.id}/messages`, { id: randomUUID(), text: 'x' })).statusCode, 404)

    // The owner sees everything, resolves, and the reviewer can no longer reply.
    r = await me.req('GET', `/v1/scopes/${s}/threads`)
    const all = r.json().items as { id: string; messages: { author: string; text: string }[] }[]
    assert.equal(all.length, 3)
    assert.deepEqual(all.find((x) => x.id === shared.id)!.messages.map((m) => m.author), ['owner', 'reviewer'])
    assert.equal((await me.req('POST', `/v1/scopes/${s}/threads/${shared.id}/messages`, { id: randomUUID(), text: 'Done' })).statusCode, 201)
    assert.equal((await me.req('PUT', `/v1/scopes/${s}/threads/${mine.id}`, { resolved: true })).statusCode, 200)
    assert.equal((await anon('POST', `/v1/links/${token}/threads/${mine.id}/messages`, { id: randomUUID(), text: 'x' })).statusCode, 409)
    assert.equal((await me.req('POST', `/v1/scopes/${s}/threads/${mine.id}/messages`, { id: randomUUID(), text: 'x' })).statusCode, 409)

    // Strangers cannot read the workspace's threads; ending the link closes comments.
    assert.equal((await as('stranger-c').req('GET', `/v1/scopes/${s}/threads`)).statusCode, 404)
    await me.req('DELETE', `/v1/scopes/${s}/items/${f.id}/review-link`)
    assert.equal((await anon('GET', `/v1/links/${token}/threads`)).statusCode, 404)
    assert.equal((await me.req('POST', `/v1/scopes/${s}/threads/${shared.id}/messages`, { id: randomUUID(), text: 'x' })).statusCode, 409)
    // A link without comments refuses them.
    r = await me.req('PUT', `/v1/scopes/${s}/items/${f.id}/review-link`, { mode: 'pinned', days: 1 })
    assert.equal((await anon('GET', `/v1/links/${r.json().token}/threads`)).statusCode, 404)
  })

  test('a page reads the open threads, or every thread of one file', async () => {
    const me = as('owner-many')
    const s = await me.scope()
    const a = await me.file('a.txt', 'a')
    const b = await me.file('b.txt', 'b')
    const say = async (f: { id: string; versionId: string }, resolved: boolean) => {
      const id = randomUUID()
      assert.equal((await me.req('POST', `/v1/scopes/${s}/threads`, { id, messageId: randomUUID(), itemId: f.id, versionId: f.versionId, text: 'Look' })).statusCode, 201)
      if (resolved) assert.equal((await me.req('PUT', `/v1/scopes/${s}/threads/${id}`, { resolved })).statusCode, 200)
      return id
    }
    const [open, done, other] = [await say(a, false), await say(a, true), await say(b, true)]
    const ids = async (query: string, who = me) =>
      ((await who.req('GET', `/v1/scopes/${s}/threads${query}`)).json().items as { id: string; messages: unknown[] }[] | undefined)?.map((x) => {
        assert.equal(x.messages.length, 1)
        return x.id
      })
    assert.deepEqual(await ids(''), [open, done, other])
    assert.deepEqual(await ids('?resolved=false'), [open])
    assert.deepEqual(await ids(`?itemId=${a.id}`), [open, done])
    assert.deepEqual(await ids(`?itemId=${a.id}&resolved=true`), [done])
    assert.equal((await me.req('GET', `/v1/scopes/${s}/threads?itemId=x`)).statusCode, 400)
    // Naming a file opens nothing for someone else.
    assert.equal(await ids(`?itemId=${a.id}`, as('stranger')), undefined)
  })
})
