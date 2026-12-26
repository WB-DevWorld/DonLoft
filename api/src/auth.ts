import type { FastifyRequest } from 'fastify'
import type { Config } from './config.ts'
import type { Db, Queryable } from './db.ts'
import { ApiError, notFound, unauthenticated } from './errors.ts'
import { sessionActor } from './oidc.ts'
import { rank, type Role } from './roles.ts'
import { bearer, type AppSignIn } from './apps.ts'
import type { ReceiptCheck } from './receipts.ts'
import { TEAM_GRACE_SECONDS } from './teams.ts'

export type { Role }

export interface Actor {
  principalId: string
  personRef: string
  /** The address AccessLobby had verified at this sign-in. Never used to find or link an account. */
  verifiedEmail?: string
  /** A connected app (src/apps.ts) rather than a person. */
  app?: true
}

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


/**
 * Check the actor's role in a scope. Missing and forbidden scopes both answer 404. In a team, the
 * place given here counts only while AccessLobby has just confirmed that the person belongs to the
 * organization that owns it (src/teams.ts asks before the request). While staff have suspended a
 * workspace, or its owner is closing their account (src/account.ts), it can be read but not changed.
 */
export async function requireRole(
  q: Queryable,
  actor: Actor,
  scopeId: string,
  need: Role,
  /** 'read' for a route that only shows something to editors or owners. */
  act: 'read' | 'change' = need === 'viewer' ? 'read' : 'change',
): Promise<Role> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(scopeId)) throw notFound()
  const r = await q.query<{ role: Role; state: string }>(
    `SELECT b.role, s.state FROM scope_binding b JOIN storage_scope s ON s.id = b.scope_id
     WHERE b.scope_id = $1 AND b.principal_id = $2 AND b.status = 'active' AND s.state IN ('active', 'suspended', 'closing') AND ${CONFIRMED}`,
    [scopeId, actor.principalId],
  )
  const role = r.rows[0]?.role
  if (!role || rank[role] < rank[need]) throw notFound()
  if (act === 'change' && r.rows[0]!.state === 'suspended')
    throw new ApiError(403, 'workspace_suspended', 'DonLoft suspended this workspace. You can still open and download its files.')
  if (act === 'change' && r.rows[0]!.state === 'closing')
    throw new ApiError(403, 'account_closing', 'Your account is closing, so nothing here can be changed. Keep your account to go on.')
  return role
}

/** For a query over storage_scope s and scope_binding b: not a team, or a member confirmed just now. */
export const CONFIRMED = `(s.kind <> 'organization' OR EXISTS (SELECT 1 FROM team_membership m
  WHERE m.principal_id = b.principal_id AND m.org_ref = s.owner_ref AND m.org_status = 'active'
    AND m.checked_at > now() - make_interval(secs => ${TEAM_GRACE_SECONDS})))`

/**
 * For a change to items: someone who may edit the workspace, or at least one department in it
 * (src/departments.ts). Loading the item then checks that they may edit that one.
 */
export async function requireEditor(q: Queryable, actor: Actor, scopeId: string, act: 'read' | 'change' = 'change'): Promise<Role> {
  const role = await requireRole(q, actor, scopeId, 'viewer', act)
  if (role !== 'viewer') return role
  const d = await q.query(`SELECT 1 FROM department_member WHERE scope_id = $1 AND principal_id = $2 AND role = 'editor' LIMIT 1`, [
    scopeId,
    actor.principalId,
  ])
  if (!d.rowCount) throw notFound()
  return role
}

/**
 * Letting anyone outside in: sharing, invitations, review links, public pages, file requests. Needs
 * an editor of the item (see requireEditor), and in a team also its rule on who may do this.
 */
export async function requireSharing(q: Queryable, actor: Actor, scopeId: string): Promise<Role> {
  const role = await requireEditor(q, actor, scopeId)
  if (role === 'owner') return role
  const t = await q.query(`SELECT 1 FROM team_settings WHERE scope_id = $1 AND outside_sharing = 'managers'`, [scopeId])
  if (t.rowCount) throw new ApiError(403, 'sharing_restricted', 'Only this team’s managers can share files outside the team.')
  return role
}
