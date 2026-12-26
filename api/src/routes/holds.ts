import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { actorOf, parse, type Deps } from '../app.ts'
import { requireRole, type Actor } from '../auth.ts'
import type { Queryable } from '../db.ts'
import { member, roleForItem } from '../departments.ts'
import { ApiError, notFound } from '../errors.ts'
import { moveHold, placeHold, releaseHold, type HoldRow } from '../holds.ts'
import { once } from '../idempotency.ts'

/*
 * Holds for connected apps, on files in their own storage (docs/32-evidence.md). People cannot place
 * them: an app decides what is evidence, by its own rules. DonLoft's operators have routes of their
 * own in routes/operator.ts.
 */

const Reason = z.string().trim().min(1).max(500)
const Common = { reason: Reason, reference: z.string().trim().min(1).max(200).optional() }
const Until = z.iso.datetime({ offset: true }).transform((s) => new Date(s))
export const HoldBody = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('retention'), until: Until, mode: z.enum(['governance', 'compliance']).default('governance'), ...Common }).strict(),
  z.object({ kind: z.literal('legal_hold'), ...Common }).strict(),
])
export const ReleaseBody = z.object({ reason: Reason }).strict()
const MoveBody = z.object({ until: Until }).strict()

const iso = (d: Date | string) => new Date(d).toISOString()
/** What anyone in the workspace may know. Why DonLoft itself holds a file is told by a person, not here. */
export const toHold = (h: HoldRow, full = h.placed_as === 'app') => ({
  id: h.id,
  fileId: h.file_id,
  kind: h.kind,
  placedBy: h.placed_as,
  placedAt: iso(h.placed_at),
  ...(h.mode ? { mode: h.mode } : {}),
  ...(h.retain_until ? { until: iso(h.retain_until) } : {}),
  ...(full ? { reason: h.reason, ...(h.reference ? { reference: h.reference } : {}) } : {}),
  ...(h.released_at ? { endedAt: iso(h.released_at) } : {}),
  ...(full && h.release_reason ? { endReason: h.release_reason } : {}),
})
export const isId = (s: string) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(s)

async function requireApp(q: Queryable, actor: Actor, scopeId: string) {
  await requireRole(q, actor, scopeId, 'editor')
  if (!actor.app) throw new ApiError(403, 'apps_only', 'Only the app that keeps its files here can do this.')
}

export const holdRoutes =
  ({ db }: Deps): FastifyPluginAsync =>
  async (app) => {
    type Item = { scopeId: string; itemId: string }
    type Hold = { scopeId: string; holdId: string }

    app.get<{ Params: Item }>('/scopes/:scopeId/items/:itemId/holds', async (req) => {
      const actor = actorOf(req)
      const { scopeId, itemId } = req.params
      return db.tx(async (q) => {
        await requireRole(q, actor, scopeId, 'viewer')
        if (!isId(itemId)) throw notFound()
        await roleForItem(q, scopeId, itemId, member(actor, 'viewer'))
        const file = await q.query(`SELECT 1 FROM entry WHERE scope_id = $1 AND id = $2 AND state <> 'purged'`, [scopeId, itemId])
        if (!file.rowCount) throw notFound()
        const r = await q.query<HoldRow>(
          `SELECT * FROM file_hold WHERE scope_id = $1 AND file_id = $2 ORDER BY placed_at DESC, id LIMIT 200`,
          [scopeId, itemId],
        )
        return { items: r.rows.map((h) => toHold(h)) }
      })
    })

    app.post<{ Params: Item }>('/scopes/:scopeId/items/:itemId/holds', async (req, reply) => {
      const actor = actorOf(req)
      const { scopeId, itemId } = req.params
      const body = parse(HoldBody, req.body)
      const out = await db.tx(async (q) => {
        await requireApp(q, actor, scopeId)
        if (!isId(itemId)) throw notFound()
        return once(q, actor, scopeId, 'placeHold', req.headers['idempotency-key'], { itemId, ...body }, async () => ({
          status: 201,
          body: toHold(await placeHold(q, { scopeId, fileId: itemId, ...body, actorId: actor.principalId, as: 'app' })),
        }))
      })
      return reply.code(out.status).send(out.body)
    })

    app.patch<{ Params: Hold }>('/scopes/:scopeId/holds/:holdId', async (req) => {
      const actor = actorOf(req)
      const { scopeId, holdId } = req.params
      const { until } = parse(MoveBody, req.body)
      return db.tx(async (q) => {
        await requireApp(q, actor, scopeId)
        if (!isId(holdId)) throw notFound()
        return toHold(await moveHold(q, scopeId, holdId, until, actor.principalId, 'app'))
      })
    })

    app.post<{ Params: Hold }>('/scopes/:scopeId/holds/:holdId/release', async (req) => {
      const actor = actorOf(req)
      const { scopeId, holdId } = req.params
      const { reason } = parse(ReleaseBody, req.body)
      return db.tx(async (q) => {
        await requireApp(q, actor, scopeId)
        if (!isId(holdId)) throw notFound()
        return toHold(await releaseHold(q, scopeId, holdId, actor.principalId, reason, 'app'))
      })
    })
  }
