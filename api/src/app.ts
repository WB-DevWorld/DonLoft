import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import Fastify, { type FastifyInstance, type FastifyRequest, type RouteOptions } from 'fastify'
import type { ZodType } from 'zod'
import { appSignIn } from './apps.ts'
import { authenticate, type Actor } from './auth.ts'
import { backupsInOrder } from './backup-status.ts'
import type { Config } from './config.ts'
import { DatabaseUnavailable, type Db } from './db.ts'
import { heldError } from './holds.ts'
import { arrival } from './cloudflare.ts'
import { CLOUDFLARE_HEADER, clientIp, enforce, RateLimiter } from './ratelimit.ts'
import { ApiError, badRequest, notFound } from './errors.ts'
import { Meter, meterTransfers } from './meter.ts'
import { createMetrics, logOptions, metricsRoute, observeRequests } from './observe.ts'
import { oidcRoutes, readCookie, SESSION_COOKIE } from './oidc.ts'
import { operatorRoutes } from './routes/operator.ts'
import { moderationRoutes, reportRoutes } from './routes/moderation.ts'
import { itemRoutes } from './routes/items.ts'
import { cleanupRoutes } from './routes/cleanup.ts'
import { lifecycleRoutes } from './routes/lifecycle.ts'
import { accountRoutes } from './routes/account.ts'
import { appRoutes } from './routes/apps.ts'
import { spaceRoutes } from './routes/spaces.ts'
import { handoffRoutes } from './routes/handoffs.ts'
import { pickRoutes } from './routes/picks.ts'
import { referenceRoutes } from './routes/references.ts'
import { eventRoutes } from './routes/events.ts'
import { holdRoutes } from './routes/holds.ts'
import { scopeRoutes } from './routes/scopes.ts'
import { sharingRoutes } from './routes/sharing.ts'
import { inviteRoutes } from './routes/invites.ts'
import { sensitiveRoutes } from './routes/sensitive.ts'
import { sharedRoutes } from './routes/shared.ts'
import { accessRequestRoutes } from './routes/access-requests.ts'
import { waitingRoutes } from './routes/waiting.ts'
import { pageRoutes, publicPageRoutes } from './routes/pages.ts'
import { linkRoutes } from './routes/links.ts'
import { answerRoutes } from './routes/answers.ts'
import { clientPageRoutes } from './routes/client-pages.ts'
import { deliveryRoutes } from './routes/deliveries.ts'
import { collectionRoutes } from './routes/collections.ts'
import { commentRoutes } from './routes/comments.ts'
import { receiptChecker } from './receipts.ts'
import { departmentRoutes } from './routes/departments.ts'
import { teamRoutes } from './routes/teams.ts'
import { uploadRoutes } from './routes/uploads.ts'
import { webhookRoutes } from './routes/webhooks.ts'
import { versionRoutes } from './routes/versions.ts'
import { mediaRoutes } from './routes/media.ts'
import { exportRoutes } from './routes/export.ts'
import { movingOutRoutes } from './routes/moving-out.ts'
import type { BlobStore } from './storage.ts'
import { teamChecker, teamGate } from './teams.ts'

export interface Deps {
  db: Db
  config: Config
  store: BlobStore
  /** Called after new content is saved, so its check and its sizes can start at once. */
  onContentSaved?: () => void
  /** Counts what leaves DonLoft. The caller writes it out on a timer. */
  meter?: Meter
}

declare module 'fastify' {
  interface FastifyRequest {
    actor: Actor | null
    /** The error code answered, for the request log. */
    errorCode: string | null
  }
}

/** The fingerprint the image was built with (api/build-id.sh). Absent outside an image. */
function readBuildId(): string | undefined {
  try {
    return readFileSync(new URL('./build-id', import.meta.url), 'utf8').trim() || undefined
  } catch {
    return undefined
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface AppOptions {
  logger?: boolean | { write(line: string): void }
  /** Told about every route as it is added. The contract test compares them with docs/06-api.yaml. */
  onRoute?: (route: RouteOptions) => void
}

export function buildApp(deps: Deps, opts: AppOptions = {}): FastifyInstance {
  const metrics = createMetrics()
  const app = Fastify({
    ...logOptions(metrics, opts.logger ?? false),
    // Caddy reuses a connection that was idle for up to two minutes. Closed by us first, the request
    // it just sent on it is lost, and Caddy answers 502 to anything that is not a plain read.
    keepAliveTimeout: 150_000,
    // Request-ID is unique per attempt (docs/06). Accept a client UUID, otherwise mint one.
    genReqId: (req) => {
      const h = req.headers['request-id']
      return typeof h === 'string' && UUID.test(h) ? h.toLowerCase() : randomUUID()
    },
  })
  // A connection that is busy when we are told to stop would stay open for the time above after its
  // answer, and Docker ends the container by force after ten seconds.
  app.addHook('preClose', async () => {
    app.server.keepAliveTimeout = 1
    app.server.keepAliveTimeoutBuffer = 0
  })
  if (opts.onRoute) app.addHook('onRoute', opts.onRoute)
  app.decorateRequest('actor', null)
  observeRequests(app, metrics)
  const meter = deps.meter ?? new Meter(deps.db)
  meterTransfers(app, meter)

  // Browsers may call the API only from the configured web origins (DONLOFT_CORS_ORIGINS).
  const origins = new Set(deps.config.corsOrigins)
  app.addHook('onRequest', async (req, reply) => {
    const origin = req.headers.origin
    if (typeof origin !== 'string' || !origins.has(origin)) {
      if (req.method === 'OPTIONS') return reply.code(204).send()
      return
    }
    reply.header('Access-Control-Allow-Origin', origin)
    reply.header('Vary', 'Origin')
    reply.header('Access-Control-Allow-Credentials', 'true')
    reply.header('Access-Control-Expose-Headers', 'ETag, Request-ID, Content-Range, Content-Disposition, Repr-Digest')
    if (req.method === 'OPTIONS') {
      reply.header('Access-Control-Allow-Methods', 'GET, HEAD, POST, PUT, PATCH, DELETE')
      reply.header(
        'Access-Control-Allow-Headers',
        'Content-Type, Idempotency-Key, If-Match, Range, Request-ID, X-Part-SHA256, X-CSRF-Token, X-Dev-Person, X-Dev-Name, X-File-Name, X-Device-ID',
      )
      reply.header('Access-Control-Max-Age', '600')
      return reply.code(204).send()
    }
  })

  // Abuse limits: per address on every request, per person once signed in, and tighter on
  // sign-in starts. Health checks and metrics are not counted: counting needs the database, and
  // metrics must answer without it.
  const perIp = new RateLimiter(deps.db, 'ip', deps.config.rateLimitPerIp, 60_000)
  const perPerson = new RateLimiter(deps.db, 'person', deps.config.rateLimitPerPerson, 60_000)
  const signIns = new RateLimiter(deps.db, 'sign-in', deps.config.signInLimitPerIp, 60_000)
  let saidUnknown = false
  app.addHook('onRequest', async (req) => {
    // The limits need the database; a watcher must get its answer without it.
    if (req.url === '/health' || req.url === '/health/backups/ok' || (deps.config.metrics && req.url === '/metrics')) return
    const ip = clientIp(req, deps.config.clientIpHeader)
    if (!saidUnknown && deps.config.clientIpHeader === CLOUDFLARE_HEADER && arrival(req.ip, req.headers).through === 'unknown') {
      saidUnknown = true
      req.log.warn('the address limits cannot tell whether requests come through Cloudflare (docs/ops/production.md)')
    }
    await enforce(perIp, ip)
    if (req.url.startsWith('/auth/login')) await enforce(signIns, ip)
  })

  // Bodies are checked in parse(). No address of anything holds this character.
  app.addHook('onRequest', async (req) => {
    if (hasNul(req.params)) throw notFound()
    if (hasNul(req.query)) throw unusableText()
  })

  app.addHook('onSend', async (req, reply) => {
    reply.header('Request-ID', req.id)
    // Immutable sizes set their own caching; everything else is never stored.
    if (!reply.hasHeader('Cache-Control')) reply.header('Cache-Control', 'no-store')
    reply.header('X-Content-Type-Options', 'nosniff')
    // Search engines must not list shared files. Whoever adds a "let search engines list this
    // page" choice sets the header themselves on that page's answers.
    if (!reply.hasHeader('X-Robots-Tag')) reply.header('X-Robots-Tag', 'noindex, nofollow')
  })

  app.setErrorHandler((thrown, req, reply) => {
    const err = heldError(thrown) ?? thrown
    if (err instanceof ApiError) {
      req.errorCode = err.code
      reply.headers(err.headers)
      return reply.code(err.status).send({ code: err.code, requestId: req.id, message: err.message })
    }
    // A unique index caught a race the up-front checks could not see.
    if ((err as { code?: string }).code === '23505') {
      req.errorCode = 'conflict'
      return reply.code(409).send({ code: 'conflict', requestId: req.id, message: 'This changed at the same time. Try again.' })
    }
    const status = (err as { statusCode?: number }).statusCode
    if (status && status >= 400 && status < 500) {
      const code = status === 413 ? 'too_large' : status === 415 ? 'unsupported_media_type' : 'invalid_request'
      req.errorCode = code
      return reply.code(status).send({ code, requestId: req.id, message: 'The request could not be read.' })
    }
    if (err instanceof DatabaseUnavailable) {
      req.errorCode = 'unavailable'
      req.log.error(err)
      return reply
        .code(503)
        .header('Retry-After', '5')
        .send({ code: 'unavailable', requestId: req.id, message: 'DonLoft cannot reach its records right now. Try again in a moment.' })
    }
    req.errorCode = 'internal'
    req.log.error(err)
    if (process.env.DONLOFT_DEBUG) console.error(err)
    return reply.code(500).send({ code: 'internal', requestId: req.id, message: 'Something went wrong. Try again.' })
  })
  app.setNotFoundHandler((req, reply) =>
    reply.code(404).send({ code: 'not_found', requestId: req.id, message: 'This item is not available.' }),
  )

  const build = readBuildId()
  app.get('/health', async () => {
    await deps.db.query('SELECT 1')
    return { status: 'ok', ...(build && { build }) }
  })
  app.get('/health/backups/ok', () => backupsInOrder(deps.config.backupStatus))
  if (deps.config.metrics) metricsRoute(app, metrics, deps.db)

  const checkReceipt = receiptChecker(deps.db, deps.config.oidc)
  const appActor = appSignIn(deps.db, deps.config.oidc)
  app.register(async (auth) => oidcRoutes(auth, deps.db, deps.config, checkReceipt))
  app.register(publicPageRoutes(deps, meter))
  const checkTeam = teamChecker(deps.db, deps.config)
  const gate = teamGate(deps.db, checkTeam)
  app.register(
    async (v1) => {
      v1.addHook('onRequest', async (req) => {
        // Review links and public pages work without signing in.
        if (req.url.startsWith('/v1/links/')) return
        // Media addresses carry their own signature, or are public.
        if (req.url.startsWith('/v1/media/')) return
        req.actor = await authenticate(req, deps.db, deps.config, checkReceipt, appActor)
        if (req.actor) await enforce(perPerson, req.actor.principalId)
        const { scopeId } = (req.params ?? {}) as { scopeId?: string }
        if (req.actor && !req.actor.app && scopeId) await gate(readCookie(req, SESSION_COOKIE), req.actor, scopeId)
      })
      await v1.register(scopeRoutes(deps, meter, checkTeam))
      await v1.register(teamRoutes(deps, checkTeam))
      await v1.register(departmentRoutes(deps))
      await v1.register(accountRoutes(deps))
      await v1.register(itemRoutes(deps))
      await v1.register(uploadRoutes(deps))
      await v1.register(versionRoutes(deps))
      await v1.register(exportRoutes(deps))
      await v1.register(movingOutRoutes(deps))
      await v1.register(lifecycleRoutes(deps))
      await v1.register(cleanupRoutes(deps))
      await v1.register(sharingRoutes(deps))
      await v1.register(inviteRoutes(deps))
      await v1.register(sharedRoutes(deps))
      await v1.register(sensitiveRoutes(deps))
      await v1.register(accessRequestRoutes(deps))
      await v1.register(waitingRoutes(deps, checkTeam))
      await v1.register(linkRoutes(deps, meter))
      await v1.register(answerRoutes(deps))
      await v1.register(pageRoutes(deps))
      await v1.register(collectionRoutes(deps, meter))
      await v1.register(deliveryRoutes(deps))
      await v1.register(clientPageRoutes(deps))
      await v1.register(commentRoutes(deps))
      await v1.register(webhookRoutes(deps))
      await v1.register(operatorRoutes(deps, meter))
      await v1.register(reportRoutes(deps))
      await v1.register(moderationRoutes(deps))
      await v1.register(appRoutes(deps))
      await v1.register(spaceRoutes(deps))
      await v1.register(handoffRoutes(deps))
      await v1.register(mediaRoutes(deps))
      await v1.register(pickRoutes(deps))
      await v1.register(referenceRoutes(deps))
      await v1.register(eventRoutes(deps))
      await v1.register(holdRoutes(deps))
    },
    { prefix: '/v1' },
  )
  return app
}

export function actorOf(req: FastifyRequest): Actor {
  if (!req.actor) throw new ApiError(401, 'unauthenticated', 'Sign in to continue.')
  return req.actor
}

/** Whether any text in what a caller sent, names of fields included, is like that. */
function inText(v: unknown, like: (text: string) => boolean): boolean {
  if (typeof v === 'string') return like(v)
  return typeof v === 'object' && v !== null && !Buffer.isBuffer(v) && Object.entries(v).some(([k, x]) => like(k) || inText(x, like))
}
/** PostgreSQL cannot keep the character with the number 0. */
const hasNul = (v: unknown) => inText(v, (t) => t.includes('\0'))
/**
 * Half of an emoji, left where a program cut a text by its length. Saved as text it becomes the
 * replacement character by itself; inside JSON, PostgreSQL refuses it. So it always becomes that.
 */
const HALF = /\p{Surrogate}/u
function mend(v: unknown): unknown {
  if (typeof v === 'string') return v.replace(/\p{Surrogate}/gu, '\ufffd')
  if (Array.isArray(v)) return v.map(mend)
  if (typeof v !== 'object' || v === null || Object.getPrototypeOf(v) !== Object.prototype) return v
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mend(x)]))
}
const unusableText = () => badRequest('invalid_request', 'The text holds a character that cannot be saved.')

export function parse<T>(schema: ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value)
  if (!r.success) {
    const issue = r.error.issues[0]
    throw badRequest('invalid_request', issue ? `${issue.path.join('.') || 'body'}: ${issue.message}` : 'Invalid request.')
  }
  // After the check above, which keeps what is walked here small.
  if (hasNul(r.data)) throw unusableText()
  return inText(r.data, (t) => HALF.test(t)) ? (mend(r.data) as T) : r.data
}
