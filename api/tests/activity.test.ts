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

describe('activity', () => {
  test('the history lists changes newest first, with names and who did them', async () => {
    const me = as('historian')
    const f = await me.file('plan.txt', 'v1')
    const s = await me.scope()
    let r = await me.req('PATCH', `/v1/scopes/${s}/items/${f.id}`, { name: 'final plan.txt' }, { 'if-match': `"${f.revision}"` })
    assert.equal(r.statusCode, 200, r.body)
    r = await me.req('POST', `/v1/scopes/${s}/items/${f.id}/trash`, undefined, { 'if-match': `"${r.json().revision}"` })
    assert.equal(r.statusCode, 200, r.body)
    r = await me.req('POST', `/v1/scopes/${s}/items/${f.id}/restore`, {}, { 'if-match': `"${r.json().revision}"` })
    assert.equal(r.statusCode, 200, r.body)
    r = await me.req('PUT', `/v1/scopes/${s}/items/${f.id}/review-link`, { mode: 'pinned', days: 1, comments: true })
    const token = r.json().token
    assert.equal((await anon('POST', `/v1/links/${token}/threads`, { id: randomUUID(), messageId: randomUUID(), text: 'Nice' })).statusCode, 201)

    const items = (await me.req('GET', `/v1/scopes/${s}/activity`)).json().items as { action: string; by: string; itemName: string; detail: { from?: string } }[]
    assert.deepEqual(
      items.map((a) => a.action),
      ['comment.added', 'review.created', 'item.restored', 'item.trashed', 'item.renamed', 'file.uploaded'],
    )
    assert.equal(items[0]!.by, 'guest')
    assert.equal(items[1]!.by, 'you')
    assert.equal(items.at(-1)!.itemName, 'plan.txt')
    assert.equal(items[4]!.detail.from, 'plan.txt')
    assert.equal((await as('peeker').req('GET', `/v1/scopes/${s}/activity`)).statusCode, 404)
  })
})
