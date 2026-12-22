import type { FastifyRequest } from 'fastify'
import type { Queryable } from './db.ts'
import { ApiError } from './errors.ts'

/** Refusals remembered at once per limiter; past this they are asked of the database again. */
const MAX_REFUSED = 10_000

/**
 * Fixed-window request limits counted in PostgreSQL, so every copy of the API shares one count.
 * Each key gets `limit` requests per `windowMs`; past that the request is refused with 429 and
 * Retry-After. A copy remembers whom it refused until their window ends, so a flood from one
 * caller does not reach the database.
 */
export class RateLimiter {
  private refused = new Map<string, number>()
  constructor(
    private db: Queryable,
    /** Keeps this limiter's keys apart from the others'. */
    readonly name: string,
    readonly limit: number,
    readonly windowMs: number,
  ) {}

  /** Count one request for `key`; returns seconds to wait when over the limit, otherwise 0. */
  async take(key: string): Promise<number> {
    if (this.limit <= 0) return 0
    // An address may come from a header; nothing real is this long.
    const k = `${this.name}:${key.slice(0, 200)}`
    const until = this.refused.get(k)
    if (until !== undefined) {
      const left = until - Date.now()
      if (left > 0) return Math.max(1, Math.ceil(left / 1000))
      this.refused.delete(k)
    }
    const r = await this.db.query<{ count: number; left_ms: number }>(
      `INSERT INTO rate_limit AS r (key, count, reset_at) VALUES ($1, 1, now() + $2::float8 * interval '1 millisecond')
       ON CONFLICT (key) DO UPDATE SET
         count = CASE WHEN r.reset_at <= now() THEN 1 ELSE r.count + 1 END,
         reset_at = CASE WHEN r.reset_at <= now() THEN EXCLUDED.reset_at ELSE r.reset_at END
       RETURNING count, (extract(epoch FROM reset_at - now()) * 1000)::float8 AS left_ms`,
      [k, this.windowMs],
    )
    const { count, left_ms: left } = r.rows[0]!
    if (count <= this.limit) return 0
    if (this.refused.size >= MAX_REFUSED) this.refused.clear()
    this.refused.set(k, Date.now() + left)
    return Math.max(1, Math.ceil(left / 1000))
  }
}

/** Refuse the request when `limiter` says the key is over its limit. */
export async function enforce(limiter: RateLimiter, key: string) {
  const wait = await limiter.take(key)
  if (wait > 0)
    throw new ApiError(429, 'rate_limited', 'Too many requests. Wait a moment and try again.', { 'Retry-After': String(wait) })
}

/** Drop counts whose window ended. */
export async function pruneRateLimits(q: Queryable) {
  return (await q.query(`DELETE FROM rate_limit WHERE reset_at <= now()`)).rowCount
}

/**
 * The caller's address. With DONLOFT_CLIENT_IP_HEADER (for example cf-connecting-ip) the API
 * reads that header, which is only safe when every request reaches the API through the proxy
 * that sets it. Otherwise it uses the connection's address.
 */
export function clientIp(req: FastifyRequest, header: string): string {
  const v = header ? req.headers[header] : undefined
  const first = (Array.isArray(v) ? v[0] : v)?.split(',')[0]?.trim()
  return first || req.ip
}
