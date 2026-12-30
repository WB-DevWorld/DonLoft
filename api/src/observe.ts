import type { FastifyInstance, FastifyRequest, FastifyServerOptions } from 'fastify'
import { LogController } from 'fastify'
import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from '@prometheus-io/client'
import type { Db } from './db.ts'

/*
 * Request logs and metrics (docs/ops/monitoring.md). Both name a request by its route pattern
 * (/v1/links/:token), never its address, and error text is cleaned first: no file names, email
 * addresses, session values, share-link tokens or signed storage addresses.
 */

/** Cut out of free text whatever could identify a person or file, or open something. */
export function scrub(text: string, keepQuoted = false): string {
  const s = text
    // Keep which server it was; the user part, path and query can hold secrets.
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)(?:[^\s/@"']*@)?([^\s/?#"'<>]*)[^\s"'<>]*/gi, (all, scheme: string, host: string) =>
      all === scheme + host ? all : `${scheme}${host}/[cut]`,
    )
    .replace(/[^\s@"'<>()]+@[^\s@"'<>()]+/g, '[email]')
    // Tokens, digests and IDs: long runs with a digit, or mixing upper and lower case.
    .replace(/[\w-]{20,}/g, (w) => (/\d/.test(w) || (/[a-z]/.test(w) && /[A-Z]/.test(w)) ? '[id]' : w))
  // Quoted values are where errors repeat what they were given, such as a file name. A value may
  // hold the quote character itself, so cut from the first quote to the last.
  return keepQuoted ? s : s.replace(/"[^]*"|(?<!\w)'[^]*'|`[^]*`/g, '[value]')
}

/** The parts of an error that help to find it. Everything else (such as pg's `detail`) is dropped. */
function describeError(e: unknown, depth = 0): unknown {
  if (typeof e === 'string') return scrub(e)
  if (!(e instanceof Error)) return '[not an error]'
  const x = e as Error & Record<string, unknown> & { $metadata?: { httpStatusCode?: number } }
  const text = (k: string) => (typeof x[k] === 'string' ? { [k]: scrub(x[k]) } : {})
  // The stack starts with the message; keep only the frames after it.
  const stack = x.stack ?? ''
  const at = stack.indexOf(x.message)
  const frames = stack.slice(at < 0 ? 0 : at + x.message.length).split('\n')
  const status = x.$metadata?.httpStatusCode
  return {
    type: x.name,
    message: errorMessage(x),
    ...text('code'),
    ...text('table'),
    ...text('column'),
    ...text('constraint'),
    ...(status ? { status } : {}),
    stack: frames.filter((l) => /^\s+at /.test(l)).join('\n'),
    ...(x.cause && depth < 3 ? { cause: describeError(x.cause, depth + 1) } : {}),
  }
}

/** PostgreSQL's class 42 (missing table or column) quotes only our own schema and SQL. */
function errorMessage(e: Error) {
  const code = (e as { code?: unknown }).code
  return scrub(e.message, typeof code === 'string' && /^42[0-9A-Z]{3}$/.test(code))
}

const routeOf = (req: FastifyRequest) => (req.is404 ? 'unmatched' : (req.routeOptions.url ?? 'unmatched'))

/** Fastify's own lines, without the two per request that carry the address. */
class QuietLog extends LogController {
  override incomingRequest() {}
  override requestCompleted() {}
  override routeNotFound() {}
  override headersAlreadySent(_e: Error, req: FastifyRequest) {
    req.log.warn({ req }, 'reply was already sent')
  }
}

export function createMetrics() {
  const registry = new Registry()
  const registers = [registry]
  return {
    registry,
    requests: new Counter({
      name: 'donloft_http_requests_total',
      help: 'Requests answered, by route pattern and status. Status "aborted": the caller left first.',
      labelNames: ['method', 'route', 'status'],
      registers,
    }),
    duration: new Histogram({
      name: 'donloft_http_request_duration_seconds',
      help: 'Time to the end of the answer, by route pattern',
      labelNames: ['method', 'route'],
      buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 120],
      registers,
    }),
    problems: new Counter({
      name: 'donloft_log_problems_total',
      help: 'Warnings and errors written to the log, background work included',
      labelNames: ['level'],
      registers,
    }),
  }
}
export type Metrics = ReturnType<typeof createMetrics>

export function logOptions(metrics: Metrics, logger: boolean | { write(line: string): void }) {
  return {
    logController: new QuietLog(),
    logger: logger && {
      ...(logger === true ? {} : { stream: logger }),
      serializers: {
        req: (req) => ({ method: req.method, route: routeOf(req as FastifyRequest) }),
        res: (res) => ({ statusCode: res.statusCode }),
        err: (e) => describeError(e) as never,
      },
      formatters: {
        log: (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'string' && k !== 'route' ? scrub(v) : v])),
      },
      hooks: {
        logMethod(args, method, level) {
          if (level >= 40) metrics.problems.inc({ level: level >= 50 ? 'error' : 'warn' })
          const [first, second, ...rest] = args as unknown[]
          if (typeof first === 'string') return method.apply(this, [scrub(first), second, ...rest] as never)
          // Without a text, pino would repeat the error's own message as it is.
          const err = first instanceof Error ? first : (first as { err?: unknown } | undefined)?.err
          const text = typeof second === 'string' ? scrub(second) : err instanceof Error ? errorMessage(err) : undefined
          return method.apply(this, [first instanceof Error ? { err: first } : first, text, ...rest] as never)
        },
      },
    },
  } satisfies FastifyServerOptions
}

/** One log line and one count per request, however it ends. Register before any other hook. */
export function observeRequests(app: FastifyInstance, metrics: Metrics) {
  app.decorateRequest('errorCode', null)
  app.addHook('onRequest', async (req, reply) => {
    let seen = false
    const done = (aborted: boolean) => {
      if (seen) return
      seen = true
      const { method } = req
      const route = routeOf(req)
      const status = reply.statusCode
      metrics.requests.inc({ method, route, status: aborted ? 'aborted' : String(status) })
      metrics.duration.observe({ method, route }, reply.elapsedTime / 1000)
      // The container asks every ten seconds; only a failing answer is news.
      if ((route === '/health' || route === '/metrics') && status < 500) return
      // A watcher asks every half minute and sends the alarm itself.
      if (route === '/health/backups/ok') return
      const line = {
        method,
        route,
        status,
        ms: Math.round(reply.elapsedTime),
        ...(req.errorCode ? { code: req.errorCode } : {}),
        ...(aborted ? { aborted } : {}),
      }
      if (status >= 500) req.log.warn(line, 'request')
      else req.log.info(line, 'request')
    }
    reply.raw.once('finish', () => done(false))
    // Closed without finishing: the caller went away, or a download broke off half way.
    reply.raw.once('close', () => done(true))
  })
}

export const QUEUES = `
  SELECT 'photo_sizes' AS queue, count(*) FILTER (WHERE state IN ('pending', 'running')) AS waiting,
    count(*) FILTER (WHERE state = 'failed') AS failed,
    extract(epoch FROM now() - min(created_at) FILTER (WHERE state IN ('pending', 'running')))::float8 AS oldest
  FROM processing_job
  UNION ALL
  SELECT 'webhook_deliveries', count(*) FILTER (WHERE state = 'pending'), count(*) FILTER (WHERE state = 'failed'),
    extract(epoch FROM now() - min(created_at) FILTER (WHERE state = 'pending'))::float8
  FROM webhook_delivery
  UNION ALL
  SELECT 'emails', count(*) FILTER (WHERE state = 'pending'), count(*) FILTER (WHERE state = 'failed'),
    extract(epoch FROM now() - min(created_at) FILTER (WHERE state = 'pending'))::float8
  FROM email_message
  UNION ALL
  SELECT 'file_checks', count(*), (SELECT count(*) FROM content WHERE safety = 'blocked' AND safety_reason = 'check_failed'),
    extract(epoch FROM now() - min(created_at) FILTER (WHERE priority = 0))::float8
  FROM scan_job`

export const JOBS = `
  SELECT name AS job, failures, last_error, extract(epoch FROM now() - last_finished_at)::float8 AS since
  FROM scheduled_job`

const STORED = `SELECT account_id AS account, extract(epoch FROM now() - at)::float8 AS since, counts FROM storage_report`

const DAMAGE = `SELECT a.id AS account, count(*) FILTER (WHERE d.found IN ('contents', 'unreadable'))::int AS damaged,
    count(*) FILTER (WHERE d.found = 'unproven')::int AS unproven
  FROM provider_account a LEFT JOIN (storage_damage d JOIN placement p ON p.scope_id = d.scope_id AND p.id = d.placement_id AND p.status = 'verified')
    ON p.account_id = a.id GROUP BY a.id`

const HEALTH = `SELECT account_id AS account, failures, milliseconds, extract(epoch FROM now() - checked_at)::float8 AS since FROM storage_health`

/**
 * GET /metrics in Prometheus text format. It asks for no sign-in, so it exists only when
 * DONLOFT_METRICS=1, and that belongs only where a password or private network stands in front.
 */
export function metricsRoute(app: FastifyInstance, metrics: Metrics, db: Db) {
  const { registry } = metrics
  const registers = [registry]
  collectDefaultMetrics({ register: registry })
  const up = new Gauge({ name: 'donloft_database_up', help: '1 when the database answered this request within 2 seconds', registers })
  const labelNames = ['queue'] as const
  const waiting = new Gauge({ name: 'donloft_queue_waiting', help: 'Background work not finished yet', labelNames, registers })
  const failed = new Gauge({ name: 'donloft_queue_failed', help: 'Background work given up on, while its record is kept', labelNames, registers })
  const oldest = new Gauge({ name: 'donloft_queue_oldest_seconds', help: 'Age of the oldest unfinished work', labelNames, registers })
  const jobFailures = new Gauge({
    name: 'donloft_job_failures',
    help: 'Runs of a timed job that failed since its last good one',
    labelNames: ['job'],
    registers,
  })
  const jobSince = new Gauge({
    name: 'donloft_job_since_finished_seconds',
    help: 'Time since a timed job last ended; most jobs run about once a minute',
    labelNames: ['job'],
    registers,
  })
  const stored = new Gauge({
    name: 'donloft_storage_report',
    help: 'What the daily comparison of storage with the records counted (docs/ops/storage.md)',
    labelNames: ['account', 'count'],
    registers,
  })
  const storedSince = new Gauge({
    name: 'donloft_storage_report_age_seconds',
    help: 'Time since that comparison',
    labelNames: ['account'],
    registers,
  })
  const damage = new Gauge({
    name: 'donloft_storage_damaged',
    help: 'Stored copies that did not read back as what was saved (docs/ops/storage.md)',
    labelNames: ['account', 'found'],
    registers,
  })
  const healthFailures = new Gauge({
    name: 'donloft_storage_check_failures',
    help: 'Checks of a storage (write, read, delete) that failed since its last good one',
    labelNames: ['account'],
    registers,
  })
  const healthSeconds = new Gauge({
    name: 'donloft_storage_check_seconds',
    help: 'How long the last check of a storage took',
    labelNames: ['account'],
    registers,
  })
  const healthSince = new Gauge({
    name: 'donloft_storage_check_age_seconds',
    help: 'Time since that check; one runs every five minutes',
    labelNames: ['account'],
    registers,
  })

  app.get('/metrics', async (_req, reply) => {
    for (const g of [waiting, failed, oldest, jobFailures, jobSince, stored, storedSince, damage, healthFailures, healthSeconds, healthSince])
      g.reset()
    let timer: NodeJS.Timeout | undefined
    try {
      const late = new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error('The database did not answer in time')), 2000)))
      const [queues, jobs, reports, damages, health] = await Promise.race([
        Promise.all([
          db.query<{ queue: string; waiting: number; failed: number; oldest: number | null }>(QUEUES),
          db.query<{ job: string; failures: number; since: number | null }>(JOBS),
          db.query<{ account: string; since: number; counts: Record<string, number> }>(STORED),
          db.query<{ account: string; damaged: number; unproven: number }>(DAMAGE),
          db.query<{ account: string; failures: number; milliseconds: number; since: number }>(HEALTH),
        ]),
        late,
      ])
      for (const { job, failures, since } of jobs.rows) {
        jobFailures.set({ job }, failures)
        if (since !== null) jobSince.set({ job }, since)
      }
      for (const { account, since, counts } of reports.rows) {
        storedSince.set({ account }, since)
        for (const [count, n] of Object.entries(counts)) stored.set({ account, count }, n)
      }
      for (const { account, damaged, unproven } of damages.rows) {
        damage.set({ account, found: 'damaged' }, damaged)
        damage.set({ account, found: 'unproven' }, unproven)
      }
      for (const { account, failures, milliseconds, since } of health.rows) {
        healthFailures.set({ account }, failures)
        healthSeconds.set({ account }, milliseconds / 1000)
        healthSince.set({ account }, since)
      }
      for (const { queue, ...q } of queues.rows) {
        waiting.set({ queue }, q.waiting)
        failed.set({ queue }, q.failed)
        oldest.set({ queue }, q.oldest ?? 0)
      }
      up.set(1)
    } catch (e) {
      // Still answer: this page matters most when the database does not.
      up.set(0)
      app.log.error({ err: e }, 'metrics could not read the database')
    } finally {
      clearTimeout(timer)
    }
    return reply.type(registry.contentType).send(await registry.metrics())
  })
}
