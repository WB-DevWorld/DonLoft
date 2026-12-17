import type { FastifyRequest } from 'fastify'
import { ApiError } from './errors.ts'

/**
 * Fixed-window request limits kept in memory (one API process). Each key gets `limit` requests
 * per `windowMs`; past that the request is refused with 429 and Retry-After. Old windows are
 * dropped as they expire, so memory stays proportional to active callers.
 */
export class RateLimiter {
  private hits = new Map<string, { count: number; resetAt: number }>()
  constructor(
    readonly limit: number,
    readonly windowMs: number,
    private now: () => number = Date.now,
  ) {}

  /** Count one request for `key`; returns seconds to wait when over the limit, otherwise 0. */
  take(key: string): number {
    if (this.limit <= 0) return 0
    const t = this.now()
    let h = this.hits.get(key)
    if (!h || h.resetAt <= t) {
      if (this.hits.size > 50_000) this.prune(t)
      h = { count: 0, resetAt: t + this.windowMs }
      this.hits.set(key, h)
    }
    h.count++
    return h.count > this.limit ? Math.max(1, Math.ceil((h.resetAt - t) / 1000)) : 0
  }

  prune(t = this.now()) {
    for (const [k, h] of this.hits) if (h.resetAt <= t) this.hits.delete(k)
  }
}

/** Refuse the request when `limiter` says the key is over its limit. */
export function enforce(limiter: RateLimiter, key: string) {
  const wait = limiter.take(key)
  if (wait > 0)
    throw new ApiError(429, 'rate_limited', 'Too many requests. Wait a moment and try again.', { 'Retry-After': String(wait) })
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
