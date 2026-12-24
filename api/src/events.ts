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
  'page.published',
  'page.withdrawn',
  'upload.aborted',
  'upload.expired',
  'upload.rejected',
  'upload.conflict',
  'upload.failed',
  'retention.changed',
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
