import { createHmac, randomBytes } from 'node:crypto'
import { lookup as dnsLookup, type LookupAddress } from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import { BlockList, isIP, type LookupFunction } from 'node:net'
import type { Db, Queryable } from './db.ts'
import { badRequest } from './errors.ts'
import { toMessage } from './events.ts'

/**
 * The outbox relay (docs/30-webhooks.md): queue each committed event once per endpoint, send it
 * signed, and retry until the receiver answers 2xx. Delivery is at least once and may be out of
 * order. Messages follow the Standard Webhooks headers, so receivers can use its libraries.
 */

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
/** Wait before each retry; about three days in all, then the delivery is given up. */
export const RETRY_AFTER_MS = [
  5 * SECOND,
  5 * MINUTE,
  30 * MINUTE,
  2 * HOUR,
  5 * HOUR,
  10 * HOUR,
  14 * HOUR,
  20 * HOUR,
  24 * HOUR,
]
export const MAX_ATTEMPTS = RETRY_AFTER_MS.length + 1
const TIMEOUT_MS = 15_000
/** Longer than any attempt, so a delivery is retried only when its worker really stopped. */
export const LEASE = '2 minutes'
const BATCH = 40
const PER_ENDPOINT = 5
export const EVENT_RETENTION_DAYS = 30

// ---- Signing

export const newSecret = () => `whsec_${randomBytes(32).toString('base64')}`

/** One Standard Webhooks v1 signature: HMAC-SHA256 over "id.timestamp.body". */
export function sign(secret: string, id: string, timestamp: number, body: string) {
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64')
  return `v1,${createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64')}`
}

// ---- Where a webhook may go

// DonLoft makes these requests from inside its own network, so an address someone else chose must
// never reach a private service there. IPv4: everything but the special-purpose ranges. IPv6: only
// global unicast, minus the ranges that embed or tunnel other addresses.
const special4 = new BlockList()
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const)
  special4.addSubnet(net, bits, 'ipv4')
const global6 = new BlockList()
global6.addSubnet('2000::', 3, 'ipv6')
const special6 = new BlockList()
for (const [net, bits] of [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
] as const)
  special6.addSubnet(net, bits, 'ipv6')

export function isPublicAddress(address: string): boolean {
  const family = isIP(address)
  if (family === 4) return !special4.check(address, 'ipv4')
  if (family === 6) return global6.check(address, 'ipv6') && !special6.check(address, 'ipv6')
  return false
}

const bareHost = (u: URL) => u.hostname.replace(/^\[|\]$/g, '')

/** Check a webhook address when it is saved. What its name resolves to is checked on every send. */
export function checkWebhookUrl(value: string, allowLocal = false): string {
  let u: URL
  try {
    u = new URL(value)
  } catch {
    throw badRequest('invalid_url', 'Enter a full web address, such as https://example.com/webhooks.')
  }
  if (u.username || u.password) throw badRequest('invalid_url', 'Leave sign-in details out of the address. Check the signature instead.')
  u.hash = ''
  if (u.href.length > 2048) throw badRequest('invalid_url', 'This address is too long.')
  if (allowLocal && (u.protocol === 'http:' || u.protocol === 'https:')) return u.href
  if (u.protocol !== 'https:') throw badRequest('invalid_url', 'The address must start with https://.')
  if (u.port) throw badRequest('invalid_url', 'The address must use the standard HTTPS port, 443.')
  const host = bareHost(u).replace(/\.$/, '')
  if (isIP(host) ? !isPublicAddress(host) : !host.includes('.') || /\.(localhost|local|internal|home\.arpa)$/i.test(host))
    throw badRequest('invalid_url', 'The address must be reachable from the public internet.')
  return u.href
}

export class BlockedAddress extends Error {}

/**
 * Resolve a name and refuse it if any answer is private. The connection uses these same answers,
 * so a name cannot pass the check and then point somewhere else.
 */
export const publicLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (err, found) => {
    const list = (found ?? []) as LookupAddress[]
    if (err) return callback(err, '', 0)
    if (!list.length || list.some((a) => !isPublicAddress(a.address))) return callback(new BlockedAddress(), '', 0)
    if (options.all) return callback(null, list)
    callback(null, list[0]!.address, list[0]!.family)
  })
}

interface Attempt {
  ok: boolean
  status: number | null
  error: string | null
  /** The receiver asked for this wait, in ms. */
  retryAfter: number
}

/** POST once. Never follows redirects, never keeps the answer's body. */
export function post(
  url: string,
  headers: Record<string, string>,
  body: string,
  opts: { allowLocal?: boolean; timeoutMs?: number } = {},
): Promise<Attempt> {
  return new Promise((resolve) => {
    const fail = (error: string) => resolve({ ok: false, status: null, error, retryAfter: 0 })
    const u = new URL(url)
    const host = bareHost(u)
    // The lookup below is skipped for literal addresses, so check those here.
    if (!opts.allowLocal && (u.protocol !== 'https:' || (isIP(host) && !isPublicAddress(host)))) return fail('blocked_address')
    const signal = AbortSignal.timeout(opts.timeoutMs ?? TIMEOUT_MS)
    const req = (u.protocol === 'https:' ? https : http).request(
      u,
      {
        method: 'POST',
        agent: false,
        signal,
        headers: { ...headers, 'Content-Length': String(Buffer.byteLength(body)) },
        ...(opts.allowLocal ? {} : { lookup: publicLookup }),
      },
      (res) => {
        const status = res.statusCode ?? 0
        const ok = status >= 200 && status < 300
        const wait = Number(res.headers['retry-after'])
        resolve({
          ok,
          status,
          error: ok ? null : status >= 300 && status < 400 ? 'redirect' : 'http_error',
          retryAfter: Number.isFinite(wait) && wait > 0 ? wait * SECOND : 0,
        })
        // The status is the whole answer.
        res.on('error', () => {})
        res.destroy()
      },
    )
    req.on('error', (e: NodeJS.ErrnoException) => {
      if (e instanceof BlockedAddress) fail('blocked_address')
      else if (signal.aborted) fail('timeout')
      else if (e.code === 'ENOTFOUND' || e.code === 'EAI_AGAIN') fail('unknown_host')
      else if (/CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO/.test(e.code ?? '')) fail('tls_error')
      else fail('connection_failed')
    })
    req.end(body)
  })
}

// ---- The relay

/**
 * Queue committed events for the endpoints that existed when they happened, once each, and give each
 * its place in the event list. One relay at a time: places then become visible in order, so a reader
 * never passes one that appears later.
 */
export async function dispatchEvents(db: Db, limit = 500) {
  return db.tx(async (q) => {
    await q.query(`SELECT pg_advisory_xact_lock(hashtextextended('donloft.events.' || current_schema(), 0))`)
    const due = await q.query<{ id: string }>(
      `SELECT id FROM outbox WHERE delivered_at IS NULL ORDER BY created_at, id LIMIT $1 FOR UPDATE SKIP LOCKED`,
      [limit],
    )
    if (!due.rows.length) return 0
    const ids = due.rows.map((r) => r.id)
    // Paused and disabled endpoints are queued for too, so switching one back on loses nothing.
    await q.query(
      `INSERT INTO webhook_delivery (scope_id, endpoint_id, event_id)
       SELECT w.scope_id, w.id, o.id FROM outbox o
       JOIN webhook_endpoint w ON w.scope_id = o.scope_id AND w.created_at <= o.created_at
         AND (w.events = '{}' OR o.event_type = ANY(w.events))
       WHERE o.id = ANY($1::uuid[])
       ON CONFLICT DO NOTHING`,
      [ids],
    )
    await q.query(
      `UPDATE outbox o SET delivered_at = now(), position = n.position FROM (
         SELECT id, nextval('outbox_position') AS position FROM (
           SELECT id FROM outbox WHERE id = ANY($1::uuid[]) ORDER BY created_at, id) s) n
       WHERE o.id = n.id`,
      [ids],
    )
    return ids.length
  })
}

interface Claimed {
  scope_id: string
  endpoint_id: string
  event_id: string
  attempts: number
}
interface Message {
  url: string
  secret: string
  previous_secret: string | null
  event_type: string
  resource_id: string | null
  resource_revision: number | null
  payload: Record<string, unknown>
  created_at: Date
}

/**
 * Claim due deliveries. A healthy endpoint gets a few at once and a failing one gets one, so a
 * broken receiver cannot hold up the others.
 */
async function claim(q: Queryable) {
  const r = await q.query<Claimed>(
    `WITH due AS (
       SELECT x.scope_id, x.endpoint_id, x.event_id, w.failures,
         row_number() OVER (PARTITION BY x.scope_id, x.endpoint_id ORDER BY x.next_attempt_at, x.created_at) AS n
       FROM webhook_delivery x
       JOIN webhook_endpoint w ON w.scope_id = x.scope_id AND w.id = x.endpoint_id AND w.state = 'active'
       JOIN storage_scope s ON s.id = x.scope_id AND s.state = 'active'
       WHERE x.state = 'pending' AND x.next_attempt_at <= now()
       ORDER BY n LIMIT $1
     ), mine AS (
       SELECT d.scope_id, d.endpoint_id, d.event_id FROM webhook_delivery d
       JOIN due ON d.scope_id = due.scope_id AND d.endpoint_id = due.endpoint_id AND d.event_id = due.event_id
       WHERE due.n <= CASE WHEN due.failures > 0 THEN 1 ELSE $2::int END
         -- Checked again on the locked row, so two copies never take the same delivery; rows
         -- another copy is taking are skipped, so the two never wait on each other.
         AND d.state = 'pending' AND d.next_attempt_at <= now()
       FOR UPDATE OF d SKIP LOCKED
     )
     UPDATE webhook_delivery d
     SET attempts = d.attempts + 1, last_attempt_at = now(), next_attempt_at = now() + interval '${LEASE}'
     FROM mine
     WHERE d.scope_id = mine.scope_id AND d.endpoint_id = mine.endpoint_id AND d.event_id = mine.event_id
     RETURNING d.scope_id, d.endpoint_id, d.event_id, d.attempts`,
    [BATCH, PER_ENDPOINT],
  )
  return r.rows
}

async function deliver(db: Db, d: Claimed, allowLocal: boolean): Promise<boolean> {
  const key = [d.scope_id, d.endpoint_id, d.event_id]
  const r = await db.query<Message>(
    `SELECT w.url, w.secret, CASE WHEN w.previous_secret_until > now() THEN w.previous_secret END AS previous_secret,
       o.event_type, o.resource_id, o.resource_revision, o.payload, o.created_at
     FROM webhook_endpoint w JOIN outbox o ON o.id = $3 AND o.scope_id = w.scope_id
     WHERE w.scope_id = $1 AND w.id = $2`,
    key,
  )
  const m = r.rows[0]
  // The endpoint was removed since; its deliveries went with it.
  if (!m) return false
  const body = JSON.stringify(toMessage({ ...m, scope_id: d.scope_id }))
  const at = Math.floor(Date.now() / SECOND)
  const secrets = [m.secret, ...(m.previous_secret ? [m.previous_secret] : [])]
  const a = await post(
    m.url,
    {
      'Content-Type': 'application/json',
      'User-Agent': 'DonLoft-Webhooks/1',
      // The same on every retry, so a receiver can ignore one it already handled.
      'webhook-id': d.event_id,
      'webhook-timestamp': String(at),
      'webhook-signature': secrets.map((s) => sign(s, d.event_id, at, body)).join(' '),
    },
    body,
    { allowLocal },
  )
  await settle(db, d, a)
  return a.ok
}

async function settle(db: Db, d: Claimed, a: Attempt) {
  const key = [d.scope_id, d.endpoint_id, d.event_id]
  const gone = a.status === 410
  const last = !a.ok && (gone || d.attempts >= MAX_ATTEMPTS)
  const planned = RETRY_AFTER_MS[Math.min(d.attempts, RETRY_AFTER_MS.length) - 1]!
  // Up to a fifth longer, so failures from one outage do not all come back together.
  const wait = Math.max(planned * (1 + Math.random() / 5), Math.min(a.retryAfter, 24 * HOUR))
  await db.tx(async (q) => {
    // Endpoint first, then delivery: removing an endpoint locks them in that order.
    await q.query(`SELECT 1 FROM webhook_endpoint WHERE scope_id = $1 AND id = $2 FOR UPDATE`, key.slice(0, 2))
    // attempts identifies this try: if the lease ran out and another worker took over, leave it.
    const mine = await q.query<{ created_at: Date }>(
      `UPDATE webhook_delivery SET state = $5, last_status = $6, last_error = $7,
         delivered_at = CASE WHEN $5 = 'delivered' THEN now() END,
         next_attempt_at = now() + $8::float8 * interval '1 millisecond'
       WHERE scope_id = $1 AND endpoint_id = $2 AND event_id = $3 AND attempts = $4 AND state = 'pending'
       RETURNING created_at`,
      [...key, d.attempts, a.ok ? 'delivered' : last ? 'failed' : 'pending', a.status, a.error, wait],
    )
    if (!mine.rows[0]) return
    if (a.ok)
      await q.query(`UPDATE webhook_endpoint SET failures = 0, last_success_at = now() WHERE scope_id = $1 AND id = $2`, key.slice(0, 2))
    else
      // Stop calling a receiver that asked us to, or that took nothing for the whole retry period.
      await q.query(
        `UPDATE webhook_endpoint SET failures = failures + 1,
           state = CASE WHEN state = 'active' AND $3::text IS NOT NULL THEN 'disabled' ELSE state END,
           disabled_reason = CASE WHEN state = 'active' AND $3::text IS NOT NULL THEN $3::text ELSE disabled_reason END
         WHERE scope_id = $1 AND id = $2`,
        [d.scope_id, d.endpoint_id, gone ? 'gone' : last && !(await succeededSince(q, d, mine.rows[0].created_at)) ? 'failing' : null],
      )
  })
}

async function succeededSince(q: Queryable, d: Claimed, since: Date) {
  const r = await q.query(`SELECT 1 FROM webhook_endpoint WHERE scope_id = $1 AND id = $2 AND last_success_at >= $3`, [
    d.scope_id,
    d.endpoint_id,
    since,
  ])
  return r.rowCount > 0
}

/** Requests open at once in this process. */
const MAX_IN_FLIGHT = 200
const ROUND_MS = 4 * SECOND
let inFlight = 0

/**
 * Queue and send everything due. Run on a timer; safe on several servers at once, and safe to
 * start again while an earlier run still waits: a slow receiver then delays only itself.
 */
export async function relayWebhooks(db: Db, opts: { allowLocal?: boolean } = {}) {
  const started = Date.now()
  let delivered = 0
  let failed = 0
  // Keep going while receivers answer quickly; otherwise the next tick carries on.
  while (Date.now() - started < ROUND_MS && inFlight < MAX_IN_FLIGHT) {
    const queued = await dispatchEvents(db)
    const due = await claim(db)
    if (!queued && !due.length) break
    inFlight += due.length
    const sent = await Promise.allSettled(
      due.map((d) => deliver(db, d, opts.allowLocal ?? false).finally(() => inFlight--)),
    )
    for (const s of sent) if (s.status === 'fulfilled' && s.value) delivered++
      else failed++
  }
  return { delivered, failed }
}

/** Drop events, and with them their delivery records, once they are past keeping, and note how far. */
export async function pruneEvents(q: Queryable, batch = 5000) {
  const r = await q.query<{ n: number }>(
    `WITH gone AS (
       DELETE FROM outbox WHERE id IN (
         SELECT id FROM outbox WHERE delivered_at < now() - interval '${EVENT_RETENTION_DAYS} days' ORDER BY delivered_at, position LIMIT $1)
       RETURNING scope_id, position
     ), noted AS (
       INSERT INTO event_feed AS f (scope_id, pruned_to)
       SELECT scope_id, max(position) FROM gone WHERE position IS NOT NULL GROUP BY scope_id
       ON CONFLICT (scope_id) DO UPDATE SET pruned_to = greatest(f.pruned_to, EXCLUDED.pruned_to)
     ) SELECT count(*)::int AS n FROM gone`,
    [batch],
  )
  return r.rows[0]!.n
}
