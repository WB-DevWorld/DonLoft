import { createHash, randomBytes } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import * as client from 'openid-client'
import type { Actor } from './auth.ts'
import type { Config, OidcConfig } from './config.ts'
import type { Db } from './db.ts'
import { ApiError, unauthenticated } from './errors.ts'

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
export async function sessionActor(req: FastifyRequest, db: Db): Promise<Actor> {
  const raw = readCookie(req, SESSION_COOKIE)
  if (!raw) throw unauthenticated()
  const r = await db.query<{ principal_id: string; person_ref: string; csrf_token: string }>(
    `UPDATE browser_session s SET last_seen_at = now()
     FROM principal p
     WHERE s.token_digest = $1 AND s.expires_at > now() AND p.id = s.principal_id AND p.status = 'active'
     RETURNING s.principal_id, p.person_ref, s.csrf_token`,
    [digest(raw)],
  )
  const row = r.rows[0]
  if (!row) throw unauthenticated()
  if (UNSAFE.has(req.method) && req.headers['x-csrf-token'] !== row.csrf_token)
    throw new ApiError(403, 'csrf', 'Reload the page and try again.')
  return { principalId: row.principal_id, personRef: row.person_ref }
}

/** Sign-in routes: /auth/login, /auth/callback, /auth/session, /auth/logout. */
export async function oidcRoutes(app: FastifyInstance, db: Db, config: Config) {
  const o = config.oidc
  let discovered: Promise<client.Configuration> | null = null
  const provider = (cfg: OidcConfig) =>
    (discovered ??= client
      .discovery(new URL(cfg.issuer), cfg.clientId, cfg.clientSecret, undefined, {
        ...(cfg.allowHttp ? { execute: [client.allowInsecureRequests] } : {}),
      })
      .catch((e) => {
        discovered = null
        throw e
      }))

  app.get('/auth/session', async (req) => {
    if (config.authMode === 'dev') return { mode: 'dev', signedIn: false }
    try {
      const raw = readCookie(req, SESSION_COOKIE)
      if (!raw) return { mode: 'oidc', signedIn: false }
      const r = await db.query<{ name: string | null; csrf_token: string }>(
        `SELECT p.display_name AS name, s.csrf_token FROM browser_session s JOIN principal p ON p.id = s.principal_id
         WHERE s.token_digest = $1 AND s.expires_at > now() AND p.status = 'active'`,
        [digest(raw)],
      )
      const row = r.rows[0]
      return row ? { mode: 'oidc', signedIn: true, name: row.name ?? '', csrfToken: row.csrf_token } : { mode: 'oidc', signedIn: false }
    } catch {
      return { mode: 'oidc', signedIn: false }
    }
  })

  app.get<{ Querystring: { returnTo?: string } }>('/auth/login', async (req, reply) => {
    if (config.authMode !== 'oidc' || !o) throw new ApiError(404, 'not_found', 'Sign-in is not set up on this server.')
    const cfg = await provider(o)
    const verifier = client.randomPKCECodeVerifier()
    const state = client.randomState()
    const nonce = client.randomNonce()
    await db.query(`DELETE FROM auth_attempt WHERE expires_at < now()`)
    await db.query(
      `INSERT INTO auth_attempt (state_digest, code_verifier, nonce, return_to, expires_at)
       VALUES ($1, $2, $3, $4, now() + interval '10 minutes')`,
      [digest(state), verifier, nonce, safeReturn(req.query.returnTo)],
    )
    const url = client.buildAuthorizationUrl(cfg, {
      redirect_uri: o.redirectUri,
      scope: o.scope,
      code_challenge: await client.calculatePKCECodeChallenge(verifier),
      code_challenge_method: 'S256',
      state,
      nonce,
    })
    return reply.redirect(url.href, 302)
  })

  app.get<{ Querystring: { state?: string } }>('/auth/callback', async (req, reply) => {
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
    const cfg = await provider(o)
    const current = new URL(o.redirectUri)
    current.search = new URL(req.url, 'http://local').search
    let claims: client.IDToken | undefined
    try {
      const tokens = await client.authorizationCodeGrant(cfg, current, {
        pkceCodeVerifier: a.code_verifier,
        expectedState: state,
        expectedNonce: a.nonce,
        idTokenExpected: true,
      })
      claims = tokens.claims()
    } catch (e) {
      req.log.warn({ err: (e as Error).message }, 'sign-in failed')
      throw new ApiError(401, 'sign_in_failed', 'Sign-in did not complete. Try again.')
    }
    if (!claims) throw new ApiError(401, 'sign_in_failed', 'Sign-in did not complete. Try again.')
    const person = claims[o.personClaim]
    if (typeof person !== 'string' || !person) throw new ApiError(401, 'sign_in_failed', 'Your account has no person ID.')
    const name = [claims.name, claims.preferred_username, claims.email].find((v) => typeof v === 'string') as string | undefined
    const principalId = await linkIdentity(db, config, claims.iss, claims.sub, person, name ?? '')

    const raw = token()
    const csrf = token()
    await db.query(
      `INSERT INTO browser_session (token_digest, principal_id, issuer, subject, csrf_token, expires_at)
       VALUES ($1, $2, $3, $4, $5, now() + make_interval(hours => $6))`,
      [digest(raw), principalId, claims.iss, claims.sub, csrf, o.sessionHours],
    )
    setSessionCookie(reply, raw, o.sessionHours * 3600)
    return reply.redirect(a.return_to, 302)
  })

  app.post('/auth/logout', async (req, reply) => {
    const raw = readCookie(req, SESSION_COOKIE)
    if (raw) {
      const s = await db.query<{ csrf_token: string }>('SELECT csrf_token FROM browser_session WHERE token_digest = $1', [digest(raw)])
      if (s.rows[0] && req.headers['x-csrf-token'] !== s.rows[0].csrf_token)
        throw new ApiError(403, 'csrf', 'Reload the page and try again.')
      await db.query('DELETE FROM browser_session WHERE token_digest = $1', [digest(raw)])
    }
    setSessionCookie(reply, '', 0)
    return reply.code(204).send()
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
