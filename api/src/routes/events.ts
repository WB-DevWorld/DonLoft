import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { actorOf, parse, type Deps } from '../app.ts'
import { requireRole } from '../auth.ts'
import { decodeCursor, encodeCursor } from '../entries.ts'
import { ApiError, badRequest } from '../errors.ts'
import { toMessage } from '../events.ts'

/** The events webhooks send, as a list to read from a saved position (docs/30-webhooks.md). */
const Query = z
  .object({
    cursor: z.string().min(1).max(500).optional(),
    from: z.literal('end').optional(),
    limit: z.coerce.number().int().min(1).max(200).default(100),
  })
  .refine((q) => !(q.cursor && q.from), 'Send cursor or from, not both.')
/** The place reached, and the event there, which shows whether this is still the same list. */
const Place = z.tuple([z.number().int().min(0), z.uuid().nullable()])
type Place = z.infer<typeof Place>

const gone = () =>
  new ApiError(410, 'events_gone', 'Events after this position are no longer kept. List the files again and start from the end.')

export const eventRoutes =
  ({ db }: Deps): FastifyPluginAsync =>
  async (app) => {
    app.get<{ Params: { scopeId: string }; Querystring: Record<string, string> }>('/scopes/:scopeId/events', async (req) => {
      const actor = actorOf(req)
      const p = parse(Query, req.query)
      const { scopeId } = req.params
      const given = decodeCursor(p.cursor)
      const place = given && Place.safeParse(given)
      if (place && !place.success) throw badRequest('invalid_cursor', 'This position is not valid.')
      return db.tx(async (q) => {
        await requireRole(q, actor, scopeId, actor.app ? 'viewer' : 'owner')
        const prunedTo = async () =>
          (await q.query<{ pruned_to: number }>('SELECT pruned_to FROM event_feed WHERE scope_id = $1', [scopeId])).rows[0]?.pruned_to ?? 0
        if (p.from) {
          const last = await q.query<{ position: number; id: string }>(
            'SELECT position, id FROM outbox WHERE scope_id = $1 AND position IS NOT NULL ORDER BY position DESC LIMIT 1',
            [scopeId],
          )
          const at = last.rows[0]
          return { items: [], cursor: encodeCursor(at ? [at.position, at.id] : [await prunedTo(), null]), more: false }
        }
        // Without a position, from the oldest event still kept.
        const [position, eventId]: Place = place ? place.data : [await prunedTo(), null]
        const r = await q.query<Parameters<typeof toMessage>[0] & { id: string; position: number }>(
          `SELECT id, position, scope_id, event_type, resource_id, resource_revision, payload, created_at FROM outbox
           WHERE scope_id = $1 AND position > $2 ORDER BY position LIMIT $3`,
          [scopeId, position, p.limit + 1],
        )
        // Asked after reading, so events dropped meanwhile are noticed too.
        const dropped = await prunedTo()
        if (position < dropped) throw gone()
        if (eventId && position > dropped) {
          // After a restore from a backup, positions are given out again for other events.
          const same = await q.query('SELECT 1 FROM outbox WHERE scope_id = $1 AND position = $2 AND id = $3', [scopeId, position, eventId])
          if (!same.rowCount) throw gone()
        }
        const rows = r.rows.slice(0, p.limit)
        const last = rows.at(-1)
        return {
          items: rows.map((e) => ({ id: e.id, ...toMessage(e) })),
          cursor: encodeCursor(last ? [last.position, last.id] : [position, eventId]),
          more: r.rows.length > p.limit,
        }
      })
    })
  }
