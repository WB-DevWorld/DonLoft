import type { Queryable } from './db.ts'
import { ApiError } from './errors.ts'

/**
 * Reserve bytes against a scope's allowance (docs/07 §3). Zero affected rows means no room.
 * Runs inside the caller's transaction together with the upload row and the ledger leg.
 */
export async function reserve(q: Queryable, scopeId: string, bytes: number, operationId: string) {
  const r = await q.query(
    `UPDATE quota SET reserved_bytes = reserved_bytes + $2, updated_at = now()
     WHERE scope_id = $1 AND $2::bigint >= 0 AND $2::bigint <= limit_bytes - committed_bytes - reserved_bytes
     RETURNING reserved_bytes`,
    [scopeId, bytes],
  )
  if (r.rowCount === 0) throw new ApiError(413, 'quota_exceeded', 'There is not enough storage left for this file.')
  await ledger(q, scopeId, 'reserve', operationId, 0, bytes)
}

/** Give back a reservation exactly once: the ledger's unique (operation, action) guards replays. */
export async function release(q: Queryable, scopeId: string, bytes: number, operationId: string) {
  if (!(await ledger(q, scopeId, 'release', operationId, 0, -bytes))) return
  await q.query(
    `UPDATE quota SET reserved_bytes = reserved_bytes - $2, updated_at = now() WHERE scope_id = $1`,
    [scopeId, bytes],
  )
}

/**
 * Convert a reservation into stored bytes. Content is charged once per file: only a retained
 * reference count going from zero to one adds storage. Repeating an operation changes nothing.
 */
export async function commit(
  q: Queryable,
  scopeId: string,
  fileId: string,
  contentId: string,
  bytes: number,
  reserved: number,
  operationId: string,
) {
  const ref = await q.query<{ ref_count: number }>(
    `INSERT INTO file_content_ref (scope_id, file_id, content_id, ref_count) VALUES ($1, $2, $3, 1)
     ON CONFLICT (scope_id, file_id, content_id) DO UPDATE SET ref_count = file_content_ref.ref_count + 1
     RETURNING ref_count`,
    [scopeId, fileId, contentId],
  )
  const charge = ref.rows[0]!.ref_count === 1 ? bytes : 0
  if (!(await ledger(q, scopeId, 'commit', operationId, charge, -reserved))) {
    // Already committed: take back the reference this replay just added.
    await q.query(
      `UPDATE file_content_ref SET ref_count = ref_count - 1 WHERE scope_id = $1 AND file_id = $2 AND content_id = $3`,
      [scopeId, fileId, contentId],
    )
    return
  }
  await q.query(
    `UPDATE quota SET reserved_bytes = reserved_bytes - $2, committed_bytes = committed_bytes + $3, updated_at = now()
     WHERE scope_id = $1`,
    [scopeId, reserved, charge],
  )
}

async function ledger(
  q: Queryable,
  scopeId: string,
  action: string,
  operationId: string,
  logical: number,
  reserved: number,
): Promise<boolean> {
  const r = await q.query(
    `INSERT INTO usage_entry (scope_id, action, operation_id, logical_delta, reserved_delta)
     VALUES ($1, $2, $3, $4, $5) ON CONFLICT (operation_id, action) DO NOTHING`,
    [scopeId, action, operationId, logical, reserved],
  )
  return r.rowCount === 1
}
