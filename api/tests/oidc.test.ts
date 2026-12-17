// AccessLobby-style sign-in against a small in-process OpenID Connect provider.
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'
import type { OidcConfig } from '../src/config.ts'
import { safeReturn } from '../src/oidc.ts'
import { setup } from './helpers.ts'

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' }
const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url')

let issuer = ''
let provider: Server
// Pending codes: what the provider remembers between /authorize and /token.
const codes = new Map<string, { challenge: string; nonce: string; sub: string; person: string; name: string; sid: string }>()
let nextUser = { sub: 'sub-1', person: 'person-1', name: 'Jane Doe' }
let nextSid = 'sid-1'
/** What the fake AccessLobby API answers: person IDs by subject, and app entry. */
let entry: { status: number; body: object } = { status: 200, body: {} }
let me: { status: number; body: object } | null = null
let accessAzp = 'donloft'
let lastAuthorize: URL | null = null
let lastTokenForm: URLSearchParams | null = null
const now = () => Math.floor(Date.now() / 1000)
function jwt(claims: object, header: object = {}, key = privateKey) {
  const head = b64({ alg: 'RS256', kid: 'k1', typ: 'JWT', ...header })
  const body = b64(claims)
  return `${head}.${body}.${sign('RSA-SHA256', Buffer.from(`${head}.${body}`), key).toString('base64url')}`
}
const subjects = new Map<string, string>()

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
        end_session_endpoint: issuer + '/logout',
        jwks_uri: issuer + '/jwks',
        response_types_supported: ['code'],
        subject_types_supported: ['public'],
        id_token_signing_alg_values_supported: ['RS256'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post', 'none'],
      })
    if (url.pathname === '/jwks') return json(200, { keys: [jwk] })
    if (url.pathname === '/authorize') {
      lastAuthorize = url
      const code = randomUUID()
      codes.set(code, {
        challenge: url.searchParams.get('code_challenge')!,
        nonce: url.searchParams.get('nonce')!,
        ...nextUser,
        sid: nextSid,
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
      lastTokenForm = form
      const auth = Buffer.from(String(req.headers.authorization ?? '').replace(/^Basic /, ''), 'base64').toString()
      const clientOk =
        auth === 'donloft:secret' ||
        (form.get('client_id') === 'donloft' && form.get('client_secret') === 'secret') ||
        (form.get('client_id') === 'donloft-public' && !form.get('client_secret') && !auth)
      const clientId = form.get('client_id') ?? 'donloft'
      const c = codes.get(form.get('code') ?? '')
      codes.delete(form.get('code') ?? '')
      const verifierOk = c && createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url') === c.challenge
      if (!clientOk || !c || !verifierOk) return json(400, { error: 'invalid_grant' })
      subjects.set(c.sub, c.person)
      const t = now()
      const id_token = jwt({ iss: issuer, aud: clientId, sub: c.sub, sid: c.sid, person_id: c.person, name: c.name, nonce: c.nonce, iat: t, exp: t + 300 })
      const access_token = jwt({ iss: issuer, aud: ['accesslobby-api', 'account'], azp: accessAzp === 'donloft' ? clientId : accessAzp, sub: c.sub, sid: c.sid, iat: t, exp: t + 900 })
      return json(200, { access_token, token_type: 'Bearer', expires_in: 900, id_token })
    }
    // The AccessLobby identity API, answering for the subject in the bearer token.
    if (url.pathname === '/v1/me' || url.pathname === '/v1/application-entry') {
      const bearer = String(req.headers.authorization ?? '').replace(/^Bearer /, '')
      const sub = JSON.parse(Buffer.from(bearer.split('.')[1] ?? '', 'base64url').toString() || '{}').sub as string
      if (!subjects.has(sub)) return json(401, { error: 'unauthorized' })
      if (url.pathname === '/v1/me')
        return me ? json(me.status, me.body) : json(200, { contract: 'accesslobby.identity.v0.1', person: { id: subjects.get(sub), status: 'active' }, requestId: 'r' })
      return entry.status === 200
        ? json(200, { contract: 'accesslobby.app-entry.v0.1', applicationId: 'a', clientId: JSON.parse(Buffer.from(bearer.split('.')[1]!, 'base64url').toString()).azp, admitted: true, requestId: 'r' })
        : json(entry.status, entry.body)
    }
    res.writeHead(404).end()
  })
  await new Promise<void>((r) => provider.listen(0, '127.0.0.1', r))
  issuer = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`
})
after(() => provider.close())

async function oidcApp(over: Partial<OidcConfig> = {}) {
  return setup({
    authMode: 'oidc',
    oidc: {
      issuer,
      clientId: 'donloft',
      clientSecret: 'secret',
      redirectUri: 'https://donloft.test/auth/callback',
      postLogoutRedirectUri: 'https://donloft.test/server/',
      scope: 'openid profile',
      accessLobbyApi: '',
      apiAudience: 'accesslobby-api',
      personClaim: 'person_id',
      sessionHours: 1,
      allowHttp: true,
      ...over,
    },
  })
}
/** DonLoft as an AccessLobby peer: person from /v1/me, entry from /v1/application-entry. */
const lobbyApp = (over: Partial<OidcConfig> = {}) => oidcApp({ accessLobbyApi: issuer, personClaim: 'unused', ...over })

/** Run the browser's part: login → provider → callback. Returns the session cookie. */
async function signIn(t: Awaited<ReturnType<typeof oidcApp>>, returnTo = '/server/', extra = '') {
  const login = await t.app.inject({ method: 'GET', url: `/auth/login?returnTo=${encodeURIComponent(returnTo)}${extra}` })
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
    const out = await t.app.inject({ method: 'POST', url: '/auth/logout', headers: { cookie, 'x-csrf-token': session.csrfToken } })
    assert.equal(out.statusCode, 200)
    assert.deepEqual(out.json(), { signedOut: true, redirect: null }, 'this app only: the issuer session is left alone')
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

// ---- DonLoft as an AccessLobby peer ----

const reset = () => {
  entry = { status: 200, body: {} }
  me = null
  accessAzp = 'donloft'
  nextSid = randomUUID()
}

test('AccessLobby sign-in uses the durable person from /v1/me and checks app entry', async () => {
  reset()
  const t = await lobbyApp()
  try {
    nextUser = { sub: 'al-sub-1', person: 'al-person-1', name: 'Ama' }
    const { cb, cookie } = await signIn(t)
    assert.equal(cb.statusCode, 302)
    assert.equal(cb.headers.location, '/server/')
    const scopes = (await t.app.inject({ method: 'GET', url: '/v1/scopes', headers: { cookie } })).json()
    assert.equal(scopes[0].kind, 'personal')
    const p = await t.db.query<{ person_ref: string }>(`SELECT person_ref FROM principal WHERE display_name = 'Ama'`)
    assert.equal(p.rows[0]!.person_ref, `${issuer}#al-person-1`, 'the person comes from AccessLobby, not the ID token')
    const s = await t.db.query<{ sid: string; id_token: string }>('SELECT sid, id_token FROM browser_session')
    assert.equal(s.rows[0]!.sid, nextSid)
    assert.ok(s.rows[0]!.id_token)
  } finally {
    await t.close()
  }
})

test('AccessLobby refusals create no account or session and explain why', async () => {
  const cases: Array<[() => void, string]> = [
    [() => (entry = { status: 403, body: { error: 'application_entry_denied' } }), 'denied'],
    [() => (entry = { status: 403, body: { error: 'application_unavailable' } }), 'denied'],
    [() => (entry = { status: 403, body: { error: 'application_signup_closed' } }), 'closed'],
    [() => (entry = { status: 503, body: { error: 'unavailable' } }), 'unavailable'],
    [() => (entry = { status: 429, body: { error: 'request_budget_exceeded' } }), 'wait'],
    [() => (me = { status: 403, body: { error: 'identity_suspended' } }), 'suspended'],
    [() => (me = { status: 200, body: { contract: 'something.else' } }), 'unavailable'],
  ]
  for (const [arrange, reason] of cases) {
    reset()
    arrange()
    const t = await lobbyApp()
    try {
      nextUser = { sub: `refused-${reason}-${randomUUID()}`, person: randomUUID(), name: 'Nobody' }
      const { cb } = await signIn(t)
      assert.equal(cb.statusCode, 302, reason)
      assert.equal(cb.headers.location, `/server/?signin=${reason}`)
      assert.equal(cb.headers['set-cookie'], undefined)
      assert.equal((await t.db.query('SELECT 1 FROM principal')).rows.length, 0, `${reason}: no account`)
      assert.equal((await t.db.query('SELECT 1 FROM browser_session')).rows.length, 0)
    } finally {
      await t.close()
    }
  }
})

test('an access token issued to another app is refused', async () => {
  reset()
  accessAzp = 'some-other-app'
  const t = await lobbyApp()
  try {
    nextUser = { sub: 'al-sub-azp', person: 'al-person-azp', name: 'X' }
    assert.equal((await signIn(t)).cb.statusCode, 401)
  } finally {
    await t.close()
  }
})

test('Join opens the sign-up form, and a public client signs in with PKCE alone', async () => {
  reset()
  const t = await lobbyApp({ clientId: 'donloft-public', clientSecret: '' })
  try {
    nextUser = { sub: 'al-sub-join', person: 'al-person-join', name: 'New' }
    const { cb } = await signIn(t, '/server/', '&intent=join')
    assert.equal(lastAuthorize!.searchParams.get('prompt'), 'create')
    assert.equal(cb.statusCode, 302)
    assert.equal(cb.headers.location, '/server/')
    assert.equal(lastTokenForm!.get('client_secret'), null)
    await signIn(t)
    assert.equal(lastAuthorize!.searchParams.get('prompt'), null, 'plain sign-in does not force sign-up')
  } finally {
    await t.close()
  }
})

test('sign out of all apps returns the issuer logout address with the ID token hint', async () => {
  reset()
  const t = await lobbyApp()
  try {
    nextUser = { sub: 'al-sub-out', person: 'al-person-out', name: 'Out' }
    const { cookie } = await signIn(t)
    const csrf = (await t.app.inject({ method: 'GET', url: '/auth/session', headers: { cookie } })).json().csrfToken
    const out = await t.app.inject({ method: 'POST', url: '/auth/logout', headers: { cookie, 'x-csrf-token': csrf }, payload: { everywhere: true } })
    assert.equal(out.statusCode, 200)
    const to = new URL(out.json().redirect)
    assert.equal(to.origin + to.pathname, issuer + '/logout')
    assert.equal(to.searchParams.get('post_logout_redirect_uri'), 'https://donloft.test/server/')
    assert.ok(to.searchParams.get('id_token_hint'))
    assert.equal((await t.app.inject({ method: 'GET', url: '/v1/scopes', headers: { cookie } })).statusCode, 401)
  } finally {
    await t.close()
  }
})

test('back-channel logout ends only the matching session, once, for valid tokens', async () => {
  reset()
  const t = await lobbyApp()
  try {
    nextUser = { sub: 'al-sub-bc', person: 'al-person-bc', name: 'Bc' }
    const mySid = nextSid
    const mine = await signIn(t)
    nextSid = 'other-sid'
    const other = await signIn(t)
    const alive = async (cookie: string) => (await t.app.inject({ method: 'GET', url: '/v1/scopes', headers: { cookie } })).statusCode
    const post = (logout_token: string) =>
      t.app.inject({
        method: 'POST',
        url: '/auth/backchannel-logout',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        payload: new URLSearchParams({ logout_token }).toString(),
      })
    const event = { 'http://schemas.openid.net/event/backchannel-logout': {} }
    const good = (over: object = {}) => ({ iss: issuer, aud: 'donloft', sub: 'al-sub-bc', sid: mySid, iat: now(), jti: randomUUID(), events: event, ...over })

    const { privateKey: stranger } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    for (const [why, token] of [
      ['wrong signature', jwt(good(), {}, stranger)],
      ['another audience', jwt(good({ aud: 'another-app' }))],
      ['another issuer', jwt(good({ iss: 'https://evil.example' }))],
      ['too old', jwt(good({ iat: now() - 3600 }))],
      ['no logout event', jwt(good({ events: {} }))],
      ['has a nonce', jwt(good({ nonce: 'n' }))],
      ['no jti', jwt({ ...good(), jti: undefined })],
      ['not a JWT', 'garbage'],
    ] as const) {
      assert.equal((await post(token)).statusCode, 400, why)
      assert.equal(await alive(mine.cookie), 200, `${why}: session kept`)
    }
    assert.equal((await t.app.inject({ method: 'POST', url: '/auth/backchannel-logout', payload: {} })).statusCode, 400)

    const token = jwt(good())
    const ok = await post(token)
    assert.equal(ok.statusCode, 200)
    assert.equal(ok.headers['cache-control'], 'no-store')
    assert.equal(await alive(mine.cookie), 401, 'the matching session ended')
    assert.equal(await alive(other.cookie), 200, 'another session of the same person is untouched')
    assert.equal((await post(token)).statusCode, 200, 'a replay is accepted but changes nothing')

    // Without a sid, the token ends the subject's sessions.
    assert.equal((await post(jwt(good({ sid: undefined })))).statusCode, 200)
    assert.equal(await alive(other.cookie), 401)
  } finally {
    await t.close()
  }
})
