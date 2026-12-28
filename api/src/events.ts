import type { Queryable } from './db.ts'

/**
 * Everything a connected app can be told about (docs/30-webhooks.md). Names are part of the public
 * contract: add new ones, never rename.
 */
export const EVENT_TYPES = [
  'entry.created',
  'entry.updated',
  'entry.trashed',
  'entry.restored',
  'entry.purged',
  'version.created',
  'version.restored',
  'version.available',
  'version.blocked',
  'version.removed',
  'grant.created',
  'grant.revoked',
  'review.created',
  'review.ended',
  'review.answered',
  'page.published',
  'page.withdrawn',
  'upload.aborted',
  'upload.expired',
  'upload.rejected',
  'upload.conflict',
  'upload.failed',
  'retention.changed',
  'handoff.created',
  'handoff.ended',
] as const
export type EventType = (typeof EVENT_TYPES)[number]

/**
 * Record an event in the caller's transaction, so it exists exactly when the change does. It
 * carries IDs only, never names or links: the receiver reads the item again with its own access.
 */
export async function emit(
  q: Queryable,
  scopeId: string,
  type: EventType,
  resourceId: string,
  payload: Record<string, unknown> = {},
) {
  await q.query(
    `INSERT INTO outbox (scope_id, resource_id, resource_revision, event_type, payload)
     VALUES ($1, $2::uuid, (SELECT revision FROM entry WHERE scope_id = $1 AND id = $2::uuid), $3, $4)`,
    [scopeId, resourceId, type, JSON.stringify(payload)],
  )
}

interface Message {
  event_type: string
  scope_id: string
  resource_id: string | null
  resource_revision: number | null
  payload: Record<string, unknown>
  created_at: Date
}
/** An event as receivers get it, the same in a webhook and in the event list. */
export const toMessage = (m: Message) => ({
  type: m.event_type,
  timestamp: new Date(m.created_at).toISOString(),
  data: {
    ...m.payload,
    scopeId: m.scope_id,
    ...(m.resource_id ? { resourceId: m.resource_id } : {}),
    ...(m.resource_revision ? { revision: m.resource_revision } : {}),
  },
})

/**
 * Stop apps from downloading files handed to them, and tell each app in its own scope. `which` is a
 * condition on file_handoff h. The app learns the handoff's ID, not whose file it was.
 */
export async function endHandoffs(q: Queryable, which: string, params: unknown[]) {
  await q.query(
    `WITH ended AS (
       UPDATE file_handoff h SET ended_at = now() WHERE h.ended_at IS NULL AND ${which} RETURNING h.app_scope_id, h.id
     ) INSERT INTO outbox (scope_id, resource_id, event_type) SELECT app_scope_id, id, 'handoff.ended' FROM ended`,
    params,
  )
}

const MAX_LISTED = 1000

/**
 * Trashing, restoring or purging a folder is one event. This names every item it covers, so an app
 * holding one file inside knows. Past the limit, complete is false and the app lists again.
 */
export const affected = (ids: string[]) => ({
  itemCount: ids.length,
  itemIds: ids.slice(0, MAX_LISTED),
  complete: ids.length <= MAX_LISTED,
})
