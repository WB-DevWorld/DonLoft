import { createHash, randomBytes } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { createRemoteJWKSet, jwtVerify } from 'jose'
import * as client from 'openid-client'
import { checkEntry, chosenOrganization, resolvePerson, SignInRefused, type Refusal } from './accesslobby.ts'
import type { Actor } from './auth.ts'
import type { Config, OidcConfig } from './config.ts'
import type { Db } from './db.ts'
import { normalizeEmail } from './email.ts'
import { ApiError, unauthenticated } from './errors.ts'
import { discoverer } from './provider.ts'
import { RECEIPT_COLUMNS, sealReceipt, type ReceiptCheck, type ReceiptState } from './receipts.ts'
import { recordMembership, sealTokens, tokensOf } from './teams.ts'

/** __Host- cookies must be Secure, host-only and on path /, which suits one staging host. */
export const SESSION_COOKIE = '__Host-donloft_session'
const digest = (v: string) => createHash('sha256').update(v).digest()
const token = () => randomBytes(32).toString('base64url')

export function readCookie(req: FastifyRequest, name: string): string | undefined {
  const header = req.headers.cookie
  if (!header) return undefined
  for (const part of header.split(';')) {
    const i = part.indexOf('=')
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim()
  }
  return undefined
}

/** Only same-site paths may be used after sign-in, never another origin. */
export function safeReturn(v: unknown): string {
  return typeof v === 'string' && /^\/(?!\/)[\x21-\x7e]{0,500}$/.test(v) && !v.includes('\\') ? v : '/server/'
}

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/**
 * Resolve the browser session. Writes also need X-CSRF-Token to match the session's token,
 * which a page on another site cannot read.
 */
export async function sessionActor(req: FastifyRequest, db: Db, check: ReceiptCheck): Promise<Actor> {
  const raw = readCookie(req, SESSION_COOKIE)
  if (!raw) throw unauthenticated()
  const r = await db.query<{ principal_id: string; person_ref: string; csrf_token: string; verified_email: string | null } & ReceiptState>(
    `UPDATE browser_session s SET last_seen_at = now()
     FROM principal p
     WHERE s.token_digest = $1 AND s.expires_at > now() AND p.id = s.principal_id AND p.status = 'active'
     RETURNING s.principal_id, p.person_ref, s.csrf_token, s.verified_email, ${RECEIPT_COLUMNS}`,
    [digest(raw)],
  )
  const row = r.rows[0]
  if (!row) throw unauthenticated()
  await check(raw, row)
  if (UNSAFE.has(req.method) && req.headers['x-csrf-token'] !== row.csrf_token)
    throw new ApiError(403, 'csrf', 'Reload the page and try again.')
  return { principalId: row.principal_id, personRef: row.person_ref, ...(row.verified_email ? { verifiedEmail: row.verified_email } : {}) }
}

/** The sign-in page a person came from, with the reason it did not work. */
const explain = (returnTo: string | null, reason: Refusal) =>
  returnTo?.startsWith('/server') ? `/server/?signin=${reason}` : `/?signin=${reason}#signin`

const FAILURES: Record<string, Refusal> = {
  invalid_state: 'expired',
  sign_in_failed: 'retry',
  rate_limited: 'wait',
  identity_conflict: 'refused',
}

/** Sign-in routes: /auth/login, /auth/callback, /auth/session, /auth/logout. */
export async function oidcRoutes(app: FastifyInstance, db: Db, config: Config, check: ReceiptCheck) {
  const o = config.oidc
  const provider = discoverer()
  let keys: ReturnType<typeof createRemoteJWKSet> | null = null
  const jwks = async (cfg: OidcConfig) => {
    if (keys) return keys
    const uri = (await provider(cfg)).serverMetadata().jwks_uri
    if (!uri) throw new Error('The issuer publishes no signing keys')
    return (keys = createRemoteJWKSet(new URL(uri)))
  }

  // People, not programs, open these two addresses: a failure leads back to a page that explains it.
  const returns = new WeakMap<FastifyRequest, string>()
  const toPage = {
    errorHandler(err: unknown, req: FastifyRequest, reply: FastifyReply) {
      if (config.authMode !== 'oidc' || !o) throw err
      const known = err instanceof SignInRefused ? err.reason : err instanceof ApiError ? FAILURES[err.code] : undefined
      const reason = known ?? 'unavailable'
      req.errorCode = `sign_in_${reason}`
      if (err instanceof SignInRefused) req.log.warn({ reason, detail: err.detail }, 'sign-in refused')
      else if (!known) req.log.error({ err }, 'sign-in failed')
      if (err instanceof ApiError) reply.headers(err.headers)
      return reply.redirect(explain(returns.get(req) ?? null, reason), 302)
    },
  }

  app.get('/auth/session', async (req) => {
    if (config.authMode === 'dev') return { mode: 'dev', signedIn: false }
    try {
      const raw = readCookie(req, SESSION_COOKIE)
      if (!raw) return { mode: 'oidc', signedIn: false }
      const r = await db.query<{ name: string | null; csrf_token: string } & ReceiptState>(
        `SELECT p.display_name AS name, s.csrf_token, ${RECEIPT_COLUMNS} FROM browser_session s JOIN principal p ON p.id = s.principal_id
         WHERE s.token_digest = $1 AND s.expires_at > now() AND p.status = 'active'`,
        [digest(raw)],
      )
      const row = r.rows[0]
      if (row)
        await check(raw, row).catch((e) => {
          // Not confirmed is not ended: the page stays signed in and its requests say what is wrong.
          if (!(e instanceof ApiError) || e.status !== 503) throw e
        })
      return row ? { mode: 'oidc', signedIn: true, name: row.name ?? '', csrfToken: row.csrf_token } : { mode: 'oidc', signedIn: false }
    } catch {
      return { mode: 'oidc', signedIn: false }
    }
  })

  app.get<{ Querystring: { returnTo?: string; intent?: string } }>('/auth/login', toPage, async (req, reply) => {
    if (config.authMode !== 'oidc' || !o) throw new ApiError(404, 'not_found', 'Sign-in is not set up on this server.')
    returns.set(req, safeReturn(req.query.returnTo))
    const cfg = await provider(o)
    // AccessLobby keeps one account per browser, and signing in as someone else fails until that one is
    // signed out. Without an ID token it asks the person before it does so, then sends them back here.
    if (req.query.intent === 'switch' && cfg.serverMetadata().end_session_endpoint)
      return reply.redirect(client.buildEndSessionUrl(cfg, { post_logout_redirect_uri: o.postLogoutRedirectUri }).href, 302)
    const verifier = client.randomPKCECodeVerifier()
    const state = client.randomState()
    const nonce = client.randomNonce()
    await db.query(`DELETE FROM auth_attempt WHERE expires_at < now()`)
    // A new person leaves to open AccessLobby's confirmation email, whose link works for 30 minutes.
    await db.query(
      `INSERT INTO auth_attempt (state_digest, code_verifier, nonce, return_to, expires_at)
       VALUES ($1, $2, $3, $4, now() + interval '45 minutes')`,
      [digest(state), verifier, nonce, safeReturn(req.query.returnTo)],
    )
    const url = client.buildAuthorizationUrl(cfg, {
      redirect_uri: o.redirectUri,
      scope: o.scope,
      code_challenge: await client.calculatePKCECodeChallenge(verifier),
      code_challenge_method: 'S256',
      state,
      nonce,
      // "Join" opens AccessLobby's sign-up form instead of sign-in.
      ...(req.query.intent === 'join' ? { prompt: 'create' } : {}),
    })
    return reply.redirect(url.href, 302)
  })

  app.get<{ Querystring: { state?: string; error?: string } }>('/auth/callback', toPage, async (req, reply) => {
    if (config.authMode !== 'oidc' || !o) throw new ApiError(404, 'not_found', 'Sign-in is not set up on this server.')
    const state = req.query.state
    if (typeof state !== 'string' || !state) throw new ApiError(400, 'invalid_state', 'Start sign-in again.')
    // Each login attempt can be used once.
    const attempt = await db.query<{ code_verifier: string; nonce: string; return_to: string }>(
      `DELETE FROM auth_attempt WHERE state_digest = $1 AND expires_at > now() RETURNING code_verifier, nonce, return_to`,
      [digest(state)],
    )
    const a = attempt.rows[0]
    if (!a) throw new ApiError(400, 'invalid_state', 'This sign-in link expired. Start again.')
    returns.set(req, a.return_to)
    if (req.query.error === 'access_denied') throw new SignInRefused('cancelled', 'the person stopped at AccessLobby')
    if (req.query.error === 'temporarily_unavailable' || req.query.error === 'server_error')
      throw new SignInRefused('unavailable', `the issuer answered ${req.query.error}`)
    const cfg = await provider(o)
    const current = new URL(o.redirectUri)
    current.search = new URL(req.url, 'http://local').search
    let tokens: Awaited<ReturnType<typeof client.authorizationCodeGrant>>
    try {
      tokens = await client.authorizationCodeGrant(cfg, current, {
        pkceCodeVerifier: a.code_verifier,
        expectedState: state,
        expectedNonce: a.nonce,
        idTokenExpected: true,
      })
    } catch (e) {
      req.log.warn({ err: (e as Error).message }, 'sign-in failed')
      throw new ApiError(401, 'sign_in_failed', 'Sign-in did not complete. Try again.')
    }
    const claims = tokens.claims()
    if (!claims) throw new ApiError(401, 'sign_in_failed', 'Sign-in did not complete. Try again.')
    // Other people see this name, and AccessLobby's username is the email address: without a name there is none.
    const name = typeof claims.name === 'string' ? claims.name.trim() : ''

    let person: string
    let receipt: { value: string; expiresAt: number } | null = null
    let sid = typeof claims.sid === 'string' ? claims.sid : null
    if (o.accessLobbyApi) {
      // The access token must be AccessLobby's, for its API, issued to DonLoft, for this person.
      try {
        const { payload } = await jwtVerify(tokens.access_token, await jwks(o), {
          issuer: o.issuer,
          audience: o.apiAudience,
          algorithms: ['RS256'],
        })
        if (payload.azp !== o.clientId || payload.sub !== claims.sub) throw new Error('token for another client or person')
        if (!sid && typeof payload.sid === 'string') sid = payload.sid
      } catch (e) {
        req.log.warn({ err: (e as Error).message }, 'access token refused')
        throw new ApiError(401, 'sign_in_failed', 'Sign-in did not complete. Try again.')
      }
      // A refusal creates no DonLoft account or session. A refused receipt only says "no access";
      // the entry check, asked next, knows whether that is a closed sign-up or a missing grant.
      const api = o.accessLobbyApi
      const found = await resolvePerson(api, tokens.access_token).catch(async (e) => {
        if (e instanceof SignInRefused && e.reason === 'denied') await checkEntry(api, tokens.access_token, o.clientId)
        throw e
      })
      await checkEntry(api, tokens.access_token, o.clientId)
      person = found.id
      receipt = found.receipt
    } else {
      const p = claims[o.personClaim]
      if (typeof p !== 'string' || !p) throw new ApiError(401, 'sign_in_failed', 'Your account has no person ID.')
      person = p
    }
    const principalId = await linkIdentity(db, config, claims.iss, claims.sub, person, name)

    // Only an address AccessLobby says it verified. It is read again at every sign-in.
    const email = claims.email_verified === true ? normalizeEmail(claims.email) : null
    const raw = token()
    const csrf = token()
    // Never longer than AccessLobby's own sign-in.
    const seconds = Math.min(o.sessionHours * 3600, receipt ? Math.max(1, receipt.expiresAt - Math.floor(Date.now() / 1000)) : Infinity)
    await db.query(
      `INSERT INTO browser_session (token_digest, principal_id, issuer, subject, csrf_token, expires_at, sid, id_token, receipt, receipt_checked_at, tokens, verified_email)
       VALUES ($1, $2, $3, $4, $5, now() + make_interval(secs => $6), $7, $8, $9::bytea, CASE WHEN $9::bytea IS NOT NULL THEN now() END, $10, $11)`,
      [
        digest(raw),
        principalId,
        claims.iss,
        claims.sub,
        csrf,
        seconds,
        sid,
        tokens.id_token ?? null,
        receipt && sealReceipt(raw, receipt.value),
        o.accessLobbyApi ? sealTokens(raw, tokensOf(tokens)) : null,
        email,
      ],
    )
    if (o.accessLobbyApi) {
      // Their team, while the token is new. A sign-in never fails over it: it is asked again later.
      const started = performance.now()
      try {
        const answer = await chosenOrganization(o.accessLobbyApi, tokens.access_token, o.clientId)
        if (typeof answer !== 'string' && answer.personId === person)
          await recordMembership(db, principalId, o.issuer, answer, performance.now() - started)
      } catch (e) {
        req.log.warn({ err: (e as Error).message }, 'team membership not read')
      }
    }
    setSessionCookie(reply, raw, seconds)
    return reply.redirect(a.return_to, 302)
  })

  /**
   * Sign out. {"everywhere": false} ends only DonLoft's session; {"everywhere": true} also returns
   * the issuer's logout address, which ends the browser's AccessLobby session and, through
   * back-channel logout, every connected app's session for it.
   */
  app.post<{ Body: { everywhere?: unknown } | undefined }>('/auth/logout', async (req, reply) => {
    const raw = readCookie(req, SESSION_COOKIE)
    let idToken: string | null = null
    if (raw) {
      const s = await db.query<{ csrf_token: string; id_token: string | null }>(
        'SELECT csrf_token, id_token FROM browser_session WHERE token_digest = $1',
        [digest(raw)],
      )
      if (s.rows[0] && req.headers['x-csrf-token'] !== s.rows[0].csrf_token)
        throw new ApiError(403, 'csrf', 'Reload the page and try again.')
      idToken = s.rows[0]?.id_token ?? null
      await db.query('DELETE FROM browser_session WHERE token_digest = $1', [digest(raw)])
    }
    setSessionCookie(reply, '', 0)
    let redirect: string | null = null
    if (req.body?.everywhere === true && o && config.authMode === 'oidc') {
      const cfg = await provider(o)
      if (cfg.serverMetadata().end_session_endpoint)
        redirect = client.buildEndSessionUrl(cfg, {
          post_logout_redirect_uri: o.postLogoutRedirectUri,
          ...(idToken ? { id_token_hint: idToken } : {}),
        }).href
    }
    return reply.header('cache-control', 'no-store').send({ signedOut: true, redirect })
  })

  /**
   * OpenID Connect back-channel logout: the issuer posts a signed logout token when a person
   * signs out of all apps or their session ends there. Only a valid, fresh, unseen token for
   * DonLoft ends sessions, and only those of its session (sid) or, without one, its subject.
   */
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string', bodyLimit: 16_384 }, (_req, body, done) =>
    done(null, Object.fromEntries(new URLSearchParams(body as string))),
  )
  app.post<{ Body: { logout_token?: unknown } | undefined }>('/auth/backchannel-logout', async (req, reply) => {
    reply.header('cache-control', 'no-store')
    if (config.authMode !== 'oidc' || !o) throw new ApiError(404, 'not_found', 'Sign-in is not set up on this server.')
    const logoutToken = req.body?.logout_token
    if (typeof logoutToken !== 'string' || !logoutToken) return reply.code(400).send({ error: 'invalid_request' })
    let claims: Record<string, unknown>
    try {
      const { payload, protectedHeader } = await jwtVerify(logoutToken, await jwks(o), {
        issuer: o.issuer,
        audience: o.clientId,
        algorithms: ['RS256'],
        maxTokenAge: '5 minutes',
        requiredClaims: ['iat', 'jti'],
      })
      if (protectedHeader.typ && protectedHeader.typ !== 'logout+jwt' && protectedHeader.typ !== 'JWT')
        throw new Error('not a logout token')
      const events = payload.events as Record<string, unknown> | undefined
      if (!events || typeof events !== 'object' || !('http://schemas.openid.net/event/backchannel-logout' in events))
        throw new Error('no logout event')
      if ('nonce' in payload) throw new Error('a logout token has no nonce')
      if (typeof payload.sid !== 'string' && typeof payload.sub !== 'string') throw new Error('no sid or sub')
      claims = payload
    } catch (e) {
      req.log.warn({ err: (e as Error).message }, 'logout token refused')
      return reply.code(400).send({ error: 'invalid_request' })
    }
    const seen = await db.query(
      `INSERT INTO logout_token_seen (jti_digest, expires_at) VALUES ($1, now() + interval '1 day') ON CONFLICT DO NOTHING`,
      [digest(String(claims.jti))],
    )
    if (seen.rowCount === 0) return reply.code(200).send()
    const ended =
      typeof claims.sid === 'string'
        ? await db.query('DELETE FROM browser_session WHERE issuer = $1 AND sid = $2', [o.issuer, claims.sid])
        : await db.query('DELETE FROM browser_session WHERE issuer = $1 AND subject = $2', [o.issuer, claims.sub])
    req.log.info({ ended: ended.rowCount }, 'back-channel logout')
    return reply.code(200).send()
  })
}

function setSessionCookie(reply: FastifyReply, value: string, maxAge: number) {
  reply.header('Set-Cookie', `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`)
}

/**
 * Map (issuer, subject) to one local principal for the durable person, creating the person,
 * their personal scope and quota on first sign-in. A subject never moves to another person.
 */
async function linkIdentity(db: Db, config: Config, issuer: string, subject: string, person: string, name: string) {
  const personRef = `${issuer}#${person}`
  return db.tx(async (q) => {
    const linked = await q.query<{ principal_id: string; person_ref: string }>(
      `SELECT l.principal_id, p.person_ref FROM identity_link l JOIN principal p ON p.id = l.principal_id
       WHERE l.issuer = $1 AND l.subject = $2`,
      [issuer, subject],
    )
    if (linked.rows[0]) {
      if (linked.rows[0].person_ref !== personRef) throw new ApiError(409, 'identity_conflict', 'This account is linked to another person.')
      await q.query(`UPDATE principal SET display_name = coalesce(nullif($2, ''), display_name) WHERE id = $1`, [linked.rows[0].principal_id, name])
      return linked.rows[0].principal_id
    }
    const p = await q.query<{ id: string }>(
      `INSERT INTO principal (kind, person_ref, display_name) VALUES ('person', $1, nullif($2, ''))
       ON CONFLICT (person_ref) DO UPDATE SET display_name = coalesce(EXCLUDED.display_name, principal.display_name)
       RETURNING id`,
      [personRef, name],
    )
    const principalId = p.rows[0]!.id
    await q.query(`INSERT INTO identity_link (principal_id, issuer, subject) VALUES ($1, $2, $3)`, [principalId, issuer, subject])
    const s = await q.query<{ id: string }>(
      `INSERT INTO storage_scope (kind, label, owner_ref) VALUES ('personal', 'Personal', $1)
       ON CONFLICT (owner_ref) WHERE kind = 'personal' AND state = 'active' DO NOTHING RETURNING id`,
      [personRef],
    )
    if (s.rows[0]) {
      await q.query(`INSERT INTO scope_binding (scope_id, principal_id, role) VALUES ($1, $2, 'owner')`, [s.rows[0].id, principalId])
      await q.query(`INSERT INTO quota (scope_id, limit_bytes) VALUES ($1, $2)`, [s.rows[0].id, config.defaultQuotaBytes])
    }
    return principalId
  })
}
