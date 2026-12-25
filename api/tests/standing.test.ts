// Asking AccessLobby who closed their account or left a team, against a small stand-in for AccessLobby.
import assert from 'node:assert/strict'
import { createHash, createPublicKey, generateKeyPairSync, randomUUID, verify } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, beforeEach, test } from 'node:test'
import { closeDueAccounts, keepAccount } from '../src/account.ts'
import { loadConfig } from '../src/config.ts'
import { relayEmails, type Mail } from '../src/email.ts'
import { checkStanding, serviceToken } from '../src/standing.ts'
import { recordMembership } from '../src/teams.ts'
import { setup } from './helpers.ts'

const SERVICE = randomUUID()
const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string
const CLOSED_AT = '2026-12-20T10:00:00.000Z'
const ORG = randomUUID()

/** What AccessLobby says by person ID, and by person/organization. Everyone else is unknown. */
const people = new Map<string, string>()
const memberships = new Map<string, string>()
type Question = { clientId: string; people: string[]; memberships: { personId: string; organizationId: string }[] }
let asked: Question[] = []
/** Change or replace the answer, or do something while it is on its way. */
let twist: ((answer: any) => unknown) | null = null
let status = 200

let lobby: Server
let issuer = ''
let env: Record<string, string>
let s: Awaited<ReturnType<typeof setup>>

before(async () => {
  lobby = createServer(async (req, res) => {
    const json = (code: number, body: unknown) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(body))
    let body = ''
    for await (const c of req) body += c
    if (req.url === '/.well-known/openid-configuration') return json(200, { issuer, jwks_uri: issuer + '/jwks', token_endpoint: issuer + '/token' })
    if (req.url === '/token') {
      const form = new URLSearchParams(body)
      const [h, p, sig] = form.get('client_assertion')!.split('.')
      const claims = JSON.parse(Buffer.from(p!, 'base64url').toString())
      const good = verify('sha256', Buffer.from(`${h}.${p}`), { key: createPublicKey(privateKey), dsaEncoding: 'ieee-p1363' }, Buffer.from(sig!, 'base64url'))
      const ok = good && claims.iss === `machine-${SERVICE}` && claims.sub === claims.iss && claims.aud === issuer && form.get('grant_type') === 'client_credentials'
      return ok ? json(200, { access_token: 'service-token', expires_in: 300, token_type: 'Bearer' }) : json(401, { error: 'invalid_client' })
    }
    if (req.url !== '/v1/standing' || req.method !== 'POST') return json(404, {})
    if (req.headers.authorization !== 'Bearer service-token') return json(403, { error: 'machine_access_denied' })
    const q = JSON.parse(body) as Question
    asked.push(q)
    if (q.people.length + q.memberships.length < 1 || q.people.length + q.memberships.length > 100) return json(400, { error: 'invalid_standing_query' })
    const answer = {
      contract: 'accesslobby.standing.v0.1',
      clientId: q.clientId,
      checkedAt: new Date().toISOString(),
      people: q.people.map((id) => ({ id, standing: people.get(id) ?? 'unknown', closedAt: people.get(id) === 'closed' ? CLOSED_AT : null })),
      memberships: q.memberships.map((m) => ({ ...m, standing: memberships.get(`${m.personId}/${m.organizationId}`) ?? 'unknown', endedAt: null })),
    }
    const said = twist ? ((await twist(answer)) ?? answer) : answer
    json(status, status === 200 ? said : { error: 'identity_unavailable' })
  })
  await new Promise<void>((r) => lobby.listen(0, '127.0.0.1', r))
  issuer = `http://127.0.0.1:${(lobby.address() as AddressInfo).port}`
  env = {
    DONLOFT_AUTH_MODE: 'dev',
    DONLOFT_OIDC_ISSUER: issuer,
    DONLOFT_OIDC_CLIENT_ID: 'donloft-test',
    DONLOFT_OIDC_REDIRECT_URI: 'https://donloft.test/auth/callback',
    DONLOFT_OIDC_ALLOW_HTTP: '1',
    DONLOFT_ACCESSLOBBY_API: issuer,
    DONLOFT_STANDING_SERVICE_ID: SERVICE,
    DONLOFT_STANDING_KEY: Buffer.from(pem).toString('base64'),
  }
  const { oidc, standing } = loadConfig(env)
  s = await setup({
    oidc,
    standing,
    appDevelopers: '*',
    siteUrl: 'https://donloft.test',
    email: { host: 'smtp.test', port: 587, tls: 'starttls', user: '', password: '', from: 'DonLoft <a@donloft.test>' },
    devTeams: [{ id: 'org-1', name: 'Harbour', members: { olu: 'owner', tola: 'administrator', sena: 'administrator', kwame: 'administrator' } }],
  })
})
after(async () => {
  await s.close()
  lobby.close()
})
beforeEach(() => {
  asked = []
  twist = null
  status = 200
})

const send = (person: string, method: 'GET' | 'PUT' | 'POST' | 'PATCH', url: string, payload?: object) =>
  s.app.inject({
    method,
    url: '/v1' + url,
    headers: { 'x-dev-person': person, ...(method === 'POST' ? { 'idempotency-key': randomUUID() } : {}) },
    ...(payload ? { payload } : {}),
  })
const opens = async (token: string) => (await s.app.inject({ method: 'GET', url: '/v1/links/' + token })).statusCode === 200

async function addFile(person: string, scope?: string) {
  scope ??= await s.as(person).scope()
  const body = Buffer.from(randomUUID())
  const u = (await send(person, 'POST', `/scopes/${scope}/uploads`, { name: `${body}.txt`, parentId: null, bytes: body.length })).json()
  const sha256 = createHash('sha256').update(body).digest('hex')
  await s.app.inject({
    method: 'PUT',
    url: `/v1/scopes/${scope}/uploads/${u.id}/parts/1`,
    headers: { 'x-dev-person': person, 'x-part-sha256': sha256, 'content-type': 'application/octet-stream' },
    payload: body,
  })
  const done = await send(person, 'POST', `/scopes/${scope}/uploads/${u.id}/complete`, { parts: [{ index: 1, bytes: body.length, sha256 }] })
  assert.equal(done.json().stage, 'ready', done.body)
  const item = `/scopes/${scope}/items/${u.fileId}`
  const token = (await send(person, 'PUT', `${item}/publication`, { versionId: done.json().versionId })).json().id as string
  return { id: u.fileId as string, version: done.json().versionId as string, item, token }
}

/** Test sign-in makes the account; from here on it belongs to an AccessLobby person who is not here. */
async function gone(person: string) {
  const principal = (await send(person, 'GET', '/me')).json().principalId as string
  const id = randomUUID()
  await s.db.query('UPDATE principal SET person_ref = $2 WHERE id = $1', [principal, `${issuer}#${id}`])
  return { principal, id }
}
/** An hour later, for everyone. */
async function ask() {
  await s.db.query(`UPDATE person_standing SET asked_at = asked_at - interval '1 hour'`)
  return checkStanding(s.db, s.config, await serviceToken(s.config.oidc!, s.config.standing!)())
}
const closing = async (principal: string) =>
  (await s.db.query<{ closes_at: Date; closed_at: Date | null }>('SELECT closes_at, closed_at FROM account_closing WHERE principal_id = $1', [principal])).rows[0]
const waitIsOver = (principal: string) =>
  s.db.query(`UPDATE account_closing SET closes_at = now() - interval '1 second' WHERE principal_id = $1`, [principal])
const files = async (principal: string) =>
  (await s.db.query(`SELECT 1 FROM entry e JOIN scope_binding b ON b.scope_id = e.scope_id WHERE b.principal_id = $1 AND e.state = 'active'`, [principal])).rowCount
const shut = () => closeDueAccounts(s.db, s.store, s.config)

test('closed starts the 30 days, and files go only after AccessLobby says it again', async () => {
  const f = await addFile('ama')
  const ama = await gone('ama')
  people.set(ama.id, 'closed')
  const r = await ask()
  assert.deepEqual([r.asked, r.closing], [1, 1])
  assert.deepEqual(asked[0], { clientId: 'donloft-test', people: [ama.id], memberships: [] })
  const first = (await closing(ama.principal))!
  assert.equal(Math.round((first.closes_at.getTime() - Date.now()) / 86400_000), 30)
  assert.equal(await opens(f.token), false, 'closed to everyone else at once')

  assert.equal((await checkStanding(s.db, s.config, 'service-token')).asked, 0, 'not asked again within the hour')
  await ask()
  assert.deepEqual((await closing(ama.principal))!.closes_at, first.closes_at, 'hearing it again keeps the date')

  // The day comes. What was said before it does not count, and neither does silence.
  await s.db.query(`UPDATE account_closing SET confirmed_at = now() - interval '1 day' WHERE principal_id = $1`, [ama.principal])
  await waitIsOver(ama.principal)
  assert.equal(await shut(), 0)
  status = 503
  await assert.rejects(ask(), /503 identity_unavailable/)
  assert.deepEqual([await shut(), await files(ama.principal)], [0, 1])
  status = 200
  people.set(ama.id, 'unknown')
  await ask()
  assert.deepEqual([await shut(), await files(ama.principal)], [0, 1])

  people.set(ama.id, 'closed')
  await ask()
  await s.db.query(`UPDATE account_closing SET confirmed_at = now() - interval '3 hours', closes_at = now() - interval '4 hours' WHERE principal_id = $1`, [ama.principal])
  assert.equal(await shut(), 0, 'said after the day, but too long ago')
  await ask()
  assert.deepEqual([await shut(), await files(ama.principal)], [1, 0])
  assert.equal((await s.db.query('SELECT 1 FROM person_standing WHERE principal_id = $1', [ama.principal])).rowCount, 0)

  const box: Mail[] = []
  await relayEmails(s.db, async (m) => void box.push(m), 'https://donloft.test')
  assert.deepEqual(box, [], 'nobody had a session, so there is no address to write to')
  assert.equal((await ask()).asked, 0, 'a closed account is not asked about')
})

test('suspended, active, unknown and odd answers start nothing', async () => {
  const f = await addFile('kofi')
  const kofi = await gone('kofi')
  for (const standing of ['suspended', 'active', 'unknown']) {
    people.set(kofi.id, standing)
    await ask()
    assert.equal(await closing(kofi.principal), undefined, standing)
  }
  people.set(kofi.id, 'closed')
  const odd: [string, (a: any) => unknown][] = [
    ['another contract', (a) => ({ ...a, contract: 'accesslobby.standing.v0.2' })],
    ['another app', (a) => ({ ...a, clientId: 'other' })],
    ['another person', (a) => ({ ...a, people: [{ ...a.people[0], id: randomUUID() }] })],
    ['nobody', (a) => ({ ...a, people: [] })],
    ['a new word', (a) => ({ ...a, people: [{ ...a.people[0], standing: 'deleted' }] })],
    ['closed without a time', (a) => ({ ...a, people: [{ ...a.people[0], closedAt: null }] })],
    ['closed in the future', (a) => ({ ...a, people: [{ ...a.people[0], closedAt: '2999-01-01T00:00:00.000Z' }] })],
    ['nothing', () => []],
  ]
  for (const [what, t] of odd) {
    twist = t
    await assert.rejects(ask(), /unknown contract/, what)
    assert.equal(await closing(kofi.principal), undefined, what)
  }
  assert.equal(await opens(f.token), true)
  people.delete(kofi.id)
})

test('a deletion that AccessLobby undid stops the closing; one the person asked for here goes on', async () => {
  const f = await addFile('esi')
  await addFile('yaw')
  await send('yaw', 'PUT', '/account/closing')
  const [esi, yaw] = [await gone('esi'), await gone('yaw')]
  people.set(esi.id, 'closed').set(yaw.id, 'active')
  await ask()
  assert.equal(await opens(f.token), false)
  people.set(esi.id, 'suspended')
  assert.equal((await ask()).undone, 1)
  assert.deepEqual([await closing(esi.principal), await opens(f.token)], [undefined, true])

  assert.ok(await closing(yaw.principal), 'their own request stands')
  await waitIsOver(yaw.principal)
  assert.equal(await shut(), 1, 'and needs nobody else’s word')
  people.delete(esi.id)
})

test('an account that staff kept does not start closing again for the same deletion', async () => {
  await addFile('efua')
  const efua = await gone('efua')
  people.set(efua.id, 'closed')
  await ask()
  await s.db.tx((q) => keepAccount(q, efua.principal, { actorId: null }))
  assert.equal((await ask()).closing, 0)
  assert.equal(await closing(efua.principal), undefined)
  twist = (a) => ({ ...a, people: a.people.map((p: any) => (p.id === efua.id ? { ...p, closedAt: '2026-12-22T10:00:00.000Z' } : p)) })
  assert.equal((await ask()).closing, 1, 'a later deletion is another one')
  people.delete(efua.id)
})

test('an app that is still on is left for staff', async () => {
  assert.equal((await send('dede', 'POST', '/apps', { name: 'Tools', accessLobbyId: randomUUID() })).statusCode, 201)
  const dede = await gone('dede')
  people.set(dede.id, 'closed')
  const r = await ask()
  assert.deepEqual([r.closing, r.appsOn], [0, 1])
  assert.equal(await closing(dede.principal), undefined)
  assert.equal((await s.db.query('SELECT 1 FROM person_standing WHERE principal_id = $1 AND closed_at = $2', [dede.principal, CLOSED_AT])).rowCount, 1)
  people.delete(dede.id)
})

test('the emails say that the AccessLobby account was deleted, and never that it stays', async () => {
  await addFile('araba')
  const araba = await gone('araba')
  await s.db.query(
    `INSERT INTO browser_session (token_digest, principal_id, issuer, subject, csrf_token, expires_at, verified_email) VALUES (decode(repeat('02', 32), 'hex'), $1, 'i', 's', 'c', now(), 'araba@home.example')`,
    [araba.principal],
  )
  people.set(araba.id, 'closed')
  const box: Mail[] = []
  const relay = () => relayEmails(s.db, async (m) => void box.push(m), 'https://donloft.test')
  await ask()
  await relay()
  await waitIsOver(araba.principal)
  await ask()
  await shut()
  await relay()
  const mine = box.filter((m) => m.to === 'araba@home.example')
  assert.equal(mine.length, 2)
  assert.match(mine[0]!.text, /because the AccessLobby account you sign in with was deleted/)
  assert.match(mine[1]!.text, /closed because your AccessLobby account was deleted/)
  for (const m of mine) assert.doesNotMatch(m.text, /Your AccessLobby account stays|Keep my account/)
})

test('who left a team is out of it, and who shares another organization loses only their review links', async () => {
  await send('olu', 'POST', '/team/workspace')
  const team = (await send('olu', 'GET', '/scopes')).json().find((x: { kind: string }) => x.kind === 'organization').id as string
  const link = async (person: string) => {
    await send(person, 'GET', '/team')
    const f = await addFile(person, team)
    const r = await send(person, 'POST', `${f.item}/review-links`, { mode: 'pinned', versionId: f.version, days: 7 })
    assert.ok(r.statusCode < 300, r.body)
    return { ...f, review: r.json().token as string }
  }
  const made = { tola: await link('tola'), sena: await link('sena'), kwame: await link('kwame') }
  const who = { tola: await gone('tola'), sena: await gone('sena'), kwame: await gone('kwame') }
  const ref = `${issuer}#organization/${ORG}`
  await s.db.query('UPDATE storage_scope SET owner_ref = $2 WHERE id = $1', [team, ref])
  await s.db.query(`UPDATE team_membership SET org_ref = $1, checked_at = now() - interval '1 day' WHERE org_ref IS NOT NULL`, [ref])
  const place = async (p: { principal: string }) =>
    (await s.db.query<{ status: string }>('SELECT status FROM scope_binding WHERE scope_id = $1 AND principal_id = $2', [team, p.principal])).rows[0]!.status
  const say = (p: { id: string }, standing: string) => memberships.set(`${p.id}/${ORG}`, standing)
  const state = async () =>
    Object.fromEntries(await Promise.all((['tola', 'sena', 'kwame'] as const).map(async (n) => [n, [await place(who[n]), await opens(made[n].review)]])))
  const before = { tola: ['active', true], sena: ['active', true], kwame: ['active', true] }

  for (const standing of ['suspended', 'unknown', 'active']) {
    for (const p of Object.values(who)) say(p, standing)
    await ask()
    assert.deepEqual(await state(), before, standing)
  }
  assert.equal(asked.at(-1)!.memberships.length, 3)

  say(who.tola, 'ended')
  say(who.sena, 'not_shared')
  // Kwame comes back while the answer is on its way, and belongs to the team again.
  say(who.kwame, 'ended')
  twist = async () => {
    await recordMembership(s.db, who.kwame.principal, issuer, {
      personId: who.kwame.id,
      state: 'chosen',
      organization: { id: ORG, name: 'Harbour', role: 'administrator', status: 'active' },
    })
  }
  const r = await ask()
  assert.deepEqual([r.left, r.links], [1, 1])
  assert.deepEqual(await state(), { tola: ['removed', false], sena: ['active', false], kwame: ['active', true] })
  assert.equal(await opens(made.tola.token), true, 'the team’s public page stays')
  assert.equal((await s.db.query(`SELECT 1 FROM entry WHERE scope_id = $1 AND state = 'active'`, [team])).rowCount, 3, 'and so do its files')
})

test('many people are asked in questions of at most 100, each once', async () => {
  await s.db.query(`INSERT INTO principal (kind, person_ref) SELECT 'person', $1 || '#' || gen_random_uuid() FROM generate_series(1, 130)`, [issuer])
  await s.db.query(`INSERT INTO principal (kind, person_ref) VALUES ('person', $1), ('person', 'https://elsewhere.example#' || gen_random_uuid())`, [`${issuer}#not-an-id`])
  const r = await ask()
  const ids = asked.flatMap((q) => q.people)
  assert.equal(new Set(ids).size, ids.length)
  assert.equal(ids.length, r.asked)
  assert.ok(ids.length >= 130 && !ids.includes('not-an-id'))
  assert.ok(asked.every((q) => q.people.length + q.memberships.length <= 100))
})

test('it is off without a key, and a wrong setting is refused without showing the key', () => {
  const without = { ...env, DONLOFT_STANDING_SERVICE_ID: '', DONLOFT_STANDING_KEY: '' }
  assert.equal(loadConfig(without).standing, null)
  for (const key of [pem, pem.replaceAll('\n', '\\n')]) assert.equal(loadConfig({ ...env, DONLOFT_STANDING_KEY: key }).standing?.serviceId, SERVICE)
  const weak = generateKeyPairSync('rsa', { modulusLength: 1024 }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string
  for (const change of [
    { DONLOFT_STANDING_KEY: '' },
    { DONLOFT_STANDING_SERVICE_ID: '' },
    { DONLOFT_STANDING_SERVICE_ID: 'mine' },
    { DONLOFT_STANDING_KEY: 'c2VjcmV0' },
    { DONLOFT_STANDING_KEY: weak },
    { DONLOFT_ACCESSLOBBY_API: '' },
  ])
    assert.throws(
      () => loadConfig({ ...env, ...change }),
      (e: Error) => /DONLOFT_/.test(e.message) && !e.message.includes('c2VjcmV0') && !e.message.includes('PRIVATE KEY'),
    )
})
