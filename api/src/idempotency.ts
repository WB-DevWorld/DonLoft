import { createHash } from 'node:crypto'
import type { Actor } from './auth.ts'
import type { Queryable } from './db.ts'
import { badRequest, conflict } from './errors.ts'

export interface Outcome {
  status: number
  body: unknown
}

/**
 * Run a command at most once per (scope, actor, operation, Idempotency-Key). The receipt is
 * written in the caller's transaction, so a failed command leaves no receipt and can be retried,
 * and a concurrent duplicate waits on the key, then replays the stored outcome.
 */
export async function once(
  q: Queryable,
  actor: Actor,
  scopeId: string,
  operation: string,
  key: unknown,
  request: unknown,
  run: () => Promise<Outcome>,
): Promise<Outcome> {
  if (typeof key !== 'string' || key.length < 1 || key.length > 128)
    throw badRequest('idempotency_key_required', 'Send an Idempotency-Key header of 1–128 characters.')
  const digest = createHash('sha256').update(JSON.stringify(request ?? null)).digest()
  const claim = await q.query(
    `INSERT INTO command_receipt (scope_id, principal_id, operation, idempotency_key, request_digest, expires_at)
     VALUES ($1, $2, $3, $4, $5, now() + interval '24 hours') ON CONFLICT DO NOTHING`,
    [scopeId, actor.principalId, operation, key, digest],
  )
  if (claim.rowCount === 0) {
    const prior = await q.query<{ request_digest: Uint8Array; status_code: number; response: unknown }>(
      `SELECT request_digest, status_code, response FROM command_receipt
       WHERE scope_id = $1 AND principal_id = $2 AND operation = $3 AND idempotency_key = $4`,
      [scopeId, actor.principalId, operation, key],
    )
    const row = prior.rows[0]!
    if (!Buffer.from(row.request_digest).equals(digest))
      throw conflict('idempotency_key_reused', 'This Idempotency-Key was already used for a different request.')
    return { status: row.status_code, body: row.response }
  }
  const out = await run()
  await q.query(
    `UPDATE command_receipt SET status_code = $5, response = $6
     WHERE scope_id = $1 AND principal_id = $2 AND operation = $3 AND idempotency_key = $4`,
    [scopeId, actor.principalId, operation, key, out.status, JSON.stringify(out.body ?? null)],
  )
  return out
}

/** Delete expired receipts, a batch at a time. Run on a timer; safe on several servers at once. */
export async function pruneReceipts(q: Queryable, now = new Date(), batch = 5000) {
  const r = await q.query(
    `DELETE FROM command_receipt WHERE ctid IN (
       SELECT ctid FROM command_receipt WHERE expires_at < $1 LIMIT $2)`,
    [now, batch],
  )
  return r.rowCount ?? 0
}
