import { createHash } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { noteActivity } from '../activity.ts'
import { actorOf, parse, type Deps } from '../app.ts'
import { requireSharing, type Actor } from '../auth.ts'
import type { Queryable } from '../db.ts'
import { inDepartment, member, roleForItem } from '../departments.ts'
import { liveEntry, lockTree } from '../entries.ts'
import { ApiError, notFound } from '../errors.ts'
import { once } from '../idempotency.ts'
import { enforce, RateLimiter } from '../ratelimit.ts'
import { giveAccess, GRANT_COLUMNS, LIVE_GRANT, mayBeShared, reached, type Grant, type ShareRole } from '../shares.ts'

/**
 * Asking for access. The answer to asking is always the same, whether or not there is such an item,
 * so asking never tells anyone what exists. The people who may share decide.
 */
const Role = z.enum(['viewer', 'downloader', 'editor'])
const Ask = z
  .object({
    /** One of these says what it is about: a link's item, an invitation, or a share they have or had. */
    itemId: z.uuid().optional(),
    inviteToken: z.string().min(16).max(128).optional(),
    accessId: z.uuid().optional(),
    role: Role.default('downloader'),
    message: z.string().trim().max(500).optional(),
  })
  .strict()
  .refine((b) => [b.itemId, b.inviteToken, b.accessId].filter(Boolean).length === 1, 'Name one item, invitation or share.')
const Approve = z.object({ role: Role }).strict()

const HOUR = 3600_000
/** Waiting requests kept for one workspace. More are dropped, so nobody can bury the owner. */
const MAX_WAITING = 200
/** After a no, the same person's next request about the same item waits this long. */
const QUIET = '7 days'
const rank: Record<ShareRole, number> = { viewer: 1, downloader: 2, editor: 3 }

interface Target {
  scope_id: string
  item_id: string
}
async function targetOf(q: Queryable, actor: Actor, b: z.infer<typeof Ask>): Promise<Target | undefined> {
  if (b.itemId) return (await q.query<Target>(`SELECT scope_id, id AS item_id FROM entry WHERE id = $1`, [b.itemId])).rows[0]
  if (b.inviteToken)
    return (
      await q.query<Target>(`SELECT scope_id, file_id AS item_id FROM access_invite WHERE token_digest = $1`, [
        createHash('sha256').update(b.inviteToken).digest(),
      ])
    ).rows[0]
  return (
    await q.query<Target>(`SELECT scope_id, file_id AS item_id FROM access_grant WHERE id = $1 AND principal_id = $2`, [b.accessId, actor.principalId])
  ).rows[0]
}

/** This person's live shares that reach the item, the widest first. */
async function reaching(q: Queryable, actor: Actor, t: Target) {
  const r = await q.query<Grant>(
    `SELECT ${GRANT_COLUMNS} FROM access_grant g JOIN storage_scope s ON s.id = g.scope_id AND s.state = 'active'
     WHERE g.scope_id = $1 AND g.principal_id = $2 AND ${LIVE_GRANT}`,
    [t.scope_id, actor.principalId],
  )
  const found: Grant[] = []
  for (const g of r.rows)
    try {
      await reached(q, g, t.item_id)
      found.push(g)
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 404) throw e
    }
  return found.sort((a, b) => rank[b.role] - rank[a.role])
}

export const accessRequestRoutes =
  ({ db }: Deps): FastifyPluginAsync =>
  async (app) => {
    const asks = new RateLimiter(db, 'ask', 20, HOUR)

    app.post('/access-requests', async (req, reply) => {
      const actor = actorOf(req)
      const body = parse(Ask, req.body)
      await enforce(asks, actor.principalId)
      await db.tx(async (q) => {
        const t = await targetOf(q, actor, body)
        if (!t) return
        await lockTree(q, t.scope_id)
        const s = await q.query(
          `SELECT 1 FROM storage_scope s WHERE s.id = $1 AND s.state = 'active' AND s.kind IN ('personal', 'organization')
             -- A colleague asks only for what is in a department they are not in.
             AND NOT EXISTS (SELECT 1 FROM entry e WHERE e.scope_id = s.id AND e.id = $3
               AND EXISTS (SELECT 1 FROM scope_binding b WHERE b.scope_id = s.id AND b.principal_id = $2 AND b.status = 'active')
               AND ${inDepartment('e.scope_id', 'e.department_id', '$2')})`,
          [t.scope_id, actor.principalId, t.item_id],
        )
        if (!s.rowCount) return
        try {
          await liveEntry(q, t.scope_id, t.item_id, null)
        } catch (e) {
          if (e instanceof ApiError && e.status === 404) return
          throw e
        }
        const has = (await reaching(q, actor, t)).filter((g) => !g.version_id)[0]
        if (has && rank[has.role] >= rank[body.role]) return
        await q.query(
          `INSERT INTO access_request AS r (scope_id, item_id, principal_id, email, role, message)
           SELECT $1::uuid, $2::uuid, $3::uuid, $4::text, $5::text, $6::text
           WHERE NOT EXISTS (SELECT 1 FROM access_request o WHERE o.scope_id = $1 AND o.item_id = $2 AND o.principal_id = $3
               AND o.state = 'declined' AND o.decided_at > now() - interval '${QUIET}')
             AND (SELECT count(*) FROM access_request o WHERE o.scope_id = $1 AND o.state = 'pending') < $7
           ON CONFLICT (scope_id, item_id, principal_id) WHERE state = 'pending'
             DO UPDATE SET role = EXCLUDED.role, message = EXCLUDED.message, email = EXCLUDED.email`,
          [t.scope_id, t.item_id, actor.principalId, actor.verifiedEmail ?? null, body.role, body.message || null, MAX_WAITING],
        )
      })
      return reply.code(202).send({ received: true })
    })

    // A link to an item, opened by someone outside its workspace: which of their shares opens it.
    app.get<{ Params: { itemId: string } }>('/shared/find/:itemId', async (req) => {
      const actor = actorOf(req)
      const id = z.uuid().safeParse(req.params.itemId)
      if (!id.success) throw notFound()
      return db.tx(async (q) => {
        const t = await targetOf(q, actor, { itemId: id.data, role: 'viewer' })
        const g = t && (await reaching(q, actor, t))[0]
        if (!g) throw notFound()
        const e = await liveEntry(q, t.scope_id, t.item_id, null)
        // Where to open it: a folder itself, or the folder a file is in. Absent: the share itself.
        const inside = e.id === g.file_id ? null : e.kind === 'folder' ? e.id : e.parent_id
        return { accessId: g.id, kind: e.kind, ...(inside && inside !== g.file_id ? { folderId: inside } : {}) }
      })
    })

    type S = { scopeId: string }
    app.get<{ Params: S }>('/scopes/:scopeId/access-requests', async (req) => {
      const actor = actorOf(req)
      const { scopeId } = req.params
      return db.tx(async (q) => {
        await requireSharing(q, actor, scopeId)
        const r = await q.query<{
          id: string
          item_id: string
          item: string
          kind: 'file' | 'folder'
          role: ShareRole
          message: string | null
          email: string | null
          name: string | null
          created_at: Date
          has: ShareRole | null
        }>(
          `SELECT r.id, r.item_id, e.display_name AS item, e.kind, r.role, r.message, r.email, p.display_name AS name, r.created_at,
             (SELECT g.role FROM access_grant g WHERE g.scope_id = $1 AND g.file_id = r.item_id AND g.principal_id = r.principal_id
                AND g.version_id IS NULL AND ${LIVE_GRANT} LIMIT 1) AS has
           FROM access_request r JOIN entry e ON e.scope_id = r.scope_id AND e.id = r.item_id AND e.state = 'active'
           JOIN principal p ON p.id = r.principal_id AND p.status = 'active'
           WHERE r.scope_id = $1 AND r.state = 'pending' AND ${inDepartment('e.scope_id', 'e.department_id', '$2')} ORDER BY r.created_at, r.id`,
          [scopeId, actor.principalId],
        )
        return {
          items: r.rows.map((x) => ({
            id: x.id,
            itemId: x.item_id,
            itemName: x.item,
            itemKind: x.kind,
            role: x.role,
            name: x.name || 'Someone',
            ...(x.email ? { email: x.email } : {}),
            ...(x.message ? { message: x.message } : {}),
            ...(x.has ? { currentRole: x.has } : {}),
            createdAt: new Date(x.created_at).toISOString(),
          })),
        }
      })
    })

    type R = S & { requestId: string }
    /** The waiting request, held until this step ends. A second decision finds nothing. */
    async function waiting(q: Queryable, p: R) {
      if (!z.uuid().safeParse(p.requestId).success) throw notFound()
      const r = await q.query<{ item_id: string; principal_id: string }>(
        `SELECT item_id, principal_id FROM access_request WHERE scope_id = $1 AND id = $2 AND state = 'pending' FOR UPDATE`,
        [p.scopeId, p.requestId],
      )
      if (!r.rows[0]) throw notFound()
      return r.rows[0]
    }
    const decide = async (q: Queryable, actor: Actor, p: R, state: 'approved' | 'declined', requestId: string) => {
      await q.query(`UPDATE access_request SET state = $3, decided_at = now(), decided_by = $4 WHERE scope_id = $1 AND id = $2`, [
        p.scopeId,
        p.requestId,
        state,
        actor.principalId,
      ])
      await q.query(
        `INSERT INTO audit_event (scope_id, actor_id, action, target_id, decision, request_id) VALUES ($1, $2, $3, $4, 'allowed', $5)`,
        [p.scopeId, actor.principalId, state === 'approved' ? 'access_request.approve' : 'access_request.decline', p.requestId, requestId],
      )
    }

    app.post<{ Params: R }>('/scopes/:scopeId/access-requests/:requestId/approve', async (req, reply) => {
      const actor = actorOf(req)
      const { role } = parse(Approve, req.body)
      const { scopeId, requestId } = req.params
      const out = await db.tx(async (q) => {
        await requireSharing(q, actor, scopeId)
        return once(q, actor, scopeId, 'approveAccess', req.headers['idempotency-key'], { requestId, role }, async () => {
          await lockTree(q, scopeId)
          const r = await waiting(q, req.params)
          const item = await liveEntry(q, scopeId, r.item_id, member(actor, 'editor'))
          await mayBeShared(q, item, null)
          const person = await q.query(`SELECT 1 FROM principal WHERE id = $1 AND status = 'active'`, [r.principal_id])
          if (!person.rowCount) throw notFound()
          const g = await giveAccess(q, { scopeId, itemId: item.id, versionId: null, principalId: r.principal_id, role, by: actor.principalId })
          await decide(q, actor, req.params, 'approved', req.id)
          await noteActivity(q, scopeId, actor.principalId, 'access.granted', item.id)
          return { status: 200, body: { accessId: g.id } }
        })
      })
      return reply.code(out.status).send(out.body)
    })

    app.post<{ Params: R }>('/scopes/:scopeId/access-requests/:requestId/decline', async (req, reply) => {
      const actor = actorOf(req)
      await db.tx(async (q) => {
        await requireSharing(q, actor, req.params.scopeId)
        await lockTree(q, req.params.scopeId)
        const r = await waiting(q, req.params)
        await roleForItem(q, req.params.scopeId, r.item_id, member(actor, 'editor'))
        await decide(q, actor, req.params, 'declined', req.id)
      })
      return reply.code(204).send()
    })
  }
