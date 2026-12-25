import { createHash } from 'node:crypto'
import type { FastifyRequest } from 'fastify'
import { createRemoteJWKSet, decodeJwt, jwtVerify } from 'jose'
import type { Actor } from './auth.ts'
import type { OidcConfig } from './config.ts'
import type { Db } from './db.ts'
import { ApiError } from './errors.ts'

/*
 * Apps sign in with AccessLobby too (its decision MID-002, our docs/31-apps.md). An app shows the
 * short-lived token AccessLobby gave it; DonLoft checks the signature, then asks AccessLobby what
 * this app may do here now. DonLoft keeps no app passwords or keys.
 */
const AUDIENCE = 'accesslobby-machine'
const CONTRACT = 'accesslobby.machine-entry.v0.1'
const MAX_TOKEN_SECONDS = 300
/** AccessLobby allows keeping an answer for a minute at most. A stopped app is out within this time. */
const KEEP_MS = 30_000
const MAX_KEPT = 1000
const CLIENT = /^machine-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/

export type AppAccess = 'read' | 'write'
interface Entry {
  identityId: string
  access: AppAccess
  endsAt: string
}

/**
 * The only routes an app may call, and whether they change something. Everything else is refused,
 * so a new route stays closed to apps until it is added here and in docs/06-api.yaml. Sharing,
 * links and deleting for good are for people.
 */
export const APP_ROUTES: Record<string, AppAccess> = {
  'GET /v1/scopes': 'read',
  'GET /v1/scopes/:scopeId/spaces': 'read',
  'PUT /v1/scopes/:scopeId/spaces/:key': 'write',
  'GET /v1/scopes/:scopeId/usage': 'read',
  'GET /v1/scopes/:scopeId/items': 'read',
  'GET /v1/scopes/:scopeId/items/:itemId': 'read',
  'GET /v1/scopes/:scopeId/items/:itemId/versions': 'read',
  'GET /v1/scopes/:scopeId/items/:itemId/versions/:versionId/content': 'read',
  'GET /v1/scopes/:scopeId/items/:itemId/holds': 'read',
  'GET /v1/scopes/:scopeId/received': 'read',
  'GET /v1/scopes/:scopeId/received/:handoffId/content': 'read',
  'GET /v1/scopes/:scopeId/items/:itemId/versions/:versionId/renditions/:variant': 'read',
  'GET /v1/scopes/:scopeId/items/:itemId/versions/:versionId/renditions/:profile/:variant': 'read',
  'GET /v1/scopes/:scopeId/items/:itemId/versions/:versionId/media-links': 'read',
  'GET /v1/media-profiles': 'read',
  'PUT /v1/media-profiles/:name': 'write',
  'PUT /v1/scopes/:scopeId/items/:itemId/versions/:versionId/renditions/:profile/:variant': 'write',
  'POST /v1/scopes/:scopeId/media-key': 'write',
  'DELETE /v1/scopes/:scopeId/media-key/:kid': 'write',
  'GET /v1/scopes/:scopeId/events': 'read',
  // Asking a person for a file changes nothing of the app's: the person does the giving.
  'POST /v1/scopes/:scopeId/picks': 'read',
  'GET /v1/scopes/:scopeId/picks/:pickId': 'read',
  'GET /v1/scopes/:scopeId/references': 'read',
  'POST /v1/scopes/:scopeId/references': 'write',
  'DELETE /v1/scopes/:scopeId/references/:referenceId': 'write',
  'POST /v1/scopes/:scopeId/folders': 'write',
  'PATCH /v1/scopes/:scopeId/items/:itemId': 'write',
  'POST /v1/scopes/:scopeId/items/:itemId/copy': 'write',
  'POST /v1/scopes/:scopeId/items/:itemId/trash': 'write',
  'POST /v1/scopes/:scopeId/items/:itemId/restore': 'write',
  'POST /v1/scopes/:scopeId/items/:itemId/versions/:versionId/restore': 'write',
  'POST /v1/scopes/:scopeId/items/:itemId/holds': 'write',
  'PATCH /v1/scopes/:scopeId/holds/:holdId': 'write',
  'POST /v1/scopes/:scopeId/holds/:holdId/release': 'write',
  'POST /v1/scopes/:scopeId/uploads': 'write',
  'GET /v1/scopes/:scopeId/uploads/:uploadId': 'write',
  'DELETE /v1/scopes/:scopeId/uploads/:uploadId': 'write',
  'POST /v1/scopes/:scopeId/uploads/:uploadId/parts/:partNumber/address': 'write',
  'PUT /v1/scopes/:scopeId/uploads/:uploadId/parts/:partNumber': 'write',
  'POST /v1/scopes/:scopeId/uploads/:uploadId/complete': 'write',
}

/**
 * What belongs to the app as a whole and stays in its main storage: files people gave it, records,
 * its media key and sizes of its own. Closed in a space (src/routes/spaces.ts).
 */
const MAIN_ONLY = /^\w+ \/v1\/scopes\/:scopeId\/(spaces|picks|received|references|media-key)\b|^PUT .*\/renditions\//
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

const refused = () =>
  new ApiError(401, 'app_sign_in_failed', 'This app is not signed in. Get a new token from AccessLobby.', {
    'WWW-Authenticate': 'Bearer',
  })
const denied = (code: string, message: string) => new ApiError(403, code, message)
const unavailable = () =>
  new ApiError(503, 'app_sign_in_unavailable', 'AccessLobby could not confirm this app. Try again in a moment.', {
    'Retry-After': '5',
  })

/** The bearer token of a request. Null when it carries none, so it is a person's request. */
export function bearer(req: FastifyRequest): string | null {
  const m = /^Bearer(?:\s+(.*))?$/i.exec(req.headers.authorization ?? '')
  return m ? (m[1] ?? '').trim() : null
}

/** Resolves an app's token to its principal. One per API copy; keeps answers for KEEP_MS. */
export function appSignIn(db: Db, oidc: OidcConfig | null, f: typeof fetch = fetch) {
  const kept = new Map<string, { until: number; entry: Promise<Entry> }>()
  let keys: Promise<ReturnType<typeof createRemoteJWKSet>> | null = null
  const jwks = (o: OidcConfig) =>
    (keys ??= (async () => {
      const r = await f(o.issuer.replace(/\/+$/, '') + '/.well-known/openid-configuration', { signal: AbortSignal.timeout(10_000) })
      const d = (await r.json()) as { issuer?: unknown; jwks_uri?: unknown }
      if (d.issuer !== o.issuer || typeof d.jwks_uri !== 'string') throw new Error('unknown issuer document')
      return createRemoteJWKSet(new URL(d.jwks_uri))
    })().catch((e) => {
      keys = null
      throw e
    }))

  /** Check the signature and shape here first, so nonsense never reaches AccessLobby. */
  async function identityOf(token: string, o: OidcConfig): Promise<{ id: string; exp: number }> {
    // Text that is no token, or someone else's, is refused without asking for keys.
    try {
      if (decodeJwt(token).iss !== o.issuer) throw new Error('not from this AccessLobby')
    } catch {
      throw refused()
    }
    const set = await jwks(o).catch(() => {
      throw unavailable()
    })
    try {
      const { payload } = await jwtVerify(token, set, {
        issuer: o.issuer,
        audience: AUDIENCE,
        algorithms: ['RS256'],
        clockTolerance: 5,
        requiredClaims: ['exp', 'iat', 'azp'],
      })
      const id = typeof payload.azp === 'string' ? CLIENT.exec(payload.azp)?.[1] : undefined
      if (!id || payload.aud !== AUDIENCE || payload.exp! - payload.iat! > MAX_TOKEN_SECONDS) throw new Error('not an app token')
      return { id, exp: payload.exp! }
    } catch (e) {
      // Keys that could not be fetched say nothing about the token.
      const code = (e as { code?: unknown }).code
      if (code === 'ERR_JWKS_TIMEOUT' || code === 'ERR_JOSE_GENERIC' || e instanceof TypeError) throw unavailable()
      throw refused()
    }
  }

  async function ask(token: string, id: string, o: OidcConfig): Promise<Entry> {
    let status: number, body: any
    try {
      const r = await f(`${o.accessLobbyApi}/v1/machine-entry?clientId=${encodeURIComponent(o.clientId)}`, {
        headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
        signal: AbortSignal.timeout(5_000),
      })
      status = r.status
      body = await r.json()
    } catch {
      throw unavailable()
    }
    if (status === 401) throw refused()
    if (status === 403) throw denied('app_access_denied', 'AccessLobby does not let this app use DonLoft.')
    if (
      status !== 200 ||
      body?.contract !== CONTRACT ||
      body.identity?.id !== id ||
      body.application?.clientId !== o.clientId ||
      !['read', 'write'].includes(body.application.access) ||
      Number.isNaN(Date.parse(body.identity.expiresAt))
    )
      throw unavailable()
    return { identityId: id, access: body.application.access, endsAt: new Date(body.identity.expiresAt).toISOString() }
  }

  async function entryOf(token: string, o: OidcConfig): Promise<Entry> {
    const now = Date.now()
    const k = createHash('sha256').update(token).digest('base64')
    const before = kept.get(k)
    if (before && before.until > now) return before.entry
    const { id, exp } = await identityOf(token, o)
    // Another request with this token may have asked meanwhile.
    const meanwhile = kept.get(k)
    if (meanwhile && meanwhile.until > now) return meanwhile.entry
    if (kept.size >= MAX_KEPT) for (const [x, v] of kept) if (v.until <= now) kept.delete(x)
    if (kept.size >= MAX_KEPT) kept.clear()
    const entry = ask(token, id, o)
    kept.set(k, { until: Math.min(now + KEEP_MS, exp * 1000), entry })
    // A failure is not an answer to keep.
    entry.catch(() => kept.delete(k))
    return entry
  }

  return async function appActor(req: FastifyRequest, token: string): Promise<Actor> {
    if (!oidc?.accessLobbyApi || !token) throw refused()
    const entry = await entryOf(token, oidc)
    const { scopeId } = (req.params ?? {}) as { scopeId?: string }
    const r = await db.query<{ principal_id: string; scope_id: string; state: string; space: boolean; main: string }>(
      `SELECT a.principal_id, a.scope_id, a.state, s.state AS main, x.scope_id IS NOT NULL AS space
       FROM connected_app a JOIN storage_scope s ON s.id = a.scope_id
       LEFT JOIN app_space x ON x.app_scope_id = a.scope_id AND x.scope_id = $3::uuid
       WHERE a.issuer = $1 AND a.accesslobby_id = $2`,
      [oidc.issuer, entry.identityId, scopeId && UUID.test(scopeId) ? scopeId : null],
    )
    const app = r.rows[0]
    if (!app) throw denied('app_not_connected', 'Connect this app on the Developers page in DonLoft first.')
    if (app.state !== 'on') throw denied('app_off', 'This app is switched off in DonLoft.')
    const route = `${req.method === 'HEAD' ? 'GET' : req.method} ${req.routeOptions.url}`
    const need = APP_ROUTES[route]
    if (!need) throw denied('app_not_allowed', 'Apps cannot do this.')
    if (need === 'write' && entry.access !== 'write') throw denied('app_read_only', 'AccessLobby lets this app read only.')
    if (app.space && MAIN_ONLY.test(route)) throw denied('main_storage_only', 'This works in the app’s main storage, not in a space.')
    // Staff who suspend an app's main storage mean the whole app.
    if (app.space && need === 'write' && app.main !== 'active')
      throw denied('workspace_suspended', 'DonLoft suspended this app’s storage. It can still read its files.')
    await db.query(
      `UPDATE connected_app SET last_seen_at = now(), last_access = $2, identity_ends_at = $3
       WHERE scope_id = $1 AND (last_seen_at IS NULL OR last_seen_at < now() - interval '1 minute'
         OR last_access IS DISTINCT FROM $2 OR identity_ends_at IS DISTINCT FROM $3)`,
      [app.scope_id, entry.access, entry.endsAt],
    )
    return { principalId: app.principal_id, personRef: `app:${entry.identityId}`, app: true }
  }
}
export type AppSignIn = ReturnType<typeof appSignIn>
