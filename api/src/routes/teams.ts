import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { choicePath } from '../accesslobby.ts'
import { noteActivity } from '../activity.ts'
import { actorOf, parse, type Deps } from '../app.ts'
import { requireRole } from '../auth.ts'
import type { Queryable } from '../db.ts'
import { lockTree } from '../entries.ts'
import { ApiError, badRequest, conflict, notFound } from '../errors.ts'
import { handOver, heldBy } from '../handover.ts'
import { readCookie, SESSION_COOKIE } from '../oidc.ts'
import { endMembership, isManager, joinTeam, noteMember, type TeamCheck, type TeamState } from '../teams.ts'

const Settings = z
  .object({
    newMembers: z.enum(['approve', 'viewer', 'editor']).optional(),
    outsideSharing: z.enum(['managers', 'editors']).optional(),
  })
  .strict()
const Member = z.object({ access: z.enum(['viewer', 'editor', 'none']) }).strict()
const HandOver = z.object({ to: z.string().uuid() }).strict()
/** The Team page shows a choice just made on AccessLobby, so it asks again sooner than files do. */
const PAGE_AGE_MS = 5_000

const uuid = (id: string) => {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) throw notFound()
  return id
}

/**
 * Team workspaces. AccessLobby says which organization a person belongs to and as what; here its
 * owners and administrators open a workspace for it and decide what each member may do inside.
 * Nothing on these routes reads or names anyone's personal workspace.
 */
export const teamRoutes =
  ({ db, config }: Deps, checkTeam: TeamCheck): FastifyPluginAsync =>
  async (app) => {
    const ask = (req: FastifyRequest) => checkTeam(readCookie(req, SESSION_COOKIE), actorOf(req), PAGE_AGE_MS)

    async function describe(principalId: string, t: TeamState) {
      const o = t.organization
      const w = o
        ? await db.query<{ id: string; role: string | null; status: string | null }>(
            `SELECT s.id, b.role, b.status FROM storage_scope s
             LEFT JOIN scope_binding b ON b.scope_id = s.id AND b.principal_id = $2
             WHERE s.kind = 'organization' AND s.state <> 'closed' AND s.owner_ref = $1`,
            [o.ref, principalId],
          )
        : null
      const row = w?.rows[0]
      const access = row?.status === 'active' ? row.role : row?.status === 'declined' ? 'declined' : 'pending'
      const web = config.oidc?.accessLobbyWeb
      return {
        state: t.state,
        confirmed: t.confirmed,
        ...(t.problem && !t.confirmed ? { problem: t.problem } : {}),
        ...(config.authMode === 'oidc' && web ? { chooseUrl: web + choicePath(config.oidc!.clientId) } : {}),
        ...(o
          ? {
              organization: { name: o.name, status: o.status, role: o.role },
              canCreate: !row && t.confirmed && o.status === 'active' && isManager(o.role),
            }
          : {}),
        ...(row ? { workspace: { scopeId: row.id, access } } : {}),
      }
    }

    app.get('/team', async (req) => describe(actorOf(req).principalId, await ask(req)))

    // Opening a workspace is an owner's or administrator's decision. Doing it twice is harmless.
    app.post('/team/workspace', async (req) => {
      const actor = actorOf(req)
      const t = await ask(req)
      const o = t.organization
      if (!t.confirmed) throw new ApiError(503, 'team_unconfirmed', 'AccessLobby could not confirm your team membership. Try again in a moment.')
      if (!o) throw conflict('no_organization', 'Choose the organization to use with DonLoft first.')
      if (o.status !== 'active') throw new ApiError(403, 'organization_suspended', 'This organization is suspended in AccessLobby.')
      if (!isManager(o.role)) throw new ApiError(403, 'managers_only', 'An owner or administrator of the organization can open its workspace.')
      await db.tx(async (q) => {
        const s = await q.query<{ id: string }>(
          `INSERT INTO storage_scope (kind, label, owner_ref) VALUES ('organization', $1, $2)
           ON CONFLICT (owner_ref) WHERE kind = 'organization' AND state = 'active' DO NOTHING RETURNING id`,
          [o.name, o.ref],
        )
        const id = s.rows[0]?.id
        if (id) {
          await q.query('INSERT INTO quota (scope_id, limit_bytes) VALUES ($1, $2)', [id, config.teamQuotaBytes])
          await q.query('INSERT INTO team_settings (scope_id) VALUES ($1)', [id])
          await audit(q, req, id, 'team.create', id)
          await noteActivity(q, id, actor.principalId, 'team.created', null, {}, o.name)
        }
        await joinTeam(q, actor.principalId, o.ref)
      })
      return describe(actor.principalId, t)
    })

    type S = { scopeId: string }
    app.get<{ Params: S }>('/scopes/:scopeId/team', async (req) => {
      const actor = actorOf(req)
      const { scopeId } = req.params
      return db.tx(async (q) => {
        const role = await requireRole(q, actor, scopeId, 'viewer')
        const settings = await teamSettings(q, scopeId)
        const r = await q.query<{
          principal_id: string
          name: string | null
          role: string
          status: string
          org_role: string | null
          confirmed_at: Date | null
        }>(
          `SELECT b.principal_id, p.display_name AS name, b.role, b.status, b.org_role, b.confirmed_at
           FROM scope_binding b JOIN principal p ON p.id = b.principal_id
           WHERE b.scope_id = $1 AND (b.status = 'active' OR ($2 AND b.status IN ('pending', 'declined')))
           ORDER BY b.status <> 'pending', b.status = 'declined', b.role <> 'owner', lower(coalesce(p.display_name, '')), b.principal_id LIMIT 1000`,
          [scopeId, role === 'owner'],
        )
        return {
          role,
          settings,
          members: r.rows.map((m) => ({
            id: m.principal_id,
            name: m.name || 'Someone',
            you: m.principal_id === actor.principalId,
            access: m.status === 'active' ? m.role : m.status,
            ...(m.org_role ? { organizationRole: m.org_role } : {}),
            // When someone was last seen to belong is for the people who decide about access.
            ...(role === 'owner' && m.confirmed_at ? { confirmedAt: new Date(m.confirmed_at).toISOString() } : {}),
          })),
        }
      })
    })

    app.patch<{ Params: S }>('/scopes/:scopeId/team', async (req) => {
      const actor = actorOf(req)
      const body = parse(Settings, req.body)
      const { scopeId } = req.params
      return db.tx(async (q) => {
        await requireRole(q, actor, scopeId, 'owner')
        const old = await teamSettings(q, scopeId, true)
        const next = { ...old, ...body }
        if (next.newMembers !== old.newMembers || next.outsideSharing !== old.outsideSharing) {
          await q.query('UPDATE team_settings SET new_members = $2, outside_sharing = $3, updated_at = now() WHERE scope_id = $1', [
            scopeId,
            next.newMembers,
            next.outsideSharing,
          ])
          await audit(q, req, scopeId, 'team.settings', scopeId)
          await noteActivity(q, scopeId, actor.principalId, 'team.settings', null)
        }
        return next
      })
    })

    app.put<{ Params: S & { memberId: string } }>('/scopes/:scopeId/team/members/:memberId', async (req, reply) => {
      const actor = actorOf(req)
      const { access } = parse(Member, req.body)
      const { scopeId } = req.params
      const memberId = uuid(req.params.memberId)
      await db.tx(async (q) => {
        await requireRole(q, actor, scopeId, 'owner')
        await teamSettings(q, scopeId)
        const m = (
          await q.query<{ role: string; status: string; org_role: string | null }>(
            `SELECT role, status, org_role FROM scope_binding WHERE scope_id = $1 AND principal_id = $2 AND status <> 'removed' FOR UPDATE`,
            [scopeId, memberId],
          )
        ).rows[0]
        if (!m) throw notFound()
        if (m.role === 'owner')
          throw badRequest('manager_role', 'Owners and administrators always manage the workspace. Change their role in AccessLobby.')
        if (access === 'none') await endMembership(q, scopeId, memberId, 'declined', actor.principalId)
        else if (m.status !== 'active' || m.role !== access) {
          await q.query(`UPDATE scope_binding SET role = $3, status = 'active' WHERE scope_id = $1 AND principal_id = $2`, [scopeId, memberId, access])
          await noteMember(q, scopeId, actor.principalId, memberId, 'member.changed', { access })
        }
        await audit(q, req, scopeId, access === 'none' ? 'team.member.remove' : 'team.member.allow', memberId)
      })
      return reply.code(204).send()
    })

    // Who looks after what, so that a manager can find what someone who left was responsible for.
    app.get<{ Params: S }>('/scopes/:scopeId/team/responsibilities', async (req) => {
      const { scopeId } = req.params
      return db.tx(async (q) => {
        await requireRole(q, actorOf(req), scopeId, 'owner')
        await teamSettings(q, scopeId)
        const held = await heldBy(q, scopeId)
        const r = await q.query<{ id: string; name: string | null; inside: boolean }>(
          `SELECT p.id, p.display_name AS name, coalesce(b.status = 'active', false) AS inside FROM principal p
           LEFT JOIN scope_binding b ON b.scope_id = $1 AND b.principal_id = p.id
           WHERE p.id = ANY($2::uuid[]) ORDER BY lower(coalesce(p.display_name, '')), p.id`,
          [scopeId, [...held.keys()]],
        )
        return { people: r.rows.map((p) => ({ id: p.id, name: p.name || 'Someone', left: !p.inside, ...held.get(p.id)! })) }
      })
    })

    // Before or after someone leaves. Repeating it finds nothing more to hand over.
    app.post<{ Params: S & { memberId: string } }>('/scopes/:scopeId/team/members/:memberId/handover', async (req) => {
      const actor = actorOf(req)
      const { to } = parse(HandOver, req.body)
      const { scopeId } = req.params
      const from = uuid(req.params.memberId).toLowerCase()
      return db.tx(async (q) => {
        await requireRole(q, actor, scopeId, 'owner')
        await teamSettings(q, scopeId)
        await lockTree(q, scopeId)
        if (from === to.toLowerCase()) throw badRequest('same_person', 'Choose someone else to hand over to.')
        const known = await q.query('SELECT 1 FROM scope_binding WHERE scope_id = $1 AND principal_id = $2', [scopeId, from])
        if (!known.rowCount) throw notFound()
        // Against being removed at the same moment.
        const next = await q.query(
          `SELECT 1 FROM scope_binding WHERE scope_id = $1 AND principal_id = $2 AND status = 'active' AND role IN ('owner', 'editor') FOR SHARE`,
          [scopeId, to],
        )
        if (!next.rowCount) throw badRequest('cannot_look_after', 'Choose a member who can edit files.')
        const held = await handOver(q, scopeId, from, to)
        if (held.files + held.folders + held.requests + held.shares) {
          const p = await q.query<{ name: string | null }>('SELECT display_name AS name FROM principal WHERE id = $1', [to])
          await noteMember(q, scopeId, actor.principalId, from, 'member.handover', { to: p.rows[0]?.name || 'Someone' })
          await audit(q, req, scopeId, 'team.member.handover', from)
        }
        return held
      })
    })

    async function audit(q: Queryable, req: FastifyRequest, scopeId: string, action: string, target: string) {
      await q.query(`INSERT INTO audit_event (scope_id, actor_id, action, target_id, decision, request_id) VALUES ($1, $2, $3, $4, 'allowed', $5)`, [
        scopeId,
        actorOf(req).principalId,
        action,
        target,
        req.id,
      ])
    }
  }

/** A personal workspace has no team: asking for one answers "not found". */
async function teamSettings(q: Queryable, scopeId: string, lock = false) {
  const r = await q.query<{ new_members: 'approve' | 'viewer' | 'editor'; outside_sharing: 'managers' | 'editors' }>(
    `SELECT new_members, outside_sharing FROM team_settings WHERE scope_id = $1 ${lock ? 'FOR UPDATE' : ''}`,
    [scopeId],
  )
  const s = r.rows[0]
  if (!s) throw notFound()
  return { newMembers: s.new_members, outsideSharing: s.outside_sharing }
}
