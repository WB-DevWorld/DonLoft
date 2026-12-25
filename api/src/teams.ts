import { createHash } from 'node:crypto'
import * as client from 'openid-client'
import { chosenOrganization, type OrganizationAnswer } from './accesslobby.ts'
import { noteActivity } from './activity.ts'
import type { Actor, Role } from './auth.ts'
import type { Config } from './config.ts'
import type { Db, Queryable } from './db.ts'
import { ApiError } from './errors.ts'
import { emit, endHandoffs } from './events.ts'
import { discoverer } from './provider.ts'
import { openReceipt, sealReceipt } from './receipts.ts'

/** Ask AccessLobby about a membership again after this long; without an answer, trust the last one under 90 seconds. */
const CHECK_MS = 30_000
export const TEAM_GRACE_SECONDS = 90
/** After an unanswered question, wait this long before asking again. */
const RETRY_MS = 15_000
/** Another copy of the API may be renewing the tokens for this long. */
const RENEWAL_MS = 20_000

/** Why membership could not be confirmed just now. */
export type TeamProblem = 'sign_in' | 'unavailable' | 'unsupported'
export interface TeamState {
  state: 'not_chosen' | 'chosen' | 'none' | 'ended'
  organization: { ref: string; name: string; status: 'active' | 'suspended'; role: 'owner' | 'administrator' | 'member' } | null
  /** Confirmed recently enough to open team files. */
  confirmed: boolean
  problem: TeamProblem | null
}

export const isManager = (role: string) => role === 'owner' || role === 'administrator'
export const teamRef = (issuer: string, organizationId: string) => `${issuer}#organization/${organizationId}`

/** AccessLobby tokens as kept with a browser session. */
export interface Tokens {
  access: string
  /** Epoch milliseconds. */
  expiresAt: number
  refresh: string | null
}
export const tokensOf = (t: { access_token: string; expires_in?: number; refresh_token?: string }): Tokens => ({
  access: t.access_token,
  expiresAt: Date.now() + (t.expires_in ?? 60) * 1000,
  refresh: t.refresh_token ?? null,
})
export const sealTokens = (cookie: string, t: Tokens) => sealReceipt(cookie, JSON.stringify(t))

/**
 * Write down what AccessLobby said about one person and bring their place in the team up to date.
 * `ageMs` is how long ago the question was asked, so a slow answer is not taken as a fresh one.
 */
export async function recordMembership(db: Db, principalId: string, issuer: string, a: OrganizationAnswer, ageMs = 0) {
  const o = a.organization
  const ref = o && teamRef(issuer, o.id)
  await db.tx(async (q) => {
    // One person's answers are applied one after another.
    await q.query('SELECT 1 FROM principal WHERE id = $1 FOR NO KEY UPDATE', [principalId])
    const before = await q.query<{ org_ref: string | null; newer: boolean }>(
      `SELECT org_ref, checked_at > now() - $2::float8 * interval '1 millisecond' AS newer FROM team_membership WHERE principal_id = $1`,
      [principalId, ageMs],
    )
    // An answer to an earlier question must not undo a later one.
    if (before.rows[0]?.newer) return
    await q.query(
      `INSERT INTO team_membership (principal_id, state, org_ref, org_name, org_status, org_role, checked_at)
       VALUES ($1, $2, $3, $4, $5, $6, now() - $7::float8 * interval '1 millisecond')
       ON CONFLICT (principal_id) DO UPDATE SET state = $2, org_ref = $3, org_name = $4, org_status = $5, org_role = $6,
         checked_at = EXCLUDED.checked_at`,
      [principalId, a.state, ref, o?.name ?? null, o?.status ?? null, o?.role ?? null, ageMs],
    )
    // Choosing another organization only pauses the old place. Leaving ends it.
    const left = a.state === 'ended' ? before.rows[0]?.org_ref : null
    if (left) {
      const s = await q.query<{ id: string }>(`SELECT id FROM storage_scope WHERE kind = 'organization' AND state <> 'closed' AND owner_ref = $1`, [left])
      if (s.rows[0]) await endMembership(q, s.rows[0].id, principalId, 'removed')
    }
    if (o?.status === 'active') await joinTeam(q, principalId, ref!)
  })
}

/** Give a confirmed member of the organization their place in its workspace, if it has one. */
export async function joinTeam(q: Queryable, principalId: string, ref: string) {
  const s = await q.query<{ id: string; label: string; org_name: string; org_role: string; new_members: 'approve' | 'viewer' | 'editor' }>(
    `SELECT s.id, s.label, m.org_name, m.org_role, t.new_members FROM storage_scope s
     JOIN team_settings t ON t.scope_id = s.id
     JOIN team_membership m ON m.principal_id = $1 AND m.org_ref = s.owner_ref
     WHERE s.kind = 'organization' AND s.state <> 'closed' AND s.owner_ref = $2`,
    [principalId, ref],
  )
  const team = s.rows[0]
  if (!team) return
  if (team.label !== team.org_name) await q.query('UPDATE storage_scope SET label = $2 WHERE id = $1', [team.id, team.org_name])
  const b = (
    await q.query<{ role: Role; status: string }>('SELECT role, status FROM scope_binding WHERE scope_id = $1 AND principal_id = $2 FOR UPDATE', [
      team.id,
      principalId,
    ])
  ).rows[0]
  let role: Role = b?.role ?? 'viewer'
  let status = b?.status ?? 'removed'
  if (isManager(team.org_role)) {
    // AccessLobby's owners and administrators always manage the workspace.
    role = 'owner'
    status = 'active'
  } else if (status === 'removed') {
    status = team.new_members === 'approve' ? 'pending' : 'active'
    role = team.new_members === 'editor' ? 'editor' : 'viewer'
  } else if (role === 'owner') role = team.new_members === 'editor' ? 'editor' : 'viewer'
  await q.query(
    `INSERT INTO scope_binding (scope_id, principal_id, role, status, org_role, confirmed_at) VALUES ($1, $2, $3, $4, $5, now())
     ON CONFLICT (scope_id, principal_id) DO UPDATE SET role = $3, status = $4, org_role = $5, confirmed_at = now()`,
    [team.id, principalId, role, status, team.org_role],
  )
  if (status === 'active' && b?.status !== 'active') await noteMember(q, team.id, principalId, principalId, 'member.joined')
}

/** An activity line about a person, with their name at the time. */
export async function noteMember(
  q: Queryable,
  scopeId: string,
  actorId: string,
  memberId: string,
  action: 'member.joined' | 'member.left' | 'member.changed' | 'member.handover',
  detail: Record<string, unknown> = {},
) {
  const p = await q.query<{ name: string | null }>('SELECT display_name AS name FROM principal WHERE id = $1', [memberId])
  await noteActivity(q, scopeId, actorId, action, null, detail, p.rows[0]?.name || 'Someone')
}

/** Close the review links a person made in a team. Answers how many. */
export async function endReviewLinks(q: Queryable, scopeId: string, principalId: string) {
  const links = await q.query<{ file_id: string }>(
    `UPDATE file_link SET revoked_at = now() WHERE scope_id = $1 AND created_by = $2 AND kind = 'review' AND revoked_at IS NULL RETURNING file_id`,
    [scopeId, principalId],
  )
  for (const l of links.rows) await emit(q, scopeId, 'review.ended', l.file_id)
  return links.rows.length
}

/**
 * Take a person out of a team. Its files stay with the team. What could still let this person in
 * ends too: files shared with them, invitations they made that nobody used, their review links, files
 * they handed to apps, and emails about their file requests.
 */
export async function endMembership(q: Queryable, scopeId: string, principalId: string, status: 'removed' | 'declined', by = principalId) {
  const r = await q.query<{ was: string }>(
    `UPDATE scope_binding b SET status = $3 FROM (SELECT status AS was FROM scope_binding WHERE scope_id = $1 AND principal_id = $2 FOR UPDATE) o
     WHERE b.scope_id = $1 AND b.principal_id = $2 AND b.status <> $3 RETURNING o.was`,
    [scopeId, principalId, status],
  )
  if (!r.rows[0]) return
  const grants = await q.query<{ id: string; file_id: string; version_id: string | null }>(
    `UPDATE access_grant SET revoked_at = now() WHERE scope_id = $1 AND principal_id = $2 AND revoked_at IS NULL RETURNING id, file_id, version_id`,
    [scopeId, principalId],
  )
  for (const g of grants.rows) await emit(q, scopeId, 'grant.revoked', g.file_id, { accessId: g.id, ...(g.version_id ? { versionId: g.version_id } : {}) })
  await q.query(
    `UPDATE access_invite SET revoked_at = now() WHERE scope_id = $1 AND created_by = $2 AND revoked_at IS NULL AND claimed_at IS NULL`,
    [scopeId, principalId],
  )
  // Their file requests stay with the team, without telling them what arrives.
  await q.query('UPDATE file_request SET notify_email = NULL WHERE scope_id = $1 AND created_by = $2', [scopeId, principalId])
  await q.query(
    `UPDATE email_message m SET state = 'cancelled', data = '{}', finished_at = now() FROM file_request r
     WHERE m.scope_id = $1 AND m.kind = 'request_received' AND m.state = 'pending' AND r.scope_id = $1 AND r.id = m.ref_id AND r.created_by = $2`,
    [scopeId, principalId],
  )
  await endReviewLinks(q, scopeId, principalId)
  await endHandoffs(q, 'h.scope_id = $1 AND h.created_by = $2', [scopeId, principalId])
  await q.query('UPDATE storage_scope SET policy_generation = policy_generation + 1 WHERE id = $1', [scopeId])
  if (r.rows[0].was === 'active') await noteMember(q, scopeId, by, principalId, 'member.left')
}

/**
 * Keeps team membership current. A question goes to AccessLobby at most once per session at a time
 * in this copy of the API, and only when a request needs the answer.
 */
export function teamChecker(db: Db, config: Config, f: typeof fetch = fetch) {
  const o = config.oidc
  const provider = discoverer()
  const asking = new Map<string, Promise<TeamProblem | null>>()
  const unanswered = new Map<string, { at: number; problem: TeamProblem }>()

  /** An access token that still works, renewed when needed. */
  async function accessToken(cookie: string, digest: Buffer): Promise<string | TeamProblem> {
    const s = await db.query<{ tokens: Uint8Array | null; taken_ms: number | null }>(
      `SELECT tokens, (extract(epoch FROM now() - tokens_taken_at) * 1000)::float8 AS taken_ms FROM browser_session WHERE token_digest = $1 AND expires_at > now()`,
      [digest],
    )
    const row = s.rows[0]
    if (!row) return 'sign_in'
    if (!row.tokens) return row.taken_ms !== null && row.taken_ms < RENEWAL_MS ? 'unavailable' : 'sign_in'
    const t = JSON.parse(openReceipt(cookie, row.tokens)) as Tokens
    if (t.expiresAt > Date.now() + 10_000) return `Bearer ${t.access}`
    if (!t.refresh) return 'sign_in'
    // Reach the issuer before giving up the token: discovery failing costs nothing.
    let cfg: client.Configuration
    try {
      cfg = await provider(o!)
    } catch {
      return 'unavailable'
    }
    const took = await db.query(`UPDATE browser_session SET tokens = NULL, tokens_taken_at = now() WHERE token_digest = $1 AND tokens = $2`, [
      digest,
      row.tokens,
    ])
    if (!took.rowCount) return 'unavailable'
    try {
      const next = tokensOf(await client.refreshTokenGrant(cfg, t.refresh))
      await db.query(`UPDATE browser_session SET tokens = $2 WHERE token_digest = $1`, [digest, sealTokens(cookie, next)])
      return `Bearer ${next.access}`
    } catch {
      // Used or not, a refresh token is never tried again: that would end the AccessLobby sign-in.
      return 'sign_in'
    }
  }

  async function ask(cookie: string, digest: Buffer, actor: Actor): Promise<TeamProblem | null> {
    const token = await accessToken(cookie, digest)
    if (!token.startsWith('Bearer ')) return token as TeamProblem
    const started = performance.now()
    const a = await chosenOrganization(o!.accessLobbyApi, token.slice(7), o!.clientId, f)
    if (typeof a === 'string') return a
    // The answer must be about the person who is signed in here.
    if (`${o!.issuer}#${a.personId}` !== actor.personRef) return 'sign_in'
    await recordMembership(db, actor.principalId, o!.issuer, a, performance.now() - started)
    return null
  }

  return async function check(cookie: string | undefined, actor: Actor, maxAgeMs = CHECK_MS): Promise<TeamState> {
    let problem: TeamProblem | null = null
    if (config.authMode === 'dev') {
      const person = actor.personRef.replace(/^dev:/, '')
      const team = config.devTeams.find((t) => t.members[person])
      const had = await db.query(`SELECT 1 FROM team_membership WHERE principal_id = $1 AND state = 'chosen'`, [actor.principalId])
      await recordMembership(db, actor.principalId, 'dev', {
        personId: person,
        state: team ? 'chosen' : had.rowCount ? 'ended' : 'none',
        organization: team ? { id: team.id, name: team.name, status: team.status ?? 'active', role: team.members[person]! } : null,
      })
    } else if (!o?.accessLobbyApi || !cookie) problem = 'unsupported'
    else {
      const age = await db.query<{ ms: number }>(
        `SELECT (extract(epoch FROM now() - checked_at) * 1000)::float8 AS ms FROM team_membership WHERE principal_id = $1`,
        [actor.principalId],
      )
      if (!age.rows[0] || age.rows[0].ms >= maxAgeMs) {
        const digest = createHash('sha256').update(cookie).digest()
        const id = digest.toString('hex')
        const last = unanswered.get(id)
        let running = asking.get(id)
        if (!running && last && Date.now() - last.at < RETRY_MS) problem = last.problem
        else {
          if (!running) {
            running = ask(cookie, digest, actor).finally(() => asking.delete(id))
            asking.set(id, running)
          }
          problem = await running
          if (unanswered.size >= 10_000) unanswered.clear()
          if (problem) unanswered.set(id, { at: Date.now(), problem })
          else unanswered.delete(id)
        }
      }
    }
    const r = await db.query<{
      state: TeamState['state']
      org_ref: string | null
      org_name: string
      org_status: 'active' | 'suspended'
      org_role: 'owner' | 'administrator' | 'member'
      fresh: boolean
    }>(
      `SELECT state, org_ref, org_name, org_status, org_role, checked_at > now() - make_interval(secs => ${TEAM_GRACE_SECONDS}) AS fresh
       FROM team_membership WHERE principal_id = $1`,
      [actor.principalId],
    )
    const m = r.rows[0]
    return {
      state: m?.state ?? 'not_chosen',
      organization: m?.org_ref ? { ref: m.org_ref, name: m.org_name, status: m.org_status, role: m.org_role } : null,
      confirmed: !!m?.fresh,
      problem: problem ?? (m ? null : 'unavailable'),
    }
  }
}
export type TeamCheck = ReturnType<typeof teamChecker>

const KINDS = 10_000
/**
 * Before a request inside a workspace: when it is a team's, make sure the person still belongs to
 * the organization. Whether they may do what they ask is decided later, by requireRole.
 */
export function teamGate(db: Db, check: TeamCheck) {
  // A scope never changes its kind or, today, its owner.
  const teams = new Map<string, string | null>()
  return async function gate(cookie: string | undefined, actor: Actor, scopeId: string) {
    if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(scopeId)) return
    let ref = teams.get(scopeId)
    if (ref === undefined) {
      const r = await db.query<{ kind: string; owner_ref: string }>('SELECT kind, owner_ref FROM storage_scope WHERE id = $1', [scopeId])
      if (!r.rows[0]) return
      ref = r.rows[0].kind === 'organization' ? r.rows[0].owner_ref : null
      if (teams.size >= KINDS) teams.clear()
      teams.set(scopeId, ref)
    }
    if (ref === null) return
    const t = await check(cookie, actor)
    // Somebody else's team, or none: the route answers "not found" without saying more.
    if (t.confirmed || t.organization?.ref !== ref) return
    if (t.problem === 'sign_in')
      throw new ApiError(403, 'team_sign_in', 'Sign in again to confirm that you still belong to this team.')
    throw new ApiError(503, 'team_unconfirmed', 'AccessLobby could not confirm your team membership. Try again in a moment.', {
      'Retry-After': String(RETRY_MS / 1000),
    })
  }
}
