import type { Config } from './config.ts'
import type { Queryable } from './db.ts'
import { ApiError } from './errors.ts'

/**
 * The daily ceiling on what a workspace's links and public pages send to visitors who are not signed
 * in, so that one popular or attacked page cannot run up costs without
 * an end. It reads the measured traffic (src/meter.ts), which each copy of the API writes every ten
 * seconds, so a rush can pass the ceiling by what is sent in that time.
 */
export async function publicTrafficToday(q: Queryable, scopeId: string) {
  const r = await q.query<{ bytes: number }>(
    `SELECT coalesce(sum(bytes), 0)::bigint AS bytes FROM usage_transfer
     WHERE scope_id = $1 AND kind IN ('links', 'media') AND day = (now() AT TIME ZONE 'UTC')::date`,
    [scopeId],
  )
  return Number(r.rows[0]!.bytes)
}

/** The ceiling in bytes, 0 for none: what an operator chose (migration 0067), or else the server's setting. */
export async function publicDailyLimit(q: Queryable, config: Config) {
  const r = await q.query<{ daily_bytes: number }>('SELECT daily_bytes FROM public_limit')
  return r.rows[0] ? Number(r.rows[0].daily_bytes) : config.publicDailyBytes
}

export async function overTraffic(q: Queryable, config: Config, scopeId: string) {
  const limit = await publicDailyLimit(q, config)
  return limit > 0 && (await publicTrafficToday(q, scopeId)) >= limit
}

/** Refuse contents for a visitor once the workspace has reached the ceiling. It starts again at midnight UTC. */
export async function publicTraffic(q: Queryable, config: Config, scopeId: string) {
  if (!(await overTraffic(q, config, scopeId))) return
  const wait = Math.ceil((new Date().setUTCHours(24, 0, 0, 0) - Date.now()) / 1000)
  throw new ApiError(429, 'public_limit', 'This has been opened too often today. Try again tomorrow.', { 'Retry-After': String(wait) })
}
