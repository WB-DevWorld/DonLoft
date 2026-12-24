import type { FastifyRequest } from 'fastify'
import type { Config } from './config.ts'
import type { Db, Queryable } from './db.ts'
import { notFound, unauthenticated } from './errors.ts'
import { sessionActor } from './oidc.ts'
import { bearer, type AppSignIn } from './apps.ts'
import type { ReceiptCheck } from './receipts.ts'

export interface Actor {
  principalId: string
  personRef: string
  /** The address AccessLobby had verified at this sign-in. Never used to find or link an account. */
  verifiedEmail?: string
  /** A connected app (src/apps.ts) rather than a person. */
  app?: true
}
export type Role = 'owner' | 'editor' | 'viewer'

/**
 * Resolve the signed-in person or app. OIDC mode uses the server-held browser session from AccessLobby
 * sign-in (src/oidc.ts). Dev mode trusts X-Dev-Person and is only for closed test hosts.
 */
export async function authenticate(req: FastifyRequest, db: Db, config: Config, check: ReceiptCheck, appActor: AppSignIn): Promise<Actor> {
  // A request with a bearer token is an app's and only that: cookies and test names do not count.
  const token = bearer(req)
  if (token !== null) return appActor(req, token)
  if (config.authMode === 'oidc') return sessionActor(req, db, check)
  const ref = req.headers['x-dev-person']
  if (typeof ref !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(ref)) throw unauthenticated()
  const name = typeof req.headers['x-dev-name'] === 'string' ? req.headers['x-dev-name'].slice(0, 128) : ref
  const actor = await provisionPerson(db, `dev:${ref}`, name, config.defaultQuotaBytes)
  // Test people have a made-up verified address, so invitations can be tried without AccessLobby.
  return { ...actor, verifiedEmail: `${ref}@example.com` }
}

/** First sign-in creates the person, a personal storage scope they own, and its quota row. */
export async function provisionPerson(db: Db, personRef: string, name: string, quotaBytes: number): Promise<Actor> {
  const found = await db.query<{ id: string }>(
    `SELECT id FROM principal WHERE person_ref = $1 AND status = 'active'`,
    [personRef],
  )
  if (found.rows[0]) return { principalId: found.rows[0].id, personRef }
  return db.tx(async (q) => {
    const p = await q.query<{ id: string }>(
      `INSERT INTO principal (kind, person_ref, display_name) VALUES ('person', $1, $2)
       ON CONFLICT (person_ref) DO UPDATE SET person_ref = EXCLUDED.person_ref RETURNING id`,
      [personRef, name],
    )
    const principalId = p.rows[0]!.id
    const s = await q.query<{ id: string }>(
      `INSERT INTO storage_scope (kind, label, owner_ref) VALUES ('personal', 'Personal', $1)
       ON CONFLICT (owner_ref) WHERE kind = 'personal' AND state = 'active' DO NOTHING RETURNING id`,
      [personRef],
    )
    if (s.rows[0]) {
      await q.query(`INSERT INTO scope_binding (scope_id, principal_id, role) VALUES ($1, $2, 'owner')`, [
        s.rows[0].id,
        principalId,
      ])
      await q.query(`INSERT INTO quota (scope_id, limit_bytes) VALUES ($1, $2)`, [s.rows[0].id, quotaBytes])
    }
    return { principalId, personRef }
  })
}

const rank: Record<Role, number> = { viewer: 1, editor: 2, owner: 3 }

/** Check the actor's role in a scope. Missing and forbidden scopes both answer 404. */
export async function requireRole(q: Queryable, actor: Actor, scopeId: string, need: Role): Promise<Role> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(scopeId)) throw notFound()
  const r = await q.query<{ role: Role }>(
    `SELECT b.role FROM scope_binding b JOIN storage_scope s ON s.id = b.scope_id
     WHERE b.scope_id = $1 AND b.principal_id = $2 AND b.status = 'active' AND s.state = 'active'`,
    [scopeId, actor.principalId],
  )
  const role = r.rows[0]?.role
  if (!role || rank[role] < rank[need]) throw notFound()
  return role
}
