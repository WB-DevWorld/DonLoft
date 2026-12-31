// One private page for each client (docs/client-pages.md): what it shows, and who it refuses.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { setup } from './helpers.ts'

const ORG = '7b0f2c11-5a55-4d0c-8f0e-2f6f7f5b1a04'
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
  const upload = async (body: object, text: string | Buffer) => {
    const data = Buffer.from(text as string)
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
    file: (name: string, parentId: string | null = null, text: string | Buffer = name) => upload({ name, parentId }, text),
    replace: async (id: string, text: string) => upload({ fileId: id, expectedRevision: await revision(id) }, text),
    trash: async (id: string) => ok('POST', `/items/${id}/trash`, undefined, await match(id)),
    ask: async (title: string, folderId: string) =>
      ok('PUT', `/requests/${randomUUID()}`, { title, folderId, open: true, expiresAt: new Date(Date.now() + 5 * 86400000).toISOString() }),
    page: async (more: object = {}) => ok('POST', '/client-pages', { name: 'Kofi Mensah', sender: 'Harbour Studio', days: 90, ...more }),
    send: async (items: string[], more: object = {}) => ok('POST', '/deliveries', { items: items.map((itemId) => ({ itemId })), days: 7, ...more }),
  }
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const personal = async (name: string) => at(name, `/v1/scopes/${await t.as(name).scope()}`)

/** A visitor's browser, without an account. */
function visitor(kind = 'client', ip = '10.1.0.1') {
  const jar = new Map<string, string>()
  const go = async (method: Method, token: string, path = '', payload?: object, extra = {}) => {
    const r = await t.app.inject({
      method,
      url: `/v1/links/${kind}/${token}${path}`,
      payload,
      remoteAddress: ip,
      headers: { ...(jar.size ? { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } : {}), ...extra },
    })
    for (const c of [r.headers['set-cookie'] ?? []].flat()) {
      assert.ok(c.includes(`Path=/v1/links/${kind}/${token};`) && c.includes('HttpOnly; SameSite=Lax'), c)
      const [k, v] = c.split(';')[0]!.split('=')
      jar.set(k!, v!)
    }
    return r
  }
  return { go }
}
const code = (r: { statusCode: number; json: () => { code: string } }) => [r.statusCode, r.json().code]
const thing = (kind: 'delivery' | 'request', x: { id: string }) => ({ kind, id: x.id })

test('one page leads a client to what was sent and what is asked, and only while it is open', async () => {
  const o = await personal('studio')
  const [a, b] = [await o.file('logo.txt'), await o.file('poster.txt')]
  const [one, two] = [await o.send([a.id], { title: 'Logo', answers: true }), await o.send([b.id], { title: 'Poster', password: 'open sesame' })]
  const ask = await o.ask('Your photos', await o.folder('In'))
  const page = await o.page({ message: 'Welcome', items: [thing('delivery', one), thing('request', ask)] })
  assert.deepEqual([page.name, page.sender, page.items.length, page.hasPassword], ['Kofi Mensah', 'Harbour Studio', 2, false])
  await o.ok('POST', `/client-pages/${page.id}/items`, thing('delivery', two))
  // The same thing twice is on it once.
  assert.equal((await o.ok('POST', `/client-pages/${page.id}/items`, thing('delivery', two))).items.length, 3)

  const v = visitor()
  const seen = (await v.go('GET', page.token)).json()
  assert.deepEqual([seen.name, seen.sender, seen.message, seen.logo], ['Kofi Mensah', 'Harbour Studio', 'Welcome', false])
  assert.deepEqual(seen.deliveries.map((d: { title: string; files: number; answers: boolean }) => [d.title, d.files, d.answers]), [['Poster', 1, false], ['Logo', 1, true]])
  assert.deepEqual(seen.requests.map((r: { title: string }) => r.title), ['Your photos'])
  // Nothing about the workspace, its people or its files.
  for (const secret of [o.S.split('/').pop()!, a.id, one.id, ask.id, page.id, 'logo.txt']) assert.ok(!JSON.stringify(seen).includes(secret), secret)
  // Each keeps its own rules.
  const other = visitor('delivery')
  assert.equal((await other.go('GET', seen.deliveries[1].token)).statusCode, 200)
  assert.deepEqual(code(await other.go('GET', seen.deliveries[0].token)), [403, 'password_required'])

  // An answer shows on the page. What ends goes away by itself, its name too.
  const said = { id: randomUUID(), versionIds: [a.versionId], answer: 'approved', name: 'Kofi' }
  assert.equal((await other.go('POST', one.token, '/answers', said)).statusCode, 201)
  await o.ok('DELETE', `/deliveries/${two.id}`)
  const later = (await v.go('GET', page.token)).json()
  assert.deepEqual(later.deliveries.map((d: { title: string; lastAnswer: string }) => [d.title, d.lastAnswer]), [['Logo', 'approved']])
  assert.deepEqual((await o.ok('GET', '/client-pages')).items[0].items.map((x: { live: boolean }) => x.live), [false, true, true])
  await o.ok('DELETE', `/client-pages/${page.id}/items/${one.id}`)
  await o.ok('DELETE', `/requests/${ask.id}`)
  assert.deepEqual([(await v.go('GET', page.token)).json().deliveries, (await v.go('GET', page.token)).json().requests], [[], []])
  assert.equal((await other.go('GET', one.token)).statusCode, 200, 'taken off the page, its own link stays open')

  await o.ok('DELETE', `/client-pages/${page.id}`)
  assert.deepEqual(code(await v.go('GET', page.token)), [404, 'link_unavailable'])
  assert.equal((await o.ok('GET', '/client-pages')).items.length, 0)
  assert.equal((await o.call('PATCH', `/client-pages/${page.id}`, { days: 30 })).statusCode, 404)
})

test('a password stands in front of everything, and a new one asks again', async () => {
  const o = await personal('careful')
  const page = await o.page({ password: 'open sesame' })
  assert.ok(!JSON.stringify(page).includes('sesame'))
  const v = visitor()
  for (const path of ['', '/logo']) assert.deepEqual(code(await v.go('GET', page.token, path)), [403, 'password_required'])
  assert.deepEqual(code(await v.go('POST', page.token, '/report', { reason: 'scam' })), [403, 'password_required'])
  assert.deepEqual(code(await v.go('POST', page.token, '/unlock', { password: 'wrong' })), [403, 'password_wrong'])
  assert.equal((await v.go('POST', page.token, '/unlock', { password: 'open sesame' })).statusCode, 204)
  assert.equal((await v.go('GET', page.token)).statusCode, 200)
  await o.ok('PATCH', `/client-pages/${page.id}`, { password: 'another one' })
  assert.deepEqual(code(await v.go('GET', page.token)), [403, 'password_required'])
  await o.ok('PATCH', `/client-pages/${page.id}`, { password: null, name: 'Ama', message: '' })
  assert.equal((await v.go('GET', page.token)).json().name, 'Ama')
  await t.db.query("UPDATE client_page SET expires_at = now() - interval '1 second' WHERE id = $1", [page.id])
  assert.deepEqual(code(await v.go('GET', page.token)), [404, 'link_unavailable'])
})

test('the logo is a picture of the sender, and leaves the page when the file may no longer be shown', async () => {
  const o = await personal('brand')
  const [png, text] = [await o.file('mark.png', null, PNG), await o.file('mark.txt')]
  const logo = { itemId: png.id, versionId: png.versionId }
  assert.deepEqual(code(await o.call('POST', '/client-pages', { name: 'A', sender: 'B', days: 30, logo: { itemId: text.id, versionId: text.versionId } })), [400, 'not_a_logo'])
  const page = await o.page({ logo })
  const v = visitor()
  // The owner is told what the file is used for before it goes, and when the client does not see it.
  assert.equal((await o.ok('GET', `/items/${png.id}`)).clientLogos, 1)
  assert.equal((await o.ok('GET', `/items/${text.id}`)).clientLogos, undefined)
  assert.equal(page.logoHidden, undefined)
  const block = await call('staff', 'POST', '/v1/operator/takedowns', {
    kind: 'file', workspaceId: o.S.split('/').pop(), targetId: png.id, reason: 'copyright', message: 'Not yours.',
  })
  assert.equal(block.statusCode, 201, block.body)
  assert.deepEqual([(await v.go('GET', page.token)).json().logo, (await o.ok('GET', '/client-pages')).items[0].logoHidden], [false, true])
  await t.db.query('UPDATE takedown SET lifted_at = now() WHERE target_id = $1', [png.id])
  assert.equal((await o.ok('GET', '/client-pages')).items[0].logoHidden, undefined)
  assert.equal((await v.go('GET', page.token)).json().logo, true)
  const shown = await v.go('GET', page.token, '/logo')
  assert.equal(shown.statusCode, 200, shown.body)
  assert.match(String(shown.headers['content-type']), /^image\//)
  // A clean-up of earlier versions leaves the one a page shows.
  await o.replace(png.id, 'not the logo any more')
  await o.replace(png.id, 'nor this')
  await o.ok('POST', `/items/${png.id}/versions/remove`, { keepLatest: 1, expectedVersions: 1 })
  assert.equal((await v.go('GET', page.token, '/logo')).statusCode, 200)
  await o.trash(png.id)
  assert.equal((await o.ok('GET', '/client-pages')).items[0].logo, undefined)
  assert.equal((await v.go('GET', page.token)).json().logo, false)
  assert.equal((await v.go('GET', page.token, '/logo')).statusCode, 404)
  const trashed = await o.call('POST', '/client-pages', { name: 'A', sender: 'B', days: 30, logo })
  assert.equal(trashed.statusCode, 404)
})

test('others cannot see, fill or change a page, and nobody puts on it what they may not share', async () => {
  const [o, thief] = [await personal('mine'), await personal('thief')]
  const f = await o.file('a.txt')
  const sent = await o.send([f.id])
  const page = await o.page()
  const url = `${o.S}/client-pages`
  for (const [method, path, body] of [
    ['GET', '', undefined],
    ['POST', '', { name: 'A', sender: 'B', days: 30 }],
    ['PATCH', `/${page.id}`, { name: 'Mine now' }],
    ['POST', `/${page.id}/items`, thing('delivery', sent)],
    ['DELETE', `/${page.id}/items/${sent.id}`, undefined],
    ['DELETE', `/${page.id}`, undefined],
  ] as const) {
    assert.equal((await call('thief', method, url + path, body)).statusCode, 404, method + path)
    assert.equal((await t.app.inject({ method, url: url + path, payload: body })).statusCode, 401, method + path)
  }
  // Somebody else's delivery, page or picture under one's own workspace.
  const own = await thief.page()
  assert.equal((await thief.call('POST', `/client-pages/${own.id}/items`, thing('delivery', sent))).statusCode, 404)
  assert.equal((await thief.call('POST', `/client-pages/${page.id}/items`, thing('delivery', sent))).statusCode, 404)
  assert.equal((await thief.call('PATCH', `/client-pages/${own.id}`, { logo: { itemId: f.id, versionId: f.versionId } })).statusCode, 404)
  assert.equal((await visitor().go('GET', page.token)).statusCode, 200)
})

test('in a team: nothing from a department goes on a page, and a page ends when its maker leaves', async () => {
  const S = `/v1/scopes/${(await call('boss', 'POST', '/v1/team/workspace')).json().workspace.scopeId}`
  const ids: Record<string, string> = {}
  for (const [p, access] of [['clerk', 'editor'], ['other', 'viewer']] as const) {
    ids[p] = (await call(p, 'GET', '/v1/me')).json().principalId
    await call(p, 'GET', '/v1/team')
    assert.equal((await call('boss', 'PUT', `${S}/team/members/${ids[p]}`, { access })).statusCode, 204)
  }
  await t.db.query(`UPDATE team_settings SET outside_sharing = 'editors' WHERE scope_id = $1`, [S.split('/').pop()])
  const [boss, clerk] = [at('boss', S), at('clerk', S)]
  const dep = (await call('boss', 'POST', `${S}/departments`, { name: 'Finance', members: [] })).json()
  const secret = await boss.send([(await boss.file('salaries.txt', dep.folderId)).id], { title: 'Salaries' })
  const asked = await boss.ask('Payslips', dep.folderId)
  const page = await clerk.page()
  for (const x of [thing('delivery', secret), thing('request', asked)]) {
    assert.deepEqual(code(await boss.call('POST', `/client-pages/${page.id}/items`, x)), [409, 'department_item'])
    assert.equal((await clerk.call('POST', `/client-pages/${page.id}/items`, x)).statusCode, 404, 'outside the department it is not there')
  }
  // Put there some other way, as when a file moves into a department: neither the client nor a colleague sees it.
  await t.db.query('INSERT INTO client_page_item (scope_id, page_id, delivery_id) VALUES ($1, $2, $3)', [S.split('/').pop(), page.id, secret.id])
  assert.ok(!JSON.stringify(await clerk.ok('GET', '/client-pages')).includes('Salaries'))
  assert.deepEqual((await visitor().go('GET', page.token)).json().deliveries, [])
  // Somebody who only reads sees no addresses.
  assert.equal((await call('other', 'GET', `${S}/client-pages`)).statusCode, 404)
  assert.equal((await call('boss', 'PUT', `${S}/team/members/${ids.clerk}`, { access: 'none' })).statusCode, 204)
  assert.equal((await visitor().go('GET', page.token)).statusCode, 404)
})

test('a page can be reported and blocked, and closes with a suspended workspace', async () => {
  const o = await personal('fake')
  const page = await o.page({ name: 'You', sender: 'Your bank' })
  const v = visitor()
  assert.equal((await v.go('POST', page.token, '/report', { reason: 'scam', allowOpen: true })).statusCode, 201)
  const { items } = (await call('staff', 'GET', '/v1/operator/reports')).json()
  const report = (await call('staff', 'GET', `/v1/operator/reports/${items[0].id}`)).json()
  assert.deepEqual([report.kind, report.name, report.link], ['client', 'Your bank, for You', 'client/' + page.token])
  const block = { kind: 'client', workspaceId: report.workspaceId, targetId: report.targetId, reason: 'scam', message: 'Not your bank.' }
  const made = await call('staff', 'POST', '/v1/operator/takedowns', block)
  assert.equal(made.statusCode, 201, made.body)
  assert.deepEqual(code(await v.go('GET', page.token)), [404, 'link_unavailable'])
  assert.equal((await o.ok('GET', '/client-pages')).items[0].takenDown.message, 'Not your bank.')
  assert.deepEqual(code(await o.call('PATCH', `/client-pages/${page.id}`, { name: 'X' })), [403, 'taken_down'])
  const next = await o.page()
  await t.db.query("UPDATE storage_scope SET state = 'suspended' WHERE id = $1", [report.workspaceId])
  assert.equal((await v.go('GET', next.token)).statusCode, 404)
})
