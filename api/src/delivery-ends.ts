import type { Queryable } from './db.ts'

/**
 * How deliveries end by themselves, and which files are in one (docs/35-deliveries.md). Apart from src/deliveries.ts, and importing
 * nothing that runs, because files at the bottom of the import order need it: a cycle there stops the
 * API from starting.
 */

/** End deliveries that have nothing left in them. */
const endEmpty = (q: Queryable, scopeId: string) =>
  q.query(
    `UPDATE delivery d SET revoked_at = now() WHERE d.scope_id = $1 AND d.revoked_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM delivery_item i WHERE i.scope_id = d.scope_id AND i.delivery_id = d.id AND i.removed_at IS NULL)`,
    [scopeId],
  )

/** Take files out of every delivery for good, as they go to Trash or are marked as sensitive. */
export async function dropFromDeliveries(q: Queryable, scopeId: string, fileIds: string[]) {
  const r = await q.query('UPDATE delivery_item SET removed_at = now() WHERE scope_id = $1 AND file_id = ANY($2::uuid[]) AND removed_at IS NULL', [
    scopeId,
    fileIds,
  ])
  if (r.rowCount) await endEmpty(q, scopeId)
  // A picture that leaves is no longer the logo of a client page either.
  await q.query('UPDATE client_page SET logo_file_id = NULL, logo_version_id = NULL WHERE scope_id = $1 AND logo_file_id = ANY($2::uuid[])', [scopeId, fileIds])
}

/** People lost their place: end what they sent, or only take out the files of one department. */
export async function endDeliveriesOf(q: Queryable, scopeId: string, people: string[], departmentId: string | null) {
  if (!departmentId) {
    await q.query('UPDATE delivery SET revoked_at = now() WHERE scope_id = $1 AND created_by = ANY($2::uuid[]) AND revoked_at IS NULL', [scopeId, people])
    // They still know the address of the client pages they made, which would go on showing new things.
    await q.query('UPDATE client_page SET revoked_at = now() WHERE scope_id = $1 AND created_by = ANY($2::uuid[]) AND revoked_at IS NULL', [scopeId, people])
    return
  }
  const r = await q.query(
    `UPDATE delivery_item i SET removed_at = now() FROM delivery d, entry e
     WHERE i.scope_id = $1 AND i.removed_at IS NULL AND d.scope_id = $1 AND d.id = i.delivery_id AND d.created_by = ANY($2::uuid[])
       AND e.scope_id = $1 AND e.id = i.file_id AND e.department_id = $3`,
    [scopeId, people, departmentId],
  )
  if (r.rowCount) await endEmpty(q, scopeId)
}

/** How many live client pages show each of these files as their logo, for those on at least one. */
export async function logosOf(q: Queryable, scopeId: string, fileIds: string[]) {
  if (!fileIds.length) return new Map<string, number>()
  const r = await q.query<{ file_id: string; n: number }>(
    `SELECT p.logo_file_id AS file_id, count(*)::int AS n FROM client_page p
     WHERE p.scope_id = $1 AND p.logo_file_id = ANY($2::uuid[]) AND p.revoked_at IS NULL AND p.expires_at > now()
     GROUP BY p.logo_file_id`,
    [scopeId, fileIds],
  )
  return new Map(r.rows.map((x) => [x.file_id, x.n]))
}

/** How many live deliveries hold each of these files, for those in at least one. */
export async function deliveriesHolding(q: Queryable, scopeId: string, fileIds: string[]) {
  if (!fileIds.length) return new Map<string, number>()
  const r = await q.query<{ file_id: string; n: number }>(
    `SELECT i.file_id, count(*)::int AS n FROM delivery_item i JOIN delivery d ON d.scope_id = i.scope_id AND d.id = i.delivery_id
     WHERE i.scope_id = $1 AND i.file_id = ANY($2::uuid[]) AND i.removed_at IS NULL AND d.revoked_at IS NULL AND d.expires_at > now()
     GROUP BY i.file_id`,
    [scopeId, fileIds],
  )
  return new Map(r.rows.map((x) => [x.file_id, x.n]))
}
