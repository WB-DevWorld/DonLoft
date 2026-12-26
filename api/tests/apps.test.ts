// Apps signed in by AccessLobby (docs/31-apps.md), against a small stand-in for it.
import assert from 'node:assert/strict'
import { createHash, createHmac, createPublicKey, generateKeyPairSync, randomUUID, sign, verify } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, beforeEach, describe, test } from 'node:test'
import sharp from 'sharp'
import { donloft, readWebhook } from '../../kit/src/index.ts'
import { mediaSigner } from '../../kit/src/media.ts'
import { APP_ROUTES, appSignIn } from '../src/apps.ts'
import { closeDueAccounts } from '../src/account.ts'
import { loadConfig } from '../src/config.ts'
import { removeExpiredFiles } from '../src/routes/lifecycle.ts'
import { prunePicks } from '../src/routes/picks.ts'
import { dispatchEvents, pruneEvents, sign as signWebhook } from '../src/webhooks.ts'
import { placeHold, releaseHold } from '../src/holds.ts'
import { built, operations, routeKey } from './contract.ts'
import { setup } from './helpers.ts'

const signer = generateKeyPairSync('rsa', { modulusLength: 2048 })
const jwk = { ...signer.publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' }
const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url')
const now = () => Math.floor(Date.now() / 1000)
function jwt(claims: object, key = signer.privateKey) {
  const text = `${b64({ alg: 'RS256', kid: 'k1', typ: 'JWT' })}.${b64(claims)}`
  return `${text}.${sign('RSA-SHA256', Buffer.from(text), key).toString('base64url')}`
}

const TRACKER = randomUUID()
const appKey = generateKeyPairSync('ec', { namedCurve: 'P-256' })
let lobby: Server
let issuer = ''
/** What the register says: access by app ID; none is a refusal, 'down' is no answer. */
let register: Record<string, 'read' | 'write'> = {}
let down = false
let asked = 0
let serial = 0
/** jti makes each token its own, so an answer kept for one says nothing about the next. */
const token = (id: string, claims: object = {}, key = signer.privateKey) =>
  jwt({ iss: issuer, aud: 'accesslobby-machine', azp: `machine-${id}`, jti: String(++serial), iat: now(), exp: now() + 300, ...claims }, key)

let t: Awaited<ReturnType<typeof setup>>
let base = ''
before(async () => {
  lobby = createServer(async (req, res) => {
    const url = new URL(req.url!, issuer)
    const json = (status: number, body: object) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
    if (url.pathname === '/.well-known/openid-configuration') return json(200, { issuer, jwks_uri: issuer + '/jwks', token_endpoint: issuer + '/token' })
    if (url.pathname === '/jwks') return json(200, { keys: [jwk] })
    if (url.pathname === '/token') {
      let body = ''
      for await (const c of req) body += c
      const form = new URLSearchParams(body)
      const [h, p, s] = form.get('client_assertion')!.split('.')
      const claims = JSON.parse(Buffer.from(p!, 'base64url').toString())
      const good = verify('sha256', Buffer.from(`${h}.${p}`), { key: createPublicKey(appKey.privateKey), dsaEncoding: 'ieee-p1363' }, Buffer.from(s!, 'base64url'))
      if (!good || claims.iss !== `machine-${TRACKER}` || claims.sub !== claims.iss || claims.aud !== issuer || form.get('grant_type') !== 'client_credentials')
        return json(401, { error: 'invalid_client' })
      return json(200, { access_token: token(TRACKER), expires_in: 300, token_type: 'Bearer' })
    }
    if (url.pathname === '/v1/machine-entry') {
      asked++
      if (down) return req.socket.destroy()
      const azp = JSON.parse(Buffer.from(req.headers.authorization!.split('.')[1]!, 'base64url').toString()).azp as string
      const id = azp.slice('machine-'.length)
      const access = register[id]
      if (!access || url.searchParams.get('clientId') !== 'donloft-test') return json(403, { error: 'machine_access_denied' })
      return json(200, {
        contract: 'accesslobby.machine-entry.v0.1',
        identity: { id, kind: 'service', name: 'Tool Tracker', organizationId: null, expiresAt: '2027-06-01T00:00:00.000Z' },
        application: { clientId: 'donloft-test', access },
      })
    }
    json(404, {})
  })
  await new Promise<void>((r) => lobby.listen(0, '127.0.0.1', r))
  issuer = `http://127.0.0.1:${(lobby.address() as AddressInfo).port}`
  const { oidc } = loadConfig({
    DONLOFT_AUTH_MODE: 'dev',
    DONLOFT_OIDC_ISSUER: issuer,
    DONLOFT_OIDC_CLIENT_ID: 'donloft-test',
    DONLOFT_OIDC_REDIRECT_URI: 'https://donloft.test/auth/callback',
    DONLOFT_ACCESSLOBBY_API: issuer,
  })
  t = await setup({ oidc, appDevelopers: '*', siteUrl: 'https://donloft.test', partSize: 8, defaultQuotaBytes: 10_000 })
  await t.app.listen({ port: 0, host: '127.0.0.1' })
  base = `http://127.0.0.1:${(t.app.server.address() as AddressInfo).port}`
})
after(async () => {
  await t.close()
  lobby.close()
})
beforeEach(() => {
  register = { [TRACKER]: 'write' }
  down = false
})

const jane = () => t.as('jane')
const change = (person: string, id: string, payload: object) =>
  t.app.inject({ method: 'PATCH', url: `/v1/apps/${id}`, payload, headers: { 'x-dev-person': person } })
/** Connect an app nobody else in these tests uses. One person can connect 20. */
async function connect(access: 'read' | 'write' = 'write', person = 'jane') {
  const accessLobbyId = randomUUID()
  register[accessLobbyId] = access
  const r = await t.as(person).post('/v1/apps', { name: 'An app', accessLobbyId })
  assert.equal(r.statusCode, 201, r.body)
  return { ...r.json(), accessLobbyId } as { id: string; accessLobbyId: string }
}
const asApp = (id: string, url: string, init: { method?: 'GET' | 'POST' | 'PUT' | 'DELETE'; payload?: object; token?: string; headers?: object } = {}) =>
  t.app.inject({
    method: init.method ?? 'GET',
    url,
    ...(init.payload ? { payload: init.payload } : {}),
    headers: { authorization: `Bearer ${init.token ?? token(id)}`, 'idempotency-key': randomUUID(), ...init.headers },
  })

test('the kit signs in with its key, stores a file, reads that version and removes it', async () => {
  const made = await jane().post('/v1/apps', { name: 'Tool Tracker', accessLobbyId: TRACKER })
  assert.equal(made.statusCode, 201)
  const app = donloft({ url: base, issuer, appId: TRACKER, privateKey: appKey.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string })
  const once = randomUUID()
  const file = await app.put('a1-Receipt.pdf', 'Paid in full, thank you.', { once })
  assert.deepEqual(await app.put('a1-Receipt.pdf', 'Paid in full, thank you.', { once }), file, 'a repeat stores nothing new')
  assert.equal(await (await app.get(file.fileId, file.versionId)).text(), 'Paid in full, thank you.')
  assert.equal(await (await app.get(file.fileId, file.versionId, { range: 'bytes=0-3' })).text(), 'Paid')
  const empty = await app.put('a2-empty.txt', '')
  assert.equal(await (await app.get(empty.fileId, empty.versionId)).text(), '')

  const { items, signIn } = (await jane().get('/v1/apps')).json()
  assert.deepEqual(signIn, { issuer, clientId: 'donloft-test' })
  const row = items.find((a: { accessLobbyId: string }) => a.accessLobbyId === TRACKER)
  assert.equal(row.usedBytes, 24)
  assert.equal(row.access, 'write')
  assert.equal(row.identityEndsAt, '2027-06-01T00:00:00.000Z')
  assert.ok(row.lastSeenAt)
  const history = (await jane().get(`/v1/scopes/${row.id}/activity`)).json().items
  assert.equal(history.at(-1).by, 'Tool Tracker')

  await app.remove(file.fileId)
  await assert.rejects(app.get(file.fileId, file.versionId), { status: 404 })
})

/** The kit for any app. The stand-in signs in one app only, so this brings its own tokens. */
const kitFor = (appId: string) =>
  donloft({
    url: base,
    issuer,
    appId,
    privateKey: appKey.privateKey,
    fetch: (url, init) => {
      const headers = new Headers(init?.headers)
      if (headers.has('authorization')) headers.set('authorization', `Bearer ${token(appId)}`)
      if (String(url).endsWith('/token')) return Promise.resolve(Response.json({ access_token: 'x', expires_in: 300 }))
      return fetch(url, { ...init, headers })
    },
  })

test('a temporary file goes when its time is over, unless it is kept or shared', async () => {
  const own = await connect()
  const app = kitFor(own.accessLobbyId)
  const temp = await app.put('export.zip', 'zip', { keepHours: 24 })
  const kept = await app.put('kept.zip', 'kept', { keepHours: 24 })
  const linked = await app.put('linked.zip', 'linked', { keepHours: 24 })
  const plain = await app.put('plain.zip', 'plain')
  const item = async (f: { fileId: string }) => (await asApp(own.accessLobbyId, `/v1/scopes/${own.id}/items/${f.fileId}`)).json()
  assert.ok(Math.abs(Date.parse((await item(temp)).expiresAt) - Date.now() - 86400_000) < 60_000)
  assert.equal((await item(plain)).expiresAt, undefined)
  await app.keep(kept.fileId)
  assert.equal((await item(kept)).expiresAt, undefined)
  const link = await t.app.inject({
    method: 'PUT',
    url: `/v1/scopes/${own.id}/items/${linked.fileId}/review-link`,
    payload: { mode: 'latest', days: 7, comments: false },
    headers: { 'x-dev-person': 'jane' },
  })
  assert.equal(link.statusCode, 200, link.body)

  assert.equal(await removeExpiredFiles(t.db, t.store), 0, 'not yet')
  await t.db.query(`UPDATE entry SET expires_at = now() - interval '1 minute' WHERE scope_id = $1 AND expires_at IS NOT NULL`, [own.id])
  const { rows } = await t.db.query<{ id: string }>('SELECT principal_id AS id FROM scope_binding WHERE scope_id = $1', [own.id])
  const actorId = rows[0]!.id
  const hold = await t.db.tx((q) => placeHold(q, { scopeId: own.id, fileId: temp.fileId, kind: 'legal_hold', reason: 'Court order', actorId }))
  assert.equal(await removeExpiredFiles(t.db, t.store), 0, 'a hold wins')
  await t.db.tx((q) => releaseHold(q, own.id, hold.id, actorId, 'Withdrawn'))
  assert.equal(await removeExpiredFiles(t.db, t.store), 1)
  assert.equal((await item(temp)).code, 'not_found')
  for (const f of [kept, linked, plain]) assert.equal((await item(f)).state, 'ready')
  assert.equal((await jane().get(`/v1/scopes/${own.id}/usage`)).json().usedBytes, 15)
  assert.equal((await jane().get(`/v1/scopes/${own.id}/cleanup`)).json().temporary.files, 1)

  // Brought back from Trash after its time: someone wants it.
  await app.remove(linked.fileId)
  assert.equal(await removeExpiredFiles(t.db, t.store), 0, 'Trash has its own time')
  const back = await asApp(own.accessLobbyId, `/v1/scopes/${own.id}/items/${linked.fileId}/restore`, { method: 'POST', payload: {}, headers: { 'if-match': '"2"' } })
  assert.equal(back.statusCode, 200, back.body)
  assert.equal(await removeExpiredFiles(t.db, t.store), 0)
})

test('a file or version that a record uses is not cleaned up', async () => {
  const own = await connect('write', 'esi')
  const app = kitFor(own.accessLobbyId)
  const record = { type: 'loan', id: '1' }
  const whole = await app.put('whole.txt', 'whole', { keepHours: 1 })
  const exact = await app.put('exact.txt', 'exact', { keepHours: 1 })
  const free = await app.put('free.txt', 'free', { keepHours: 1 })
  const link = await app.link(record, { fileId: whole.fileId })
  await app.link(record, exact)
  await t.db.query(`UPDATE entry SET expires_at = now() - interval '1 minute' WHERE scope_id = $1 AND expires_at IS NOT NULL`, [own.id])
  assert.equal(await removeExpiredFiles(t.db, t.store), 1)
  await assert.rejects(app.item(free.fileId), { status: 404 })
  await app.item(exact.fileId)
  await app.unlink(link.id)
  assert.equal(await removeExpiredFiles(t.db, t.store), 1, 'unlinked, so its time counts again')
  await assert.rejects(app.item(whole.fileId), { status: 404 })

  // Earlier versions: only the exact one stays. A link to the file as a whole keeps no old version.
  const next = async (f: { fileId: string }) => {
    const { revision } = await app.item(f.fileId)
    const bytes = Buffer.from('newer')
    const digest = createHash('sha256').update(bytes).digest('hex')
    const post = async (path: string, json: object) => (await app.call('POST', `/scopes/${own.id}/uploads${path}`, { json, headers: { 'idempotency-key': randomUUID() } })).json()
    const u = (await post('', { fileId: f.fileId, expectedRevision: revision, bytes: 5 })) as { id: string }
    await app.call('PUT', `/scopes/${own.id}/uploads/${u.id}/parts/1`, { bytes, headers: { 'x-part-sha256': digest } })
    await post(`/${u.id}/complete`, { parts: [{ index: 1, bytes: 5, sha256: digest }] })
  }
  const other = await app.put('other.txt', 'other')
  await app.link(record, { fileId: other.fileId })
  await next(exact)
  await next(other)
  const seen = (await t.as('esi').get(`/v1/scopes/${own.id}/cleanup/versions?keepLatest=1`)).json()
  assert.deepEqual([seen.versions, seen.keptVersions, seen.largest[0].name], [1, 1, 'other.txt'])
})

test('people’s own files are never temporary, and an app cannot make a stored file so', async () => {
  const s = await jane().scope()
  const r = await jane().post(`/v1/scopes/${s}/uploads`, { name: 'x', parentId: null, bytes: 1, keepHours: 1 })
  assert.equal(r.json().code, 'temporary_apps_only')
  const own = await connect()
  const f = (await asApp(own.accessLobbyId, `/v1/scopes/${own.id}/folders`, { method: 'POST', payload: { name: 'F', parentId: null } })).json()
  const soon = await t.app.inject({
    method: 'PATCH',
    url: `/v1/scopes/${own.id}/items/${f.id}`,
    payload: { expiresAt: new Date().toISOString() },
    headers: { authorization: `Bearer ${token(own.accessLobbyId)}`, 'idempotency-key': randomUUID(), 'if-match': '"1"' },
  })
  assert.equal(soon.statusCode, 400)
  assert.ok(!Object.keys(APP_ROUTES).some((k) => /cleanup|versions\/remove/.test(k)), 'cleaning up is for people')
})

test('a wrong key gets no token', async () => {
  const other = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const app = donloft({ url: base, issuer, appId: TRACKER, privateKey: other.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string })
  await assert.rejects(app.scope(), { status: 401, code: 'invalid_client' })
})

test('an app sees only its own storage, and its owner does not find it among their own', async () => {
  const [a, b] = [await connect(), await connect()]
  assert.deepEqual((await asApp(a.accessLobbyId, '/v1/scopes')).json(), [{ id: a.id, label: 'An app', kind: 'application', role: 'editor' }])
  const mine = await jane().scope()
  for (const s of [b.id, mine]) {
    assert.equal((await asApp(a.accessLobbyId, `/v1/scopes/${s}/items`)).statusCode, 404)
    const up = await asApp(a.accessLobbyId, `/v1/scopes/${s}/uploads`, { method: 'POST', payload: { name: 'x', parentId: null, bytes: 1 } })
    assert.equal(up.statusCode, 404)
  }
  assert.deepEqual((await jane().get('/v1/scopes')).json().map((s: { kind: string }) => s.kind), ['personal'])
  assert.deepEqual((await t.as('kofi').get('/v1/apps')).json().items, [])
  assert.equal((await t.as('kofi').get(`/v1/scopes/${a.id}/items`)).statusCode, 404)
  assert.equal((await change('kofi', a.id, { state: 'off' })).statusCode, 404)
})

test('only a genuine, fresh app token counts', async () => {
  const { accessLobbyId: id } = await connect()
  const other = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const before = asked
  for (const [why, bad] of Object.entries({
    'another signer': token(id, {}, other.privateKey),
    'a person’s token': token(id, { aud: 'accesslobby-api' }),
    'two audiences': token(id, { aud: ['accesslobby-machine', 'accesslobby-api'] }),
    'another issuer': token(id, { iss: 'https://elsewhere.example' }),
    'a client that is no app': token(id, { azp: 'matlao-web' }),
    expired: token(id, { iat: now() - 600, exp: now() - 300 }),
    'valid for too long': token(id, { exp: now() + 3600 }),
    nonsense: 'abc',
    empty: '',
  })) {
    const r = await asApp(id, '/v1/scopes', { token: bad })
    assert.equal(r.statusCode, 401, why)
    assert.equal(r.json().code, 'app_sign_in_failed', why)
  }
  assert.equal(asked, before, 'AccessLobby was not bothered with them')
  // A bearer token is never a fallback to another way in.
  const both = await asApp(id, '/v1/scopes', { token: 'abc', headers: { 'x-dev-person': 'jane' } })
  assert.equal(both.statusCode, 401)
})

test('text that is no token is refused even when AccessLobby cannot be reached', async () => {
  const unreachable = async () => {
    throw new Error('AccessLobby was asked')
  }
  const actor = appSignIn(t.db, t.config.oidc, unreachable)
  for (const nonsense of ['not-a-token', '', 'a.b.c', token(TRACKER, { iss: 'https://elsewhere.test' })])
    await assert.rejects(actor({} as never, nonsense), { code: 'app_sign_in_failed' })
  await assert.rejects(actor({} as never, token(TRACKER)), { code: 'app_sign_in_unavailable' })
})

test('AccessLobby and the owner can each stop an app, and its files stay', async () => {
  const { id, accessLobbyId } = await connect()
  assert.equal((await asApp(accessLobbyId, `/v1/scopes/${id}/folders`, { method: 'POST', payload: { name: 'Records', parentId: null } })).statusCode, 201)
  const code = async () => {
    const r = await asApp(accessLobbyId, `/v1/scopes/${id}/items`)
    return r.statusCode === 200 ? 'in' : r.json().code
  }
  delete register[accessLobbyId]
  assert.equal(await code(), 'app_access_denied')
  register[accessLobbyId] = 'write'
  down = true
  assert.equal(await code(), 'app_sign_in_unavailable')
  down = false
  assert.equal(await code(), 'in')

  assert.equal((await change('jane', id, { state: 'off' })).json().state, 'off')
  assert.equal(await code(), 'app_off')
  await change('jane', id, { state: 'on' })
  assert.equal(await code(), 'in')

  // Registered again in AccessLobby: the new identity gets the same files, the old one nothing.
  const next = randomUUID()
  register[next] = 'write'
  assert.equal((await asApp(next, '/v1/scopes')).json().code, 'app_not_connected')
  assert.equal((await change('jane', id, { accessLobbyId: next })).statusCode, 200)
  assert.equal(await code(), 'app_not_connected')
  assert.equal((await asApp(next, `/v1/scopes/${id}/items`)).json().items[0].name, 'Records')
})

test('AccessLobby is asked once for many requests with one token', async () => {
  const { id, accessLobbyId } = await connect()
  const one = token(accessLobbyId)
  const before = asked
  await Promise.all(Array.from({ length: 5 }, () => asApp(accessLobbyId, `/v1/scopes/${id}/items`, { token: one })))
  assert.equal(asked, before + 1)
})

test('read access reads and changes nothing', async () => {
  const { id, accessLobbyId } = await connect('read')
  assert.equal((await asApp(accessLobbyId, `/v1/scopes/${id}/items`)).statusCode, 200)
  const r = await asApp(accessLobbyId, `/v1/scopes/${id}/folders`, { method: 'POST', payload: { name: 'x', parentId: null } })
  assert.equal(r.statusCode, 403)
  assert.equal(r.json().code, 'app_read_only')
})

test('every other route is closed to apps, and the document lists the open ones', async () => {
  const { accessLobbyId } = await connect()
  const open = new Set(Object.keys(APP_ROUTES).map((k) => routeKey(k.split(' ')[0]!, k.split(' ')[1]!)))
  const listed = operations(built)
    .filter((o) => (o.op.security as object[] | undefined)?.some((s) => 'appToken' in s))
    .map((o) => o.key)
  assert.deepEqual([...open].sort(), listed.sort())
  // Called straight on the server: the bodies here are not meant to fit the document.
  const closed = operations(built).filter((o) => / \/v1\//.test(o.key) && !/ \/v1\/(links|media)\//.test(o.key) && !open.has(o.key))
  assert.ok(closed.length > 30)
  const one = token(accessLobbyId)
  for (const o of closed) {
    const [method, path] = o.key.split(' ') as [string, string]
    const r = await fetch(base + path.replaceAll('{}', randomUUID()), { method, headers: { authorization: `Bearer ${one}` } })
    assert.equal(r.status, 403, o.key)
    assert.equal(((await r.json()) as { code: string }).code, 'app_not_allowed', o.key)
  }
})

test('only chosen people connect apps, each AccessLobby ID once', async () => {
  const { accessLobbyId, id } = await connect()
  const again = await jane().post('/v1/apps', { name: 'Copy', accessLobbyId })
  assert.equal(again.json().code, 'app_connected')
  const other = await connect()
  assert.equal((await change('jane', other.id, { accessLobbyId })).json().code, 'app_connected')

  const allowed = t.config.appDevelopers
  try {
    t.config.appDevelopers = [randomUUID()]
    assert.equal((await jane().get('/v1/apps')).json().mayConnect, false)
    assert.equal((await jane().post('/v1/apps', { name: 'New', accessLobbyId: randomUUID() })).json().code, 'apps_closed')
    assert.equal((await change('jane', id, { accessLobbyId: randomUUID() })).json().code, 'apps_closed')
    assert.equal((await change('jane', id, { state: 'off' })).statusCode, 200, 'stopping is always allowed')
    const me = (await jane().get('/v1/me')).json().principalId as string
    t.config.appDevelopers = [me]
    assert.equal((await jane().post('/v1/apps', { name: 'New', accessLobbyId: randomUUID() })).statusCode, 201)
  } finally {
    t.config.appDevelopers = allowed
  }
  assert.deepEqual(loadConfig({ DONLOFT_AUTH_MODE: 'dev' }).appDevelopers, [], 'nobody, unless the server names them')
})

/** A connected app that has signed in, and a file of one of these people. */
async function signedIn(access: 'read' | 'write' = 'read') {
  const app = await connect(access)
  assert.equal((await asApp(app.accessLobbyId, '/v1/scopes')).statusCode, 200)
  return app
}
async function fileOf(person: string, text = 'Hello app') {
  const p = t.as(person)
  const scope = await p.scope()
  const bytes = Buffer.from(text)
  const u = (await p.post(`/v1/scopes/${scope}/uploads`, { name: `f-${randomUUID()}.txt`, parentId: null, bytes: bytes.length })).json()
  const parts = []
  for (let i = 1; i <= u.partCount; i++) {
    const part = bytes.subarray((i - 1) * u.partSize, i * u.partSize)
    const sha256 = createHash('sha256').update(part).digest('hex')
    const r = await t.app.inject({
      method: 'PUT',
      url: `/v1/scopes/${scope}/uploads/${u.id}/parts/${i}`,
      payload: part,
      headers: { 'x-dev-person': person, 'x-part-sha256': sha256, 'content-type': 'application/octet-stream' },
    })
    assert.ok(r.statusCode < 300, r.body)
    parts.push({ index: i, bytes: part.length, sha256 })
  }
  const done = (await p.post(`/v1/scopes/${scope}/uploads/${u.id}/complete`, { parts })).json()
  return { scope, fileId: done.fileId as string, versionId: done.versionId as string }
}
type File = Awaited<ReturnType<typeof fileOf>>
const hand = (person: string, f: File, appId: string, more: object = {}) =>
  t.as(person).post(`/v1/scopes/${f.scope}/items/${f.fileId}/handoffs`, { appId, versionId: f.versionId, days: 7, ...more })
const stop = (person: string, scope: string, id: string) =>
  t.app.inject({ method: 'DELETE', url: `/v1/scopes/${scope}/handoffs/${id}`, headers: { 'x-dev-person': person } })
const received = async (app: { id: string; accessLobbyId: string }) =>
  (await asApp(app.accessLobbyId, `/v1/scopes/${app.id}/received`)).json().items as { id: string; name: string; note?: string; from: string; fetched: boolean }[]
const content = (app: { id: string; accessLobbyId: string }, id: string) => asApp(app.accessLobbyId, `/v1/scopes/${app.id}/received/${id}/content`)
const list = async (person: string, scope: string) => (await t.as(person).get(`/v1/scopes/${scope}/handoffs`)).json().items

test('a file handed to an app is that version only, and the person sees when it was downloaded', async () => {
  const appId = (await jane().get('/v1/apps')).json().items.find((a: { accessLobbyId: string }) => a.accessLobbyId === TRACKER).id
  const f = await fileOf('jane', 'Paid in full')
  const made = await hand('jane', f, appId, { note: ' Receipt for the drill ' })
  assert.equal(made.statusCode, 201, made.body)
  assert.equal(made.json().note, 'Receipt for the drill')
  assert.equal(made.json().versionNumber, 1)
  assert.equal(made.json().fetchedAt, undefined)

  const app = donloft({ url: base, issuer, appId: TRACKER, privateKey: appKey.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string })
  const [file] = await app.received()
  assert.ok(file)
  assert.equal(file.id, made.json().id)
  assert.deepEqual([file.note, file.from, file.fetched], ['Receipt for the drill', 'jane', false])
  const bytes = await (await app.receive(file.id)).text()
  assert.equal(bytes, 'Paid in full')
  assert.equal(createHash('sha256').update(bytes).digest('hex'), file.sha256)
  assert.ok((await list('jane', f.scope))[0].fetchedAt)
  assert.equal((await app.received())[0]?.fetched, true)

  // Nothing else of this person opened up.
  assert.equal((await asApp(TRACKER, `/v1/scopes/${f.scope}/items/${f.fileId}`)).statusCode, 404)
  // The listing says who can get the file, and the history says what happened.
  const entry = (await jane().get(`/v1/scopes/${f.scope}/items/${f.fileId}`)).json()
  assert.equal(entry.handoffs[0].appName, 'Tool Tracker')
  const history = (await jane().get(`/v1/scopes/${f.scope}/activity`)).json().items
  assert.deepEqual([history[0].action, history[0].detail], ['handoff.created', { app: 'Tool Tracker' }])
})

test('stopping, Trash, the end date and switching the app off each end the download', async () => {
  const app = await signedIn()
  const f = await fileOf('jane')
  const give = async () => (await hand('jane', f, app.id)).json().id as string

  const first = await give()
  assert.equal((await content(app, first)).body, 'Hello app')
  assert.equal((await stop('jane', f.scope, first)).statusCode, 204)
  assert.equal((await stop('jane', f.scope, first)).statusCode, 204, 'stopping twice is fine')
  assert.equal((await content(app, first)).statusCode, 404)
  assert.deepEqual(await received(app), [])

  const second = await give()
  const third = await give()
  assert.equal((await content(app, second)).statusCode, 404, 'the same version again replaces the earlier one')
  assert.deepEqual((await received(app)).map((x) => x.id), [third])

  await change('jane', app.id, { state: 'off' })
  assert.equal((await content(app, third)).json().code, 'app_off')
  assert.equal((await list('jane', f.scope))[0].app.state, 'off')
  assert.equal((await hand('jane', f, app.id)).json().code, 'app_not_ready')
  await change('jane', app.id, { state: 'on' })

  await t.db.query(`UPDATE file_handoff SET expires_at = now() - interval '1 second' WHERE id = $1`, [third])
  assert.equal((await content(app, third)).statusCode, 404)
  assert.equal((await list('jane', f.scope))[0].state, 'expired')

  const fourth = await give()
  const entry = (await jane().get(`/v1/scopes/${f.scope}/items/${f.fileId}`)).json()
  const headers = { 'if-match': `"${entry.revision}"`, 'idempotency-key': randomUUID() }
  const trashed = await jane().post(`/v1/scopes/${f.scope}/items/${f.fileId}/trash`, undefined, headers)
  assert.equal(trashed.statusCode, 200, trashed.body)
  assert.equal((await content(app, fourth)).statusCode, 404)
  await jane().post(`/v1/scopes/${f.scope}/items/${f.fileId}/restore`, undefined, {
    'if-match': `"${trashed.json().revision}"`,
    'idempotency-key': randomUUID(),
  })
  assert.equal((await content(app, fourth)).statusCode, 404, 'restoring does not hand it over again')
})

test('only a real, signed-in app that the person may use gets a file', async () => {
  const waiting = await connect()
  const app = await signedIn()
  const other = await signedIn()
  const f = await fileOf('jane')
  const mine = (await jane().get('/v1/handoff-apps')).json().items as { id: string; state: string }[]
  assert.equal(mine.find((a) => a.id === waiting.id)!.state, 'waiting')
  assert.equal(mine.find((a) => a.id === app.id)!.state, 'ready')
  assert.equal((await hand('jane', f, waiting.id)).json().code, 'app_not_ready')
  assert.equal((await hand('jane', f, randomUUID())).statusCode, 404)
  assert.equal((await hand('jane', { ...f, versionId: randomUUID() }, app.id)).statusCode, 404)

  // Another app, another person and even the app's own owner cannot use the app's side.
  const id = (await hand('jane', f, app.id)).json().id as string
  assert.equal((await content(other, id)).statusCode, 404)
  assert.equal((await asApp(other.accessLobbyId, `/v1/scopes/${app.id}/received`)).statusCode, 404)
  assert.equal((await jane().get(`/v1/scopes/${app.id}/received`)).statusCode, 404)
  assert.equal((await stop('kofi', f.scope, id)).statusCode, 404)
  assert.equal((await t.as('kofi').get(`/v1/scopes/${f.scope}/handoffs`)).statusCode, 404)

  // Someone else's app is not offered, until the server names it for everyone.
  const k = await fileOf('kofi')
  assert.deepEqual((await t.as('kofi').get('/v1/handoff-apps')).json().items, [])
  assert.equal((await hand('kofi', k, app.id)).statusCode, 404)
  try {
    t.config.sharedApps = [app.accessLobbyId]
    assert.deepEqual((await t.as('kofi').get('/v1/handoff-apps')).json().items.map((a: { id: string }) => a.id), [app.id])
    const theirs = (await hand('kofi', k, app.id)).json().id as string
    assert.equal((await content(app, theirs)).statusCode, 200)
    // jane connected the app, but kofi's file was given to the app and not to jane.
    assert.equal((await jane().get(`/v1/scopes/${k.scope}/items/${k.fileId}`)).statusCode, 404)
    t.config.sharedApps = []
    assert.equal((await content(app, theirs)).statusCode, 404, 'taking the name off the list stops it')
    assert.equal((await list('kofi', k.scope))[0].app.state, 'off')
  } finally {
    t.config.sharedApps = []
  }
  assert.deepEqual(loadConfig({ DONLOFT_AUTH_MODE: 'dev' }).sharedApps, [], 'no app is for everyone by default')
  assert.throws(() => loadConfig({ DONLOFT_AUTH_MODE: 'dev', DONLOFT_SHARED_APPS: '*' }), /AccessLobby app IDs/)
})

test('both lists come in pages', async () => {
  const app = await signedIn()
  const files = [await fileOf('ama'), await fileOf('ama'), await fileOf('ama')]
  try {
    t.config.sharedApps = [app.accessLobbyId]
    const ids: string[] = []
    for (const f of files) ids.push((await hand('ama', f, app.id)).json().id)
    const walk = async (get: (query: string) => Promise<{ json: () => any }>) => {
      const seen: string[] = []
      for (let query = '?limit=2'; query; ) {
        const page = (await get(query)).json()
        seen.push(...page.items.map((x: { id: string }) => x.id))
        query = page.nextCursor ? `?limit=2&cursor=${page.nextCursor}` : ''
      }
      return seen
    }
    assert.deepEqual(await walk((query) => t.as('ama').get(`/v1/scopes/${files[0]!.scope}/handoffs${query}`)), [...ids].reverse())
    assert.deepEqual(await walk((query) => asApp(app.accessLobbyId, `/v1/scopes/${app.id}/received${query}`)), ids)
  } finally {
    t.config.sharedApps = []
  }
})

const kit = () =>
  donloft({ url: base, issuer, appId: TRACKER, privateKey: appKey.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string })
const trackerId = async () =>
  (await jane().get('/v1/apps')).json().items.find((a: { accessLobbyId: string }) => a.accessLobbyId === TRACKER).id as string
const SITE = 'https://tracker.example'

test('the event list tells an app what it was given and what ended, in order, from where it stopped', async () => {
  const app = kit()
  const id = await trackerId()
  await dispatchEvents(t.db)
  const start = (await app.events({ from: 'end' })).cursor
  assert.deepEqual(await app.events({ cursor: start }), { items: [], cursor: start, more: false })

  const f = await fileOf('jane')
  const first = (await hand('jane', f, id)).json().id
  const second = (await hand('jane', f, id)).json().id
  await stop('jane', f.scope, second)
  await stop('jane', f.scope, second)
  assert.deepEqual((await app.events({ cursor: start })).items, [], 'nothing is listed before it has its place')
  await dispatchEvents(t.db)

  const seen: [string, unknown, unknown][] = []
  const saved: string[] = []
  const at = await app.catchUp(start, (e) => seen.push([e.type, e.data.resourceId, e.data.replaces]), (c) => saved.push(c))
  assert.deepEqual(seen, [
    ['handoff.created', first, undefined],
    ['handoff.ended', first, undefined],
    ['handoff.created', second, first],
    ['handoff.ended', second, undefined],
  ])
  assert.deepEqual(saved, [at])
  const page = await app.events({ cursor: start, limit: 3 })
  assert.deepEqual([page.items.length, page.more], [3, true])
  assert.equal((await app.events({ cursor: page.cursor, limit: 3 })).items.length, 1)
  // It holds IDs only: not whose file it was, nor its name.
  assert.deepEqual(Object.keys(page.items[0]!.data).sort(), ['resourceId', 'scopeId'])

  // The person's own list is theirs; the app's is for the app and whoever connected it.
  assert.equal((await jane().get(`/v1/scopes/${id}/events?from=end`)).statusCode, 200)
  assert.equal((await t.as('kofi').get(`/v1/scopes/${id}/events`)).statusCode, 404)
  assert.equal((await asApp(TRACKER, `/v1/scopes/${f.scope}/events`)).statusCode, 404)
})

test('Trash and leaving out of order: every way of ending a handoff is an event', async () => {
  const app = kit()
  const id = await trackerId()
  await dispatchEvents(t.db)
  const start = (await app.events({ from: 'end' })).cursor
  const f = await fileOf('jane')
  const given = (await hand('jane', f, id)).json().id
  const entry = (await jane().get(`/v1/scopes/${f.scope}/items/${f.fileId}`)).json()
  await jane().post(`/v1/scopes/${f.scope}/items/${f.fileId}/trash`, undefined, { 'if-match': `"${entry.revision}"`, 'idempotency-key': randomUUID() })
  await dispatchEvents(t.db)
  assert.deepEqual((await app.events({ cursor: start })).items.map((e) => [e.type, e.data.resourceId]), [
    ['handoff.created', given],
    ['handoff.ended', given],
  ])
})

test('a reader who missed dropped events, or whose server was restored, is told', async () => {
  const { id, accessLobbyId } = await connect('write', 'esi')
  const list = async (query = '') => asApp(accessLobbyId, `/v1/scopes/${id}/events${query}`)
  const make = async () => {
    await asApp(accessLobbyId, `/v1/scopes/${id}/folders`, { method: 'POST', payload: { name: randomUUID(), parentId: null } })
    await dispatchEvents(t.db)
  }
  const cursor = async (query = '') => (await list(query)).json().cursor as string
  const empty = await cursor('?from=end')
  await make()
  const one = await cursor()
  await make()
  const two = await cursor()
  await t.db.query(`UPDATE outbox SET delivered_at = now() - interval '31 days' WHERE scope_id = $1`, [id])
  await pruneEvents(t.db)
  assert.equal((await list(`?cursor=${two}`)).statusCode, 200, 'a reader who had seen them all missed nothing')
  for (const c of [empty, one]) {
    assert.equal((await list(`?cursor=${c}`)).statusCode, 410)
    assert.equal((await list(`?cursor=${c}`)).json().code, 'events_gone')
  }
  assert.equal(await cursor(), await cursor('?from=end'))
  await make()
  assert.equal((await list(`?cursor=${two}`)).json().items.length, 1)

  // Restored from a backup: the same position belongs to another event now.
  const three = await cursor(`?cursor=${two}`)
  await t.db.query(`UPDATE outbox SET id = gen_random_uuid() WHERE scope_id = $1`, [id])
  assert.equal((await list(`?cursor=${three}`)).json().code, 'events_gone')
  assert.equal((await list('?cursor=nonsense')).json().code, 'invalid_cursor')
  assert.equal((await list(`?cursor=${two}&from=end`)).statusCode, 400)
})

// docs/31-apps.md, "Originals of product files": what the brief of 26 December asks of the files of one product.
test('the files of one product: originals by selling unit, words and pictures made from them, shops, countries and companies', async () => {
  const own = await connect('write', 'esi')
  const pim = kitFor(own.accessLobbyId)
  const product = { type: 'product', id: 'toothbrush' }

  // An original photo for each selling unit, and the safety sheet.
  const originals: Record<string, Awaited<ReturnType<typeof pim.put>>> = {}
  for (const unit of ['piece', 'pack', 'carton', 'pallet']) {
    originals[unit] = await pim.put(`toothbrush-${unit}.txt`, `photo of a ${unit}`, { once: `original-${unit}` })
    await pim.link({ ...product, purpose: `original.${unit}` }, originals[unit])
  }
  const sheet = await pim.put('toothbrush-safety.txt', 'safety sheet', { once: 'sheet' })
  await pim.link({ ...product, purpose: 'safety-sheet' }, sheet)
  const purposes = async (record: string) => (await pim.links({ type: 'product', record })).map((l) => l.record.purpose)
  assert.deepEqual(await purposes('toothbrush'), ['original.piece', 'original.pack', 'original.carton', 'original.pallet', 'safety-sheet'])

  // What was read or made from an original points at that exact version of it.
  const from = (o: { versionId: string }, purpose: string) => ({ type: 'made-from', id: o.versionId, purpose })
  const text = await pim.put('toothbrush-pack-words.txt', 'Soft. 6 pieces.', { once: 'words' })
  await pim.link(from(originals.pack!, 'text'), text)
  const refined: typeof text[] = []
  for (const unit of ['piece', 'pack']) {
    const made = await pim.put(`toothbrush-${unit}-refined-1.txt`, `refined ${unit}`, { once: `refined-${unit}-1` })
    await pim.link(from(originals[unit]!, 'refined'), made)
    refined.push(made)
  }
  // Only the pack is done again. The first try, the original and the piece stay as they were.
  const again = await pim.put('toothbrush-pack-refined-2.txt', 'refined pack, better', { once: 'refined-pack-2' })
  await pim.link(from(originals.pack!, 'refined'), again)
  const madeFrom = async (o: { versionId: string }) => (await pim.links({ type: 'made-from', record: o.versionId })).map((l) => l.fileId)
  assert.deepEqual(await madeFrom(originals.pack!), [text.fileId, refined[1]!.fileId, again.fileId])
  assert.deepEqual(await madeFrom(originals.piece!), [refined[0]!.fileId])
  assert.equal(await (await pim.get(originals.pack!.fileId, originals.pack!.versionId)).text(), 'photo of a pack')

  // One file for two countries and two companies, a different one for another shop: nothing is stored again.
  const used = async () => (await asApp(own.accessLobbyId, `/v1/scopes/${own.id}/usage`)).json().usedBytes
  const before = await used()
  for (const id of ['shop-gh/company-a', 'shop-tg/company-a', 'shop-gh/company-b']) await pim.link({ type: 'listing', id: `toothbrush/${id}`, purpose: 'main' }, again)
  await pim.link({ type: 'listing', id: 'toothbrush/other-shop/company-a', purpose: 'main' }, refined[0]!)
  assert.equal(await used(), before)
  assert.equal((await pim.links({ fileId: again.fileId })).filter((l) => l.record.type === 'listing').length, 3)
  // One company stops selling it: the others keep the picture.
  const [ended] = await pim.links({ type: 'listing', record: 'toothbrush/shop-gh/company-b' })
  await pim.unlink(ended!.id)
  const left = (await pim.links({ fileId: again.fileId })).filter((l) => l.record.type === 'listing')
  assert.deepEqual(left.map((l) => [l.record.id, l.state]), [['toothbrush/shop-gh/company-a', 'available'], ['toothbrush/shop-tg/company-a', 'available']])
})

test('the kit reads a genuine webhook and refuses any other', () => {
  const secret = `whsec_${Buffer.from('a secret of the right length 1234').toString('base64')}`
  const body = '{"type":"handoff.created","timestamp":"2026-12-24T09:00:00.000Z","data":{"scopeId":"s","resourceId":"é"}}'
  const at = now()
  const headers = (more = {}) => ({ 'webhook-id': 'e1', 'webhook-timestamp': String(at), 'webhook-signature': `v1,AAAA ${signWebhook(secret, 'e1', at, body)}`, ...more })
  assert.equal(readWebhook(secret, body, headers()).data.resourceId, 'é')
  assert.equal(readWebhook(secret, Buffer.from(body), new Headers(headers())).id, 'e1')
  const refused = { code: 'bad_webhook' }
  assert.throws(() => readWebhook(secret, body.replace('é', 'e'), headers()), refused)
  assert.throws(() => readWebhook(secret, body, headers({ 'webhook-id': 'e2' })), refused)
  assert.throws(() => readWebhook('whsec_AAAA', body, headers()), refused)
  assert.throws(() => readWebhook(secret, body, {}), refused)
  const old = at - 600
  assert.throws(() => readWebhook(secret, body, headers({ 'webhook-timestamp': String(old), 'webhook-signature': signWebhook(secret, 'e1', old, body) })), refused)
})

test('an app asks for a file, the person gives one, and it is linked to the record', async () => {
  const app = kit()
  const id = await trackerId()
  const record = { type: 'drill', id: '12', label: 'Drill 12', url: SITE + '/tools/12', purpose: 'receipt' }
  const ask = { note: 'Receipt for Drill 12', days: 30 as const, accept: ['text/*'], record, returnUrl: SITE + '/done?x=1' }
  await assert.rejects(app.askForFile(ask), { code: 'website_needed' })
  assert.equal((await change('jane', id, { website: 'ftp://tracker.example' })).statusCode, 400)
  assert.equal((await change('jane', id, { website: 'http://tracker.example' })).statusCode, 400)
  assert.equal((await change('jane', id, { website: SITE + '/about' })).json().website, SITE)
  for (const returnUrl of ['https://elsewhere.example/', 'https://tracker.example.elsewhere.example/', 'https://x@tracker.example/', 'javascript:alert(1)', '/done'])
    await assert.rejects(app.askForFile({ returnUrl }), { code: 'not_on_website' }, returnUrl)
  await assert.rejects(app.askForFile({ record: { ...record, url: 'https://elsewhere.example/' } }), { code: 'not_on_website' })

  const pick = await app.askForFile(ask)
  assert.equal(pick.url, `https://donloft.test/#pick/${pick.id}`)
  assert.equal(pick.state, 'open')
  const q = (await jane().get(`/v1/picks/${pick.id}`)).json()
  assert.deepEqual([q.app.name, q.app.state, q.note, q.record, q.days, q.returnUrl], ['Tool Tracker', 'ready', ask.note, 'Drill 12', 30, ask.returnUrl])
  // Someone this app is not offered to sees who asks, and cannot give it anything.
  assert.equal((await t.as('kofi').get(`/v1/picks/${pick.id}`)).json().app.state, 'off')
  const k = await fileOf('kofi')
  assert.equal((await hand('kofi', k, id, { pickId: pick.id })).statusCode, 404)
  // Another app cannot use it.
  const other = await signedIn()
  assert.equal((await asApp(other.accessLobbyId, `/v1/scopes/${other.id}/picks/${pick.id}`)).statusCode, 404)

  const f = await fileOf('jane', 'Paid')
  assert.equal((await hand('jane', f, other.id, { pickId: pick.id })).statusCode, 404)
  const given = await hand('jane', f, id, { pickId: pick.id })
  assert.equal(given.statusCode, 201, given.body)
  assert.deepEqual(given.json().records, [{ label: 'Drill 12', url: record.url }])
  assert.equal(given.json().note, ask.note)
  assert.equal((await hand('jane', f, id, { pickId: pick.id })).json().code, 'pick_closed')
  const answered = await app.pick(pick.id)
  assert.deepEqual([answered.state, answered.receivedId], ['given', given.json().id])
  assert.equal(await (await app.receive(answered.receivedId!)).text(), 'Paid')
  const [link] = await app.links({ type: 'drill', record: '12' })
  assert.deepEqual([link!.receivedId, link!.record, link!.state], [answered.receivedId, record, 'available'])
  const entry = (await jane().get(`/v1/scopes/${f.scope}/items/${f.fileId}`)).json()
  assert.deepEqual(entry.handoffs[0].records, [{ label: 'Drill 12', url: record.url }])
  await dispatchEvents(t.db)

  // Given again for longer: the record moves to the new handoff.
  const again = (await hand('jane', f, id, { days: 90 })).json()
  assert.deepEqual(again.records, given.json().records)
  assert.equal((await app.links({ receivedId: again.id })).length, 1)
  await stop('jane', f.scope, again.id)
  assert.equal((await app.links({ receivedId: again.id }))[0]!.state, 'unavailable')

  // The address of a site that is no longer the app's is not shown.
  await change('jane', id, { website: null })
  const pastRow = (await list('jane', f.scope)).find((h: { id: string }) => h.id === again.id)
  assert.deepEqual(pastRow.records, [{ label: 'Drill 12' }])
  assert.equal((await jane().get(`/v1/picks/${pick.id}`)).json().returnUrl, undefined)

  // A wrong kind of file, and a request that ran out.
  const photo = await app.askForFile({ accept: ['image/*'] })
  assert.equal((await hand('jane', f, id, { pickId: photo.id })).json().code, 'wrong_type')
  await t.db.query(`UPDATE file_pick SET expires_at = now() - interval '8 days' WHERE id = $1`, [photo.id])
  assert.equal((await app.pick(photo.id)).state, 'expired')
  assert.equal(await prunePicks(t.db), 1)
  await assert.rejects(app.pick(photo.id), { status: 404 })
})

test('an app links its own files to its records', async () => {
  const app = kit()
  const file = await app.put(`${randomUUID()}.txt`, new Blob(['Long enough for ', 'several parts']))
  const record = { type: 'loan', id: 'L 7' }
  const made = await app.link(record, file)
  assert.deepEqual([made.fileId, made.versionId, made.state], [file.fileId, file.versionId, 'available'])
  assert.equal((await app.link({ ...record, label: 'Loan 7' }, file)).id, made.id)
  assert.equal((await app.links({ fileId: file.fileId }))[0]!.record.label, 'Loan 7')
  assert.ok((await app.list()).some((x) => x.id === file.fileId))
  await app.remove(file.fileId)
  assert.equal((await app.links({ fileId: file.fileId }))[0]!.state, 'unavailable')
  await assert.rejects(app.link({ type: 'loan', id: '8' }, file), { status: 404 })
  await app.unlink(made.id)
  assert.deepEqual(await app.links({ fileId: file.fileId }), [])
  await assert.rejects(app.link(record, { receivedId: randomUUID() }), { status: 404 })
  assert.equal((await jane().get(`/v1/scopes/${await trackerId()}/references`)).statusCode, 404)
})

test('the kit gets a new token after a refusal, and asks again when DonLoft is busy', async () => {
  let refusals = 1
  let busy = 1
  const asked: string[] = []
  const app = donloft({
    url: base,
    issuer,
    appId: TRACKER,
    privateKey: appKey.privateKey,
    fetch: async (u, init) => {
      const path = new URL(String(u)).pathname
      asked.push(path)
      if (path === '/v1/scopes' && refusals-- > 0) return Response.json({ code: 'app_sign_in_failed' }, { status: 401 })
      if (path === '/v1/scopes' && busy-- > 0) return Response.json({ code: 'rate_limited' }, { status: 429 })
      return fetch(u, init)
    },
  })
  await app.scope()
  assert.equal(asked.filter((p) => p === '/token').length, 2)
  const refusing = donloft({ url: base, issuer, appId: TRACKER, privateKey: appKey.privateKey, fetch: async () => Promise.reject(new TypeError('fetch failed')) })
  await assert.rejects(refusing.scope(), { code: 'unreachable' })
})

test('an app keeps its own files as evidence, and cannot end what DonLoft placed', async () => {
  const a = await connect()
  const scope = `/v1/scopes/${a.id}`
  const put = async (name: string) => {
    const body = Buffer.from('proof')
    const sha256 = createHash('sha256').update(body).digest('hex')
    const u = (await asApp(a.accessLobbyId, `${scope}/uploads`, { method: 'POST', payload: { name, parentId: null, bytes: 5 } })).json()
    await t.app.inject({
      method: 'PUT',
      url: `${scope}/uploads/${u.id}/parts/1`,
      headers: { authorization: `Bearer ${token(a.accessLobbyId)}`, 'x-part-sha256': sha256, 'content-type': 'application/octet-stream' },
      payload: body,
    })
    await asApp(a.accessLobbyId, `${scope}/uploads/${u.id}/complete`, { method: 'POST', payload: { parts: [{ index: 1, bytes: 5, sha256 }] } })
    return u.fileId as string
  }
  const id = await put('delivery.txt')
  const until = new Date(Date.now() + 86400_000).toISOString()
  const key = { 'idempotency-key': 'hold-1' }
  const place = () =>
    asApp(a.accessLobbyId, `${scope}/items/${id}/holds`, { method: 'POST', headers: key, payload: { kind: 'retention', until, reason: 'Proof', reference: 'TRIP-1' } })
  const made = await place()
  assert.equal(made.statusCode, 201, made.body)
  assert.equal(made.json().mode, 'governance')
  assert.deepEqual((await place()).json(), made.json(), 'a repeated request makes one hold')
  assert.equal((await asApp(a.accessLobbyId, `${scope}/items/${id}`)).json().kept.until, until)

  const later = new Date(Date.now() + 5 * 86400_000).toISOString()
  const moved = await t.app.inject({
    method: 'PATCH',
    url: `${scope}/holds/${made.json().id}`,
    headers: { authorization: `Bearer ${token(a.accessLobbyId)}` },
    payload: { until: later },
  })
  assert.equal(moved.json().until, later, moved.body)
  const release = (hold: string) => asApp(a.accessLobbyId, `${scope}/holds/${hold}/release`, { method: 'POST', payload: { reason: 'Done' } })
  assert.equal((await release(made.json().id)).statusCode, 200)
  assert.equal((await release(made.json().id)).statusCode, 404)

  const owner = await t.db.query<{ id: string }>('SELECT principal_id AS id FROM scope_binding WHERE scope_id = $1 LIMIT 1', [a.id])
  const ours = await t.db.tx((q) => placeHold(q, { scopeId: a.id, fileId: id, kind: 'legal_hold', reason: 'x', actorId: owner.rows[0]!.id }))
  assert.equal((await release(ours.id)).statusCode, 404)
  // The person who owns the app's storage cannot place or end holds either.
  assert.equal((await jane().post(`${scope}/items/${id}/holds`, { kind: 'legal_hold', reason: 'x' })).json().code, 'apps_only')
})

describe('media for apps', () => {
  /** Apps connected by someone else, so the one-person app limit is not reached. */
  async function mediaApp() {
    const accessLobbyId = randomUUID()
    register[accessLobbyId] = 'write'
    const r = await t.as('media-dev').post('/v1/apps', { name: 'A media app', accessLobbyId })
    assert.equal(r.statusCode, 201, r.body)
    const app = { ...r.json(), accessLobbyId } as { id: string; accessLobbyId: string }
    assert.equal((await asApp(accessLobbyId, '/v1/scopes')).statusCode, 200)
    return app
  }
  /** A file the app keeps in its own workspace. */
  async function appFile(app: { id: string; accessLobbyId: string }, data: Buffer, name: string) {
    const sha256 = createHash('sha256').update(data).digest('hex')
    const u = await asApp(app.accessLobbyId, `/v1/scopes/${app.id}/uploads`, { method: 'POST', payload: { name, parentId: null, bytes: data.length, sha256 } })
    assert.equal(u.statusCode, 201, u.body)
    const parts = []
    for (let i = 1; i <= u.json().partCount; i++) {
      const part = data.subarray((i - 1) * u.json().partSize, i * u.json().partSize)
      const h = createHash('sha256').update(part).digest('hex')
      const r = await asApp(app.accessLobbyId, `/v1/scopes/${app.id}/uploads/${u.json().id}/parts/${i}`, {
        method: 'PUT',
        payload: part as unknown as object,
        headers: { 'x-part-sha256': h, 'content-type': 'application/octet-stream' },
      })
      assert.ok(r.statusCode < 300, r.body)
      parts.push({ index: i, bytes: part.length, sha256: h })
    }
    const done = await asApp(app.accessLobbyId, `/v1/scopes/${app.id}/uploads/${u.json().id}/complete`, { method: 'POST', payload: { parts } })
    assert.equal(done.statusCode, 202, done.body)
    return { fileId: done.json().fileId as string, versionId: done.json().versionId as string }
  }

  test('an app declares a profile, registers a size it made, and signs addresses with its own key', async () => {
    const app = await mediaApp()
    const other = await mediaApp()
    const f = await appFile(app, Buffer.from('a product photo, as the app keeps it'), 'p1.txt')
    const profile = `card-${randomUUID().slice(0, 8)}`
    const declared = await asApp(app.accessLobbyId, `/v1/media-profiles/${profile}`, { method: 'PUT', payload: { kind: 'photo', description: 'Shop card' } })
    assert.equal(declared.statusCode, 201, declared.body)
    const taken = await asApp(other.accessLobbyId, `/v1/media-profiles/${profile}`, { method: 'PUT', payload: { kind: 'photo' } })
    assert.equal(taken.json().code, 'name_taken')

    const webp = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#c33' } }).webp().toBuffer()
    const put = (body: Buffer, query: string, type = 'image/webp', who = app) =>
      t.app.inject({
        method: 'PUT',
        url: `/v1/scopes/${who.id}/items/${f.fileId}/versions/${f.versionId}/renditions/${profile}/card${query}`,
        payload: body,
        headers: { authorization: `Bearer ${token(who.accessLobbyId)}`, 'content-type': type },
      })
    assert.equal((await put(webp, '?width=64&height=40')).json().code, 'wrong_size')
    assert.equal((await put(Buffer.from('nope'), '?width=64&height=48')).json().code, 'unreadable')
    assert.equal((await put(webp, '?width=64&height=48', 'video/mp4')).json().code, 'wrong_type')
    assert.equal((await put(webp, '?width=64&height=48', 'image/webp', other)).statusCode, 403)
    const saved = await put(webp, '?width=64&height=48')
    assert.equal(saved.statusCode, 201, saved.body)
    const again = await put(webp, '?width=64&height=48')
    assert.equal(again.statusCode, 200, 'a second time replaces it')

    const item = (await asApp(app.accessLobbyId, `/v1/scopes/${app.id}/items/${f.fileId}`)).json()
    assert.equal(item.media.others[0].profile, profile)
    const own = await asApp(app.accessLobbyId, item.media.others[0].url)
    assert.equal(own.statusCode, 200)
    assert.equal(own.headers['content-type'], 'image/webp')

    // The app's own key signs addresses in its own workspace only.
    const k = (await asApp(app.accessLobbyId, `/v1/scopes/${app.id}/media-key`, { method: 'POST' })).json()
    assert.match(k.kid, new RegExp(`^app\\.${app.id}\\.1$`))
    assert.equal((await asApp(other.accessLobbyId, `/v1/scopes/${app.id}/media-key`, { method: 'POST' })).statusCode, 403)
    const path: string = again.json().path
    assert.match(path, new RegExp(`^/s/${app.id}/[0-9a-f-]{36}\\.webp$`))
    const e = Math.floor(Date.now() / 1000) + 600
    const sig = (p: string) => createHmac('sha256', Buffer.from(k.key, 'base64url')).update(`${p}\n${e}`).digest('base64url')
    const at = (p: string) => t.app.inject({ method: 'GET', url: `/v1/media${p}?e=${e}&k=${k.kid}&s=${sig(p)}` })
    assert.equal((await at(path)).statusCode, 200)
    // The kit signs the same way.
    const kitUrl = new URL(mediaSigner({ ...k, base: 'http://x/v1/media' }).sign(path, { seconds: 600 }).url)
    assert.equal((await t.app.inject({ method: 'GET', url: kitUrl.pathname + kitUrl.search })).statusCode, 200)
    assert.throws(() => mediaSigner(k).sign(path, { seconds: 7200 }))
    const elsewhere = path.replace(app.id, other.id)
    assert.equal((await at(elsewhere)).statusCode, 404)

    const end = await asApp(app.accessLobbyId, `/v1/scopes/${app.id}/media-key/${k.kid}`, { method: 'DELETE' })
    assert.equal(end.statusCode, 204)
    assert.equal((await at(path)).statusCode, 404, 'an ended key stops at once')
    const next = (await asApp(app.accessLobbyId, `/v1/scopes/${app.id}/media-key`, { method: 'POST' })).json()
    assert.notEqual(next.kid, k.kid)
    const profiles = (await asApp(app.accessLobbyId, '/v1/media-profiles')).json().items
    assert.ok(profiles.some((p: { name: string; owner: string }) => p.name === 'photo' && p.owner === 'donloft'))
  })
})

test('spaces keep the shops of one app apart', async () => {
  const own = await connect('write', 'yaw')
  const app = kitFor(own.accessLobbyId)
  const [a, b] = [app.space('shop-a', 'Shop A'), app.space('shop-b', 'Shop B')]
  const mine = await app.put('main.txt', 'main')
  const photo = await a.put('return.txt', 'shop A only', { once: 'r1', keepHours: 24 })
  assert.deepEqual(await a.put('return.txt', 'shop A only', { once: 'r1', keepHours: 24 }), photo)
  assert.equal(await (await a.get(photo.fileId, photo.versionId)).text(), 'shop A only')
  // The wrong shop, and the main storage, find nothing: to read, to change or by name.
  for (const other of [b, app]) {
    await assert.rejects(other.get(photo.fileId, photo.versionId), { status: 404 })
    await assert.rejects(other.item(photo.fileId), { status: 404 })
    await assert.rejects(other.remove(photo.fileId), { status: 404 })
    await assert.rejects(other.mediaLinks(photo.fileId, photo.versionId), { status: 404 })
  }
  await assert.rejects(a.get(mine.fileId, mine.versionId), { status: 404 })
  const folder = await a.createFolder('Returns')
  await assert.rejects(b.put('x.txt', 'x', { folderId: folder.id }), { status: 404 })
  assert.deepEqual((await b.list()).map((i) => i.name), [])
  await b.put('return.txt', 'the same name is free in another shop')
  await dispatchEvents(t.db)
  assert.ok((await a.events()).items.length > 0)
  assert.ok(!(await b.events()).items.some((e) => e.data.resourceId === photo.fileId))

  // Another app, and other people, find neither the list nor the files.
  const stranger = await connect('write', 'yaw')
  const [aId, bId] = [await a.scope(), await b.scope()]
  for (const url of [`/v1/scopes/${aId}/items`, `/v1/scopes/${own.id}/spaces`]) {
    assert.equal((await asApp(stranger.accessLobbyId, url)).statusCode, 404, url)
    assert.equal((await t.as('kofi').get(url)).statusCode, 404, url)
  }
  // With Read only access the app opens what is there, and makes nothing.
  register[own.accessLobbyId] = 'read'
  const reading = kitFor(own.accessLobbyId)
  assert.equal(await (await reading.space('shop-a').get(photo.fileId, photo.versionId)).text(), 'shop A only')
  await assert.rejects(reading.space('shop-c').list(), { code: 'app_read_only' })
  register[own.accessLobbyId] = 'write'
  assert.equal(await app.scope(), own.id, 'the app still finds its main storage first')
  assert.equal((await asApp(own.accessLobbyId, '/v1/scopes')).json().length, 1)

  // Who connected the app sees the list, and nothing new among their own workspaces or apps.
  const seen = (await t.as('yaw').get(`/v1/scopes/${own.id}/spaces`)).json().items
  assert.deepEqual(seen.map((s: { id: string; key: string; name: string; usedBytes: number }) => [s.id, s.key, s.name, s.usedBytes]), [
    [aId, 'shop-a', 'Shop A', 11],
    [bId, 'shop-b', 'Shop B', 37],
  ])
  assert.equal((await t.as('yaw').get('/v1/apps')).json().items.length, 2)
  assert.deepEqual((await t.as('yaw').get('/v1/scopes')).json().map((s: { kind: string }) => s.kind), ['personal'])

  // Temporary files end in a space too.
  await t.db.query(`UPDATE entry SET expires_at = now() - interval '1 minute' WHERE scope_id = $1 AND expires_at IS NOT NULL`, [aId])
  assert.equal(await removeExpiredFiles(t.db, t.store), 1)

  assert.equal((await change('yaw', own.id, { state: 'off' })).statusCode, 200)
  await assert.rejects(b.list(), { code: 'app_off' })
})

test('making a space is safe to repeat, renames it, and has limits', async () => {
  const own = await connect('write', 'efua')
  const put = (key: string, name = key, id = own.id) => asApp(own.accessLobbyId, `/v1/scopes/${id}/spaces/${key}`, { method: 'PUT', payload: { name } })
  const both = await Promise.all([put('shop', 'One'), put('shop', 'One')])
  assert.deepEqual(both.map((r) => r.statusCode).sort(), [200, 201])
  assert.equal(both[0]!.json().id, both[1]!.json().id)
  assert.equal((await put('shop', 'Two')).json().name, 'Two')
  assert.equal((await kitFor(own.accessLobbyId).spaces())[0]!.name, 'Two')
  const space = both[0]!.json().id as string
  assert.equal((await put('nested', 'x', space)).json().code, 'main_storage_only')
  for (const [method, path] of [['GET', 'spaces'], ['GET', 'received'], ['GET', 'references'], ['POST', 'picks'], ['POST', 'media-key']] as const)
    assert.equal((await asApp(own.accessLobbyId, `/v1/scopes/${space}/${path}`, { method, ...(method === 'POST' && path === 'picks' ? { payload: {} } : {}) })).json().code, 'main_storage_only', path)
  const byPerson = await t.app.inject({ method: 'PUT', url: `/v1/scopes/${own.id}/spaces/mine`, payload: { name: 'x' }, headers: { 'x-dev-person': 'efua' } })
  assert.equal(byPerson.statusCode, 403)
  assert.equal((await t.as('efua').get(`/v1/scopes/${await t.as('efua').scope()}/spaces`)).statusCode, 404, 'a person has none')

  // Staff suspend the app's main storage: its spaces can be read, not changed.
  await t.db.query(`UPDATE storage_scope SET state = 'suspended' WHERE id = $1`, [own.id])
  assert.equal((await asApp(own.accessLobbyId, `/v1/scopes/${space}/items`)).statusCode, 200)
  const folder = () => asApp(own.accessLobbyId, `/v1/scopes/${space}/folders`, { method: 'POST', payload: { name: 'x', parentId: null } })
  assert.equal((await folder()).json().code, 'workspace_suspended')
  await t.db.query(`UPDATE storage_scope SET state = 'active' WHERE id = $1`, [own.id])
  assert.equal((await folder()).statusCode, 201)

  await t.db.query(
    `WITH s AS (INSERT INTO storage_scope (kind, label, owner_ref) SELECT 'application', 'n', 'n' FROM generate_series(1, 99) RETURNING id)
     INSERT INTO app_space (scope_id, app_scope_id, key) SELECT id, $1, 'n' || row_number() OVER () FROM s`,
    [own.id],
  )
  assert.equal((await put('one-more')).json().code, 'too_many_spaces')
  assert.equal((await put('shop', 'Three')).statusCode, 200, 'those that are there still work')

  const reader = await connect('read', 'efua')
  assert.equal((await asApp(reader.accessLobbyId, `/v1/scopes/${reader.id}/spaces/shop`, { method: 'PUT', payload: { name: 'x' } })).json().code, 'app_read_only')
})

test('closing the owner’s account deletes the spaces too', async () => {
  const own = await connect('write', 'abena')
  const app = kitFor(own.accessLobbyId)
  await app.space('shop', 'Zoo shop').put('a.txt', 'a')
  const p = t.as('abena')
  assert.deepEqual((await p.get('/v1/account')).json().apps.map((a: { name: string; on: boolean; files: number }) => [a.name, a.on, a.files]), [
    ['An app', true, 0],
    ['Zoo shop', true, 1],
  ])
  assert.equal((await change('abena', own.id, { state: 'off' })).statusCode, 200)
  const r = await t.app.inject({ method: 'PUT', url: '/v1/account/closing', payload: {}, headers: { 'x-dev-person': 'abena' } })
  assert.ok(r.statusCode < 300, r.body)
  await t.db.query(`UPDATE account_closing SET closes_at = now() - interval '1 minute' WHERE closed_at IS NULL`)
  await closeDueAccounts(t.db, t.store, t.config)
  assert.equal((await t.db.query('SELECT 1 FROM app_space WHERE app_scope_id = $1', [own.id])).rowCount, 0)
  assert.equal((await t.db.query(`SELECT 1 FROM storage_scope WHERE label IN ('Zoo shop', 'An app') AND state <> 'closed' AND id IN (SELECT scope_id FROM scope_binding b JOIN principal p ON p.id = b.principal_id WHERE p.person_ref LIKE 'closed:%')`)).rowCount, 0)
})
