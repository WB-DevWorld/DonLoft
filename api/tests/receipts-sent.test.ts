// Receipts of what was sent, and clients answering a whole delivery (docs/receipts.md).
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { setup } from './helpers.ts'

const ORG = '7b0f2c11-5a55-4d0c-8f0e-2f6f7f5b1a03'
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD'
let t: Awaited<ReturnType<typeof setup>>
before(async () => {
  t = await setup({
    rateLimitPerIp: 0,
    rateLimitPerPerson: 0,
    operators: ['staff'],
    devTeams: [{ id: ORG, name: 'Harbour', members: { boss: 'owner', clerk: 'member', other: 'member' } }],
  })
})
after(() => t.close())

const call = (person: string, method: Method, url: string, payload?: unknown, extra: Record<string, string> = {}) =>
  t.app.inject({ method, url, payload: payload as never, headers: { 'x-dev-person': person, 'idempotency-key': randomUUID(), ...extra } })
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')
const revision = async (id: string) => (await t.db.query<{ revision: number }>('SELECT revision FROM entry WHERE id = $1', [id])).rows[0]!.revision
const match = async (id: string) => ({ 'if-match': `"${await revision(id)}"` })

/** What one person does in one workspace. */
function at(person: string, S: string) {
  const ok = async (method: Method, path: string, body?: unknown, extra: Record<string, string> = {}) => {
    const r = await call(person, method, S + path, body, extra)
    assert.ok(r.statusCode < 300, `${method} ${path}: ${r.statusCode} ${r.body}`)
    return r.body ? r.json() : undefined
  }
  const upload = async (body: object, text: string) => {
    const data = Buffer.from(text)
    const up = await ok('POST', '/uploads', { ...body, bytes: data.length })
    await ok('PUT', `/uploads/${up.id}/parts/1`, data, { 'content-type': 'application/octet-stream', 'x-part-sha256': sha(data) })
    await ok('POST', `/uploads/${up.id}/complete`, { parts: [{ index: 1, bytes: data.length, sha256: sha(data) }] })
    return (await ok('GET', `/items/${up.fileId}`)) as { id: string; versionId: string; name: string }
  }
  return {
    S,
    ok,
    call: (method: Method, path: string, body?: unknown, extra = {}) => call(person, method, S + path, body, extra),
    folder: async (name: string, parentId: string | null = null) => (await ok('POST', '/folders', { name, parentId })).id as string,
    file: (name: string, parentId: string | null = null, text = name) => upload({ name, parentId }, text),
    replace: async (id: string, text: string) => upload({ fileId: id, expectedRevision: await revision(id) }, text),
    trash: async (id: string) => ok('POST', `/items/${id}/trash`, undefined, await match(id)),
    send: async (items: string[], more: object = {}) => ok('POST', '/deliveries', { items: items.map((itemId) => ({ itemId })), days: 7, ...more }),
  }
}
const personal = async (name: string) => at(name, `/v1/scopes/${await t.as(name).scope()}`)

/** A visitor's browser, without an account. */
function visitor(ip = '10.1.0.1') {
  const jar = new Map<string, string>()
  const go = async (method: Method, token: string, path = '', payload?: object, extra = {}) => {
    const r = await t.app.inject({
      method,
      url: `/v1/links/delivery/${token}${path}`,
      payload,
      remoteAddress: ip,
      headers: { ...(jar.size ? { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } : {}), ...extra },
    })
    for (const c of [r.headers['set-cookie'] ?? []].flat()) {
      assert.ok(c.includes(`Path=/v1/links/delivery/${token};`) && c.includes('HttpOnly; SameSite=Lax'), c)
      const [k, v] = c.split(';')[0]!.split('=')
      jar.set(k!, v!)
    }
    return r
  }
  return {
    go,
    see: (token: string) => go('GET', token),
    names: async (token: string) => {
      const r = await go('GET', token)
      return r.statusCode === 200 ? r.json().files.map((f: { name: string; folder: string }) => (f.folder ? f.folder + '/' : '') + f.name) : r.statusCode
    },
  }
}

const code = (r: { statusCode: number; json: () => { code: string } }) => [r.statusCode, r.json().code]
const shown = (r: { json: () => { files: { versionId: string }[] } }) => r.json().files.map((f) => f.versionId)
const says = (versionIds: string[], more: object = {}) => ({ id: randomUUID(), versionIds, answer: 'approved', name: 'Kofi', ...more })
const receipt = (o: ReturnType<typeof at>, id: string) => o.ok('GET', `/deliveries/${id}/receipt`)

test('a client approves everything in a delivery, and the answer keeps what it was about', async () => {
  const o = await personal('sender')
  const [a, b] = [await o.file('one.txt'), await o.file('two.txt')]
  const d = await o.send([a.id, b.id], { answers: true })
  assert.equal(d.answers, true)
  const v = visitor()
  const page = await v.go('GET', d.token)
  assert.equal(page.json().answers, true)
  const said = await v.go('POST', d.token, '/answers', says(shown(page), { note: 'All good' }))
  assert.equal(said.statusCode, 201, said.body)
  const again = await visitor().go('GET', d.token)
  assert.equal(again.json().answered.name, 'Kofi')
  assert.ok(!again.body.includes('All good'), 'the note is for the sender')
  assert.equal((await o.ok('GET', '/deliveries')).items[0].lastAnswer, 'approved')

  // One file is replaced, the other goes to Trash. What was approved does not change.
  await o.replace(a.id, 'new words')
  await o.trash(b.id)
  const r = await receipt(o, d.id)
  assert.deepEqual(
    r.answers[0].files.map((f: { name: string; sha256: string }) => [f.name, f.sha256]),
    [['one.txt', sha(Buffer.from('one.txt'))], ['two.txt', sha(Buffer.from('two.txt'))]],
  )
  assert.equal(r.answers[0].note, 'All good')
  // The page now shows one file less, so an answer about both is refused.
  assert.deepEqual(code(await v.go('POST', d.token, '/answers', says(shown(page)))), [409, 'files_changed'])
  assert.equal((await v.go('POST', d.token, '/answers', says([a.versionId], { answer: 'changes', note: 'Hm' }))).statusCode, 201)
  assert.deepEqual((await receipt(o, d.id)).answers.map((x: { files: object[] }) => x.files.length), [1, 2])

  // Deleted for good: its name and digest go, the rest of the answer stays.
  const purged = await o.call('DELETE', `/items/${b.id}`, undefined, await match(b.id))
  assert.ok(purged.statusCode < 300, purged.body)
  assert.deepEqual((await receipt(o, d.id)).answers.map((x: { files: object[] }) => x.files.length), [1, 1])
})

test('a delivery takes an answer only when it asks, with its password, and saves the same one once', async () => {
  const o = await personal('strict')
  const f = await o.file('plan.txt')
  const silent = await o.send([f.id])
  assert.deepEqual(code(await visitor().go('POST', silent.token, '/answers', says([f.versionId]))), [404, 'answers_off'])
  const locked = await o.send([f.id], { answers: true, password: 'open sesame' })
  const v = visitor()
  assert.deepEqual(code(await v.go('POST', locked.token, '/answers', says([f.versionId]))), [403, 'password_required'])
  await v.go('POST', locked.token, '/unlock', { password: 'open sesame' })
  const one = says([f.versionId])
  const [x, y] = await Promise.all([v.go('POST', locked.token, '/answers', one), v.go('POST', locked.token, '/answers', one)])
  assert.deepEqual([x.statusCode, y.statusCode], [201, 201], x.body + y.body)
  assert.equal((await receipt(o, locked.id)).answers.length, 1)
  assert.deepEqual(code(await v.go('POST', locked.token, '/answers', { ...one, answer: 'changes', note: 'No' })), [409, 'duplicate'])
  assert.equal((await v.go('POST', locked.token, '/answers', says([f.versionId], { answer: 'changes' }))).statusCode, 400)
  // Another delivery cannot take or show an answer that was given to this one.
  const other = await o.send([f.id], { answers: true })
  assert.deepEqual(code(await visitor().go('POST', other.token, '/answers', one)), [409, 'duplicate'])
  await o.ok('DELETE', `/deliveries/${locked.id}`)
  assert.equal((await v.go('POST', locked.token, '/answers', says([f.versionId]))).statusCode, 404)
})

test('with the downloads used up, the sender still gets an answer', async () => {
  const o = await personal('spent')
  const f = await o.file('a.txt')
  const d = await o.send([f.id], { answers: true, maxDownloads: 1 })
  assert.equal((await visitor().go('GET', d.token, '/zip')).statusCode, 200)
  const late = visitor()
  const page = await late.go('GET', d.token)
  assert.equal(page.json().spent, true)
  assert.equal((await late.go('GET', d.token, `/files/${f.versionId}`)).statusCode, 403)
  assert.equal((await late.go('POST', d.token, '/answers', says(shown(page)))).statusCode, 201)
})

test('the receipt of a delivery: sent, opened, downloaded and ended, and never who', async () => {
  const o = await personal('proof')
  const f = await o.file('invoice.txt')
  const d = await o.send([f.id], { title: 'Invoice' })
  const fresh = await receipt(o, d.id)
  assert.deepEqual([fresh.state, fresh.opened, fresh.downloaded, fresh.by.name], ['live', { count: 0 }, { count: 0 }, 'proof'])
  assert.deepEqual([fresh.files[0].versionNumber, fresh.files[0].sha256], [1, sha(Buffer.from('invoice.txt'))])
  const v = visitor()
  await v.go('HEAD', d.token)
  await v.go('GET', d.token)
  // Read again by the same browser within the hour: the same visit.
  await v.go('GET', d.token)
  await visitor().go('GET', d.token)
  await v.go('GET', d.token, '/zip')
  const r = await receipt(o, d.id)
  assert.deepEqual([r.opened.count, r.downloaded.count], [2, 1])
  assert.ok(r.opened.firstAt <= r.opened.lastAt && r.sentAt <= r.opened.firstAt && r.downloaded.firstAt === r.downloaded.lastAt)
  assert.ok(!JSON.stringify(r).includes('10.1.0.1') && !JSON.stringify(r).includes(d.token))
  await o.ok('DELETE', `/deliveries/${d.id}`)
  const done = await receipt(o, d.id)
  assert.equal(done.state, 'ended')
  assert.ok(done.endedAt)
  // Nobody else reads it.
  const url = `${o.S}/deliveries/${d.id}/receipt`
  assert.equal((await call('stranger', 'GET', url)).statusCode, 404)
  assert.equal((await t.app.inject({ method: 'GET', url })).statusCode, 401)
})

test('a colleague outside the department of a file gets no receipt for it', async () => {
  const S = `/v1/scopes/${(await call('boss', 'POST', '/v1/team/workspace')).json().workspace.scopeId}`
  for (const p of ['clerk', 'other']) {
    const id = (await call(p, 'GET', '/v1/me')).json().principalId
    await call(p, 'GET', '/v1/team')
    assert.equal((await call('boss', 'PUT', `${S}/team/members/${id}`, { access: 'editor' })).statusCode, 204)
  }
  const boss = at('boss', S)
  const dep = await call('boss', 'POST', `${S}/departments`, { name: 'Finance', members: [] })
  assert.equal(dep.statusCode, 201, dep.body)
  const f = await boss.file('salaries.txt', dep.json().folderId)
  const d = await boss.send([f.id])
  assert.equal((await call('other', 'GET', `${S}/deliveries/${d.id}/receipt`)).statusCode, 404)
  assert.equal((await call('other', 'GET', `${S}/items/${f.id}/receipts`)).statusCode, 404)
  assert.equal((await call('boss', 'GET', `${S}/deliveries/${d.id}/receipt`)).statusCode, 200)
})

test('review links have receipts too, after they ended and with their answers', async () => {
  const o = await personal('links')
  const f = await o.file('logo.txt')
  const link = await o.ok('POST', `/items/${f.id}/review-links`, { mode: 'pinned', days: 7, answers: true, label: 'Ama' })
  await o.ok('POST', `/items/${f.id}/review-links`, { mode: 'latest', days: 1 })
  const visit = (path = '', method: 'GET' | 'POST' = 'GET', payload?: object) => t.app.inject({ method, url: `/v1/links/${link.token}${path}`, payload })
  await visit()
  await visit('/content')
  await visit('/answers', 'POST', { id: randomUUID(), versionId: f.versionId, answer: 'approved', name: 'Kofi' })
  await o.ok('DELETE', `/items/${f.id}/review-links/${link.id}`)
  const { items } = await o.ok('GET', `/items/${f.id}/receipts`)
  assert.deepEqual(items.map((x: { state: string; mode: string }) => [x.mode, x.state]), [['latest', 'live'], ['pinned', 'ended']])
  const [, r] = items
  assert.deepEqual([r.label, r.version.number, r.version.sha256, r.opened.count, r.downloaded.count, r.answers.length], ['Ama', 1, sha(Buffer.from('logo.txt')), 1, 1, 1])
  assert.ok(!JSON.stringify(items).includes(link.token))
  // A link from before openings were counted says that it is not known.
  await t.db.query('UPDATE file_link SET opens = NULL, first_opened_at = NULL, last_opened_at = NULL WHERE id = $1', [link.id])
  assert.deepEqual((await o.ok('GET', `/items/${f.id}/receipts`)).items[1].opened, {})
  assert.equal((await call('stranger', 'GET', `${o.S}/items/${f.id}/receipts`)).statusCode, 404)
})

interface Waits { kind: string; scopeId: string; itemId?: string; deliveryId?: string; name: string; who: string; answer: string; count: number; at: string }
const answersFor = async (person: string) =>
  ((await call(person, 'GET', '/v1/waiting')).json().items as Waits[]).filter((x) => x.kind === 'answers')
const seen = (person: string, x: Waits, more: object = {}) =>
  call(person, 'POST', '/v1/waiting/seen', { scopeId: x.scopeId, kind: x.kind, deliveryId: x.deliveryId, until: x.at, ...more })

test('an answer about several files waits for the sender until they saw it, and for nobody else', async () => {
  const o = await personal('w-sender')
  const [a, b] = [await o.file('front.txt'), await o.file('back.txt')]
  const d = await o.send([a.id, b.id], { answers: true, title: 'Cards' })
  assert.deepEqual(await answersFor('w-sender'), [])
  const answer = async (more: object) => {
    const r = await visitor().go('POST', d.token, '/answers', says([a.versionId, b.versionId], more))
    assert.equal(r.statusCode, 201, r.body)
  }
  await answer({ answer: 'changes', note: 'Bigger, please', name: 'Esi' })
  const [x] = await answersFor('w-sender')
  assert.deepEqual([x!.deliveryId, x!.itemId, x!.name, x!.who, x!.answer, x!.count], [d.id, undefined, 'Cards', 'Esi', 'changes', 1])
  assert.deepEqual(await answersFor('w-stranger'), [])
  assert.equal((await seen('w-stranger', x!)).statusCode, 404)
  // One of the two is named, and a delivery only has answers.
  for (const wrong of [{ itemId: a.id }, { deliveryId: undefined }, { kind: 'files' }])
    assert.equal((await seen('w-sender', x!, wrong)).statusCode, 400, JSON.stringify(wrong))
  assert.equal((await seen('w-sender', x!, { deliveryId: randomUUID() })).statusCode, 204)
  assert.equal((await answersFor('w-sender')).length, 1)
  assert.equal((await seen('w-sender', x!)).statusCode, 204)
  assert.deepEqual(await answersFor('w-sender'), [])
  await answer({ name: 'Yaw' })
  assert.deepEqual((await answersFor('w-sender')).map((y) => [y.who, y.answer, y.count]), [['Yaw', 'approved', 1]])
})

test('in a team, an answer about several files waits for who sent them, then for the managers', async () => {
  const S = `/v1/scopes/${(await call('boss', 'POST', '/v1/team/workspace')).json().workspace.scopeId}`
  const clerkId = (await call('clerk', 'GET', '/v1/me')).json().principalId
  for (const [p, id] of [['clerk', clerkId], ['other', (await call('other', 'GET', '/v1/me')).json().principalId]]) {
    await call(p, 'GET', '/v1/team')
    assert.equal((await call('boss', 'PUT', `${S}/team/members/${id}`, { access: 'editor' })).statusCode, 204)
  }
  assert.equal((await call('boss', 'PATCH', `${S}/team`, { outsideSharing: 'editors' })).statusCode, 200)
  const [boss, clerk] = [at('boss', S), at('clerk', S)]
  const f = await clerk.file('flyer.txt')
  const d = await clerk.send([f.id], { answers: true })
  assert.equal((await visitor().go('POST', d.token, '/answers', says([f.versionId]))).statusCode, 201)
  const who = async () => [(await answersFor('clerk')).length, (await answersFor('other')).length, (await answersFor('boss')).length]
  assert.deepEqual(await who(), [1, 0, 0])
  // Inside a department the sender is not in, it is closed to them, as its receipt is.
  const dep = await call('boss', 'POST', `${S}/departments`, { name: 'Print', members: [] })
  await boss.ok('PATCH', `/items/${f.id}`, { parentId: dep.json().folderId }, await match(f.id))
  assert.deepEqual(await who(), [0, 0, 0])
  await boss.ok('PATCH', `/items/${f.id}`, { parentId: null }, await match(f.id))
  assert.ok((await call('boss', 'PUT', `${S}/team/members/${clerkId}`, { access: 'none' })).statusCode < 300)
  assert.deepEqual(await who(), [0, 0, 1])
})
