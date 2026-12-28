import type { Config } from './config.ts'
import type { Queryable } from './db.ts'
import { ApiError, badRequest } from './errors.ts'
import { TRANSFER_KINDS, type TransferKind } from './meter.ts'

export interface Month {
  /** Such as 2026-12. */
  month: string
  from: Date
  /** The end of the month, or now while it is running. */
  to: Date
  complete: boolean
}

/** A UTC calendar month that has begun. */
export function monthOf(value: string | undefined, now = new Date()): Month {
  const month = value ?? now.toISOString().slice(0, 7)
  if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) throw badRequest('invalid_month', 'Give the month as 2026-12.')
  const from = new Date(`${month}-01T00:00:00Z`)
  const end = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1))
  if (from > now) throw badRequest('invalid_month', 'This month has not begun.')
  return { month, from, to: end < now ? end : now, complete: end <= now }
}

export interface ScopeUsage {
  scopeId: string
  /** Bytes stored, averaged over every second of the month so far. */
  averageBytes: number
  addedBytes: number
  /** Stored when the month ended, or now. */
  endBytes: number
  transfers: { kind: TransferKind; bytes: number; requests: number }[]
  /** What DonLoft's makers made, by size profile (docs/29-media.md). */
  processing: { profile: string; jobs: number; outputMs: number; bytes: number }[]
}

/** Measured usage of one workspace, or of every workspace that had any. */
export async function usageIn(q: Queryable, m: Month, scopeId: string | null = null): Promise<ScopeUsage[]> {
  // The ledger has every change in stored bytes, so the average is exact, not sampled.
  const stored = await q.query<{ scope_id: string; average: number; added: number; stored: number }>(
    `SELECT scope_id,
       (sum(logical_delta * extract(epoch FROM $2::timestamptz - greatest(at, $1::timestamptz)))
         / greatest(extract(epoch FROM $2::timestamptz - $1::timestamptz), 1))::float8 AS average,
       coalesce(sum(logical_delta) FILTER (WHERE logical_delta > 0 AND at >= $1::timestamptz), 0)::bigint AS added,
       sum(logical_delta)::bigint AS stored
     FROM usage_entry
     WHERE at < $2::timestamptz AND logical_delta <> 0 AND ($3::uuid IS NULL OR scope_id = $3::uuid)
     GROUP BY scope_id`,
    [m.from.toISOString(), m.to.toISOString(), scopeId],
  )
  const sent = await q.query<{ scope_id: string; kind: TransferKind; bytes: number; requests: number }>(
    `SELECT scope_id, kind, sum(bytes)::bigint AS bytes, sum(requests)::bigint AS requests FROM usage_transfer
     WHERE day >= $1::date AND day < ($1::date + interval '1 month') AND ($2::uuid IS NULL OR scope_id = $2::uuid)
     GROUP BY scope_id, kind`,
    [`${m.month}-01`, scopeId],
  )
  const made = await q.query<{ scope_id: string; profile: string; jobs: number; output_ms: number; bytes: number }>(
    `SELECT scope_id, profile, sum(jobs)::bigint AS jobs, sum(output_ms)::bigint AS output_ms, sum(bytes)::bigint AS bytes FROM usage_processing
     WHERE day >= $1::date AND day < ($1::date + interval '1 month') AND ($2::uuid IS NULL OR scope_id = $2::uuid)
     GROUP BY scope_id, profile ORDER BY profile`,
    [`${m.month}-01`, scopeId],
  )
  const all = new Map<string, ScopeUsage>()
  const of = (id: string) => {
    let u = all.get(id)
    if (!u) all.set(id, (u = { scopeId: id, averageBytes: 0, addedBytes: 0, endBytes: 0, transfers: [], processing: [] }))
    return u
  }
  for (const r of stored.rows)
    Object.assign(of(r.scope_id), { averageBytes: Math.max(0, Math.round(r.average)), addedBytes: r.added, endBytes: r.stored })
  for (const r of made.rows)
    of(r.scope_id).processing.push({ profile: r.profile, jobs: Number(r.jobs), outputMs: Number(r.output_ms), bytes: Number(r.bytes) })
  for (const r of sent.rows) of(r.scope_id).transfers.push({ kind: r.kind, bytes: r.bytes, requests: r.requests })
  for (const u of all.values()) u.transfers.sort((a, b) => TRANSFER_KINDS.indexOf(a.kind) - TRANSFER_KINDS.indexOf(b.kind))
  return [...all.values()]
}

/** When this server began to count transfers. Stored bytes are known from the first upload. */
export const transfersSince = (q: Queryable) => countingSince(q, '0026_usage_plans_costs.sql')
/** When the migration that made room for a count ran here. */
export async function countingSince(q: Queryable, migration: string) {
  const r = await q.query<{ applied_at: Date | string }>('SELECT applied_at FROM schema_migration WHERE name = $1', [migration])
  return new Date(r.rows[0]!.applied_at)
}

/** The largest single file a workspace may add: its plan's limit, never above the server's. */
export async function uploadLimit(q: Queryable, config: Config, scopeId: string) {
  const r = await q.query<{ max: number | null }>(
    'SELECT p.max_upload_bytes AS max FROM quota q JOIN plan p ON p.id = q.plan_id WHERE q.scope_id = $1',
    [scopeId],
  )
  return Math.min(config.maxUploadBytes, r.rows[0]?.max ?? Infinity)
}
export async function checkUploadSize(q: Queryable, config: Config, scopeId: string, bytes: number) {
  const max = await uploadLimit(q, config, scopeId)
  if (bytes > max) throw new ApiError(413, 'too_large', `Files can be up to ${max} bytes.`)
}
