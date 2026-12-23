// Apps signed in by AccessLobby (docs/31-apps.md), against a small stand-in for it.
import assert from 'node:assert/strict'
import { createPublicKey, generateKeyPairSync, randomUUID, sign, verify } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, beforeEach, test } from 'node:test'
// @ts-expect-error Plain JavaScript, for apps to copy.
import { donloft } from '../../docs/examples/donloft-app.mjs'
import { APP_ROUTES, appSignIn } from '../src/apps.ts'
import { loadConfig } from '../src/config.ts'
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
  t = await setup({ oidc, appDevelopers: '*', partSize: 8, defaultQuotaBytes: 10_000 })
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
/** Connect an app nobody else in these tests uses. */
async function connect(access: 'read' | 'write' = 'write') {
  const accessLobbyId = randomUUID()
  register[accessLobbyId] = access
  const r = await jane().post('/v1/apps', { name: 'An app', accessLobbyId })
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

test('the example client signs in with its key, stores a file, reads that version and removes it', async () => {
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
  const closed = operations(built).filter((o) => / \/v1\//.test(o.key) && !/ \/v1\/links\//.test(o.key) && !open.has(o.key))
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
