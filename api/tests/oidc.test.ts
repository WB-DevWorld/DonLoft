// AccessLobby-style sign-in against a small in-process OpenID Connect provider.
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'
import { safeReturn } from '../src/oidc.ts'
import { setup } from './helpers.ts'

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' }
const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url')

let issuer = ''
let provider: Server
// Pending codes: what the provider remembers between /authorize and /token.
const codes = new Map<string, { challenge: string; nonce: string; sub: string; person: string; name: string }>()
let nextUser = { sub: 'sub-1', person: 'person-1', name: 'Jane Doe' }

before(async () => {
  provider = createServer(async (req, res) => {
    const url = new URL(req.url!, issuer)
    const json = (status: number, body: object) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    if (url.pathname === '/.well-known/openid-configuration')
      return json(200, {
        issuer,
        authorization_endpoint: issuer + '/authorize',
        token_endpoint: issuer + '/token',
        jwks_uri: issuer + '/jwks',
        response_types_supported: ['code'],
        subject_types_supported: ['public'],
        id_token_signing_alg_values_supported: ['RS256'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post'],
      })
    if (url.pathname === '/jwks') return json(200, { keys: [jwk] })
    if (url.pathname === '/authorize') {
      const code = randomUUID()
      codes.set(code, {
        challenge: url.searchParams.get('code_challenge')!,
        nonce: url.searchParams.get('nonce')!,
        ...nextUser,
      })
      const back = new URL(url.searchParams.get('redirect_uri')!)
      back.searchParams.set('code', code)
      back.searchParams.set('state', url.searchParams.get('state')!)
      res.writeHead(302, { location: back.href })
      return res.end()
    }
    if (url.pathname === '/token') {
      let body = ''
      for await (const c of req) body += c
      const form = new URLSearchParams(body)
      const auth = Buffer.from(String(req.headers.authorization ?? '').replace(/^Basic /, ''), 'base64').toString()
      const clientOk = auth === 'donloft:secret' || (form.get('client_id') === 'donloft' && form.get('client_secret') === 'secret')
      const c = codes.get(form.get('code') ?? '')
      codes.delete(form.get('code') ?? '')
      const verifierOk = c && createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url') === c.challenge
      if (!clientOk || !c || !verifierOk) return json(400, { error: 'invalid_grant' })
      const now = Math.floor(Date.now() / 1000)
      const head = b64({ alg: 'RS256', kid: 'k1', typ: 'JWT' })
      const claims = b64({ iss: issuer, aud: 'donloft', sub: c.sub, person_id: c.person, name: c.name, nonce: c.nonce, iat: now, exp: now + 300 })
      const sig = sign('RSA-SHA256', Buffer.from(`${head}.${claims}`), privateKey).toString('base64url')
      return json(200, { access_token: randomUUID(), token_type: 'Bearer', expires_in: 300, id_token: `${head}.${claims}.${sig}` })
    }
    res.writeHead(404).end()
  })
  await new Promise<void>((r) => provider.listen(0, '127.0.0.1', r))
  issuer = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`
})
after(() => provider.close())

async function oidcApp() {
  return setup({
    authMode: 'oidc',
    oidc: {
      issuer,
      clientId: 'donloft',
      clientSecret: 'secret',
      redirectUri: 'https://donloft.test/auth/callback',
      scope: 'openid profile',
      personClaim: 'person_id',
      sessionHours: 1,
      allowHttp: true,
    },
  })
}

/** Run the browser's part: login → provider → callback. Returns the session cookie. */
async function signIn(t: Awaited<ReturnType<typeof oidcApp>>, returnTo = '/server/') {
  const login = await t.app.inject({ method: 'GET', url: `/auth/login?returnTo=${encodeURIComponent(returnTo)}` })
  assert.equal(login.statusCode, 302)
  const authorize = new URL(String(login.headers.location))
  assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256')
  assert.ok(authorize.searchParams.get('state') && authorize.searchParams.get('nonce'))
  const atProvider = await fetch(authorize, { redirect: 'manual' })
  const back = new URL(atProvider.headers.get('location')!)
  const cb = await t.app.inject({ method: 'GET', url: back.pathname + back.search })
  return { cb, cookie: String(cb.headers['set-cookie'] ?? '').split(';')[0]!, back }
}

test('signs in with code flow and PKCE, then uses a server-held session with CSRF on writes', async () => {
  const t = await oidcApp()
  try {
    assert.deepEqual((await t.app.inject({ method: 'GET', url: '/auth/session' })).json(), { mode: 'oidc', signedIn: false })
    assert.equal((await t.app.inject({ method: 'GET', url: '/v1/scopes' })).statusCode, 401)

    nextUser = { sub: 'sub-1', person: 'person-1', name: 'Jane Doe' }
    const { cb, cookie } = await signIn(t, '/server/?x=1')
    assert.equal(cb.statusCode, 302)
    assert.equal(cb.headers.location, '/server/?x=1')
    const setCookie = String(cb.headers['set-cookie'])
    assert.match(setCookie, /^__Host-donloft_session=[\w-]{40,}; Path=\/; HttpOnly; Secure; SameSite=Lax/)

    const session = (await t.app.inject({ method: 'GET', url: '/auth/session', headers: { cookie } })).json()
    assert.equal(session.signedIn, true)
    assert.equal(session.name, 'Jane Doe')
    const scopes = (await t.app.inject({ method: 'GET', url: '/v1/scopes', headers: { cookie } })).json()
    assert.equal(scopes[0].kind, 'personal')

    const make = (headers: Record<string, string>) =>
      t.app.inject({ method: 'POST', url: `/v1/scopes/${scopes[0].id}/folders`, payload: { name: 'Mine', parentId: null }, headers: { cookie, 'idempotency-key': randomUUID(), ...headers } })
    assert.equal((await make({})).statusCode, 403, 'a write without the CSRF token is refused')
    assert.equal((await make({ 'x-csrf-token': 'wrong' })).statusCode, 403)
    assert.equal((await make({ 'x-csrf-token': session.csrfToken })).statusCode, 201)
    // The dev header means nothing in OIDC mode.
    assert.equal((await t.app.inject({ method: 'GET', url: '/v1/scopes', headers: { 'x-dev-person': 'jane' } })).statusCode, 401)

    // The same person signing in again keeps the same scope.
    const again = await signIn(t)
    const scopes2 = (await t.app.inject({ method: 'GET', url: '/v1/scopes', headers: { cookie: again.cookie } })).json()
    assert.equal(scopes2[0].id, scopes[0].id)

    // Logging out ends the session.
    assert.equal((await t.app.inject({ method: 'POST', url: '/auth/logout', headers: { cookie } })).statusCode, 403)
    assert.equal((await t.app.inject({ method: 'POST', url: '/auth/logout', headers: { cookie, 'x-csrf-token': session.csrfToken } })).statusCode, 204)
    assert.equal((await t.app.inject({ method: 'GET', url: '/v1/scopes', headers: { cookie } })).statusCode, 401)
  } finally {
    await t.close()
  }
})

test('a login state works once, and forged or replayed callbacks fail', async () => {
  const t = await oidcApp()
  try {
    nextUser = { sub: 'sub-2', person: 'person-2', name: 'Kofi' }
    const { cb, back } = await signIn(t)
    assert.equal(cb.statusCode, 302)
    const replay = await t.app.inject({ method: 'GET', url: back.pathname + back.search })
    assert.equal(replay.statusCode, 400, 'the state was used up')
    assert.equal((await t.app.inject({ method: 'GET', url: '/auth/callback?code=x&state=made-up' })).statusCode, 400)

    // A valid state with a stolen or wrong code fails at the provider.
    const login = await t.app.inject({ method: 'GET', url: '/auth/login' })
    const state = new URL(String(login.headers.location)).searchParams.get('state')!
    const bad = await t.app.inject({ method: 'GET', url: `/auth/callback?code=not-issued&state=${state}` })
    assert.equal(bad.statusCode, 401)
    assert.equal(bad.headers['set-cookie'], undefined)
  } finally {
    await t.close()
  }
})

test('a subject cannot be moved to a different person', async () => {
  const t = await oidcApp()
  try {
    nextUser = { sub: 'sub-3', person: 'person-3', name: 'Efua' }
    assert.equal((await signIn(t)).cb.statusCode, 302)
    nextUser = { sub: 'sub-3', person: 'someone-else', name: 'Efua' }
    assert.equal((await signIn(t)).cb.statusCode, 409)
  } finally {
    await t.close()
  }
})

test('after sign-in only same-site paths are allowed as the next page', () => {
  assert.equal(safeReturn('/server/'), '/server/')
  assert.equal(safeReturn('/a?b=c'), '/a?b=c')
  for (const bad of ['https://evil.example', '//evil.example', '/\\evil', 'server', undefined, '/a b'])
    assert.equal(safeReturn(bad), '/server/', String(bad))
})
