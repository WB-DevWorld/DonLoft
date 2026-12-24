import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { actorOf, parse, type Deps } from '../app.ts'
import { requireRole, type Actor } from '../auth.ts'
import type { Queryable } from '../db.ts'
import { ApiError, conflict, notFound } from '../errors.ts'
import { EVENT_TYPES } from '../events.ts'
import { once } from '../idempotency.ts'
import { checkWebhookUrl, LEASE, newSecret } from '../webhooks.ts'

/** The owner's settings for where a scope's events go (docs/30-webhooks.md). */
const Events = z.array(z.enum(EVENT_TYPES)).max(EVENT_TYPES.length)
const NewEndpoint = z.object({ url: z.string().min(1).max(2048), events: Events.default([]) }).strict()
const Change = z
  .object({ url: z.string().min(1).max(2048).optional(), events: Events.optional(), state: z.enum(['active', 'paused']).optional() })
  .strict()
  .refine((c) => Object.keys(c).length > 0, 'Send at least one change.')
const Rotate = z.object({ overlapHours: z.number().int().min(0).max(72).default(24) }).strict()

const MAX_ENDPOINTS = 10

interface EndpointRow {
  id: string
  url: string
  events: string[]
  state: string
  disabled_reason: string | null
  failures: number
  last_success_at: Date | null
  created_at: Date
}
const COLUMNS = 'id, url, events, state, disabled_reason, failures, last_success_at, created_at'
const iso = (d: Date | string) => new Date(d).toISOString()
const toEndpoint = (w: EndpointRow) => ({
  id: w.id,
  url: w.url,
  events: w.events,
  state: w.state,
  ...(w.disabled_reason ? { disabledReason: w.disabled_reason } : {}),
  failures: w.failures,
  ...(w.last_success_at ? { lastSuccessAt: iso(w.last_success_at) } : {}),
  createdAt: iso(w.created_at),
})

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const webhookRoutes =
  ({ db, config }: Deps): FastifyPluginAsync =>
  async (app) => {
    type S = { scopeId: string }
    type W = S & { webhookId: string }

    async function load(q: Queryable, p: W) {
      if (!UUID.test(p.webhookId)) throw notFound()
      const r = await q.query<EndpointRow>(`SELECT ${COLUMNS} FROM webhook_endpoint WHERE scope_id = $1 AND id = $2 FOR UPDATE`, [
        p.scopeId,
        p.webhookId,
      ])
      if (!r.rows[0]) throw notFound()
      return r.rows[0]
    }
    const audit = (q: Queryable, scopeId: string, actor: Actor, action: string, id: string, requestId: string) =>
      q.query(
        `INSERT INTO audit_event (scope_id, actor_id, action, target_id, decision, request_id) VALUES ($1, $2, $3, $4, 'allowed', $5)`,
        [scopeId, actor.principalId, action, id, requestId],
      )

    app.get<{ Params: S }>('/scopes/:scopeId/webhooks', async (req) => {
      const actor = actorOf(req)
      return db.tx(async (q) => {
        await requireRole(q, actor, req.params.scopeId, 'owner', 'read')
        const r = await q.query<EndpointRow>(`SELECT ${COLUMNS} FROM webhook_endpoint WHERE scope_id = $1 ORDER BY created_at, id`, [
          req.params.scopeId,
        ])
        return { items: r.rows.map(toEndpoint), eventTypes: EVENT_TYPES }
      })
    })

    // The signing secret is in this answer and in a rotation's, and nowhere else.
    app.post<{ Params: S }>('/scopes/:scopeId/webhooks', async (req, reply) => {
      const actor = actorOf(req)
      const body = parse(NewEndpoint, req.body)
      const url = checkWebhookUrl(body.url, config.webhooksAllowLocal)
      const { scopeId } = req.params
      const out = await db.tx(async (q) => {
        await requireRole(q, actor, scopeId, 'owner')
        return once(q, actor, scopeId, 'createWebhook', req.headers['idempotency-key'], body, async () => {
          // One at a time per scope, so the limit holds.
          await q.query('SELECT 1 FROM storage_scope WHERE id = $1 FOR NO KEY UPDATE', [scopeId])
          const n = await q.query<{ n: number }>('SELECT count(*)::int AS n FROM webhook_endpoint WHERE scope_id = $1', [scopeId])
          if (n.rows[0]!.n >= MAX_ENDPOINTS)
            throw conflict('too_many_webhooks', `You can have ${MAX_ENDPOINTS} webhooks here. Remove one first.`)
          const secret = newSecret()
          const r = await q.query<EndpointRow>(
            `INSERT INTO webhook_endpoint (scope_id, url, events, secret, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING ${COLUMNS}`,
            [scopeId, url, [...new Set(body.events)], secret, actor.principalId],
          )
          await audit(q, scopeId, actor, 'webhook.create', r.rows[0]!.id, req.id)
          return { status: 201, body: { ...toEndpoint(r.rows[0]!), secret } }
        })
      })
      return reply.code(out.status).send(out.body)
    })

    app.patch<{ Params: W }>('/scopes/:scopeId/webhooks/:webhookId', async (req) => {
      const actor = actorOf(req)
      const body = parse(Change, req.body)
      const url = body.url === undefined ? null : checkWebhookUrl(body.url, config.webhooksAllowLocal)
      return db.tx(async (q) => {
        await requireRole(q, actor, req.params.scopeId, 'owner')
        const w = await load(q, req.params)
        // Switching on starts afresh and sends what waited at once.
        const on = body.state === 'active' && w.state !== 'active'
        const r = await q.query<EndpointRow>(
          `UPDATE webhook_endpoint SET url = COALESCE($3, url), events = COALESCE($4::text[], events), state = COALESCE($5, state),
             disabled_reason = CASE WHEN $5::text IS NULL THEN disabled_reason END, failures = CASE WHEN $6 THEN 0 ELSE failures END
           WHERE scope_id = $1 AND id = $2 RETURNING ${COLUMNS}`,
          [req.params.scopeId, w.id, url, body.events ? [...new Set(body.events)] : null, body.state ?? null, on],
        )
        if (on)
          // A row being sent right now keeps its lease.
          await q.query(
            `UPDATE webhook_delivery SET next_attempt_at = now()
             WHERE scope_id = $1 AND endpoint_id = $2 AND state = 'pending' AND next_attempt_at IS DISTINCT FROM last_attempt_at + interval '${LEASE}'`,
            [req.params.scopeId, w.id],
          )
        await audit(q, req.params.scopeId, actor, 'webhook.update', w.id, req.id)
        return toEndpoint(r.rows[0]!)
      })
    })

    app.delete<{ Params: W }>('/scopes/:scopeId/webhooks/:webhookId', async (req, reply) => {
      const actor = actorOf(req)
      await db.tx(async (q) => {
        await requireRole(q, actor, req.params.scopeId, 'owner')
        const w = await load(q, req.params)
        await q.query('DELETE FROM webhook_endpoint WHERE scope_id = $1 AND id = $2', [req.params.scopeId, w.id])
        await audit(q, req.params.scopeId, actor, 'webhook.delete', w.id, req.id)
      })
      return reply.code(204).send()
    })

    // A new secret. Messages carry both signatures during the overlap, so the receiver can switch
    // without missing any. Use overlapHours 0 when the old one leaked.
    app.post<{ Params: W }>('/scopes/:scopeId/webhooks/:webhookId/secret', async (req, reply) => {
      const actor = actorOf(req)
      const body = parse(Rotate, req.body ?? {})
      const { scopeId, webhookId } = req.params
      const out = await db.tx(async (q) => {
        await requireRole(q, actor, scopeId, 'owner')
        return once(q, actor, scopeId, 'rotateWebhookSecret', req.headers['idempotency-key'], { webhookId, body }, async () => {
          const w = await load(q, req.params)
          const secret = newSecret()
          await q.query(
            `UPDATE webhook_endpoint SET secret = $3,
               previous_secret = CASE WHEN $4::int > 0 THEN secret END,
               previous_secret_until = CASE WHEN $4::int > 0 THEN now() + make_interval(hours => $4::int) END
             WHERE scope_id = $1 AND id = $2`,
            [scopeId, w.id, secret, body.overlapHours],
          )
          await audit(q, scopeId, actor, 'webhook.rotate', w.id, req.id)
          return { status: 200, body: { ...toEndpoint(w), secret } }
        })
      })
      return reply.code(out.status).send(out.body)
    })

    // Send a webhook.test message to this endpoint only.
    app.post<{ Params: W }>('/scopes/:scopeId/webhooks/:webhookId/test', async (req, reply) => {
      const actor = actorOf(req)
      const eventId = await db.tx(async (q) => {
        await requireRole(q, actor, req.params.scopeId, 'owner')
        const w = await load(q, req.params)
        if (w.state !== 'active') throw conflict('webhook_off', 'Switch this webhook on first.')
        // Already marked as queued, so the relay does not also send it to the other endpoints.
        const e = await q.query<{ id: string }>(
          `INSERT INTO outbox (scope_id, event_type, delivered_at) VALUES ($1, 'webhook.test', now()) RETURNING id`,
          [req.params.scopeId],
        )
        await q.query(`INSERT INTO webhook_delivery (scope_id, endpoint_id, event_id) VALUES ($1, $2, $3)`, [
          req.params.scopeId,
          w.id,
          e.rows[0]!.id,
        ])
        return e.rows[0]!.id
      })
      return reply.code(202).send({ eventId })
    })

    /** The latest 100 deliveries, for finding out why a receiver missed something. */
    app.get<{ Params: W; Querystring: { state?: string } }>('/scopes/:scopeId/webhooks/:webhookId/deliveries', async (req) => {
      const actor = actorOf(req)
      const state = parse(z.enum(['pending', 'delivered', 'failed']).optional(), req.query.state)
      return db.tx(async (q) => {
        await requireRole(q, actor, req.params.scopeId, 'owner', 'read')
        const w = await load(q, req.params)
        const r = await q.query<{
          event_id: string
          event_type: string
          resource_id: string | null
          occurred_at: Date
          state: string
          attempts: number
          next_attempt_at: Date
          last_attempt_at: Date | null
          last_status: number | null
          last_error: string | null
          delivered_at: Date | null
        }>(
          `SELECT d.event_id, o.event_type, o.resource_id, o.created_at AS occurred_at, d.state, d.attempts, d.next_attempt_at,
             d.last_attempt_at, d.last_status, d.last_error, d.delivered_at
           FROM webhook_delivery d JOIN outbox o ON o.id = d.event_id
           WHERE d.scope_id = $1 AND d.endpoint_id = $2 AND ($3::text IS NULL OR d.state = $3)
           ORDER BY o.created_at DESC, o.id LIMIT 100`,
          [req.params.scopeId, w.id, state ?? null],
        )
        return {
          items: r.rows.map((d) => ({
            eventId: d.event_id,
            type: d.event_type,
            ...(d.resource_id ? { resourceId: d.resource_id } : {}),
            occurredAt: iso(d.occurred_at),
            state: d.state,
            attempts: d.attempts,
            ...(d.state === 'pending' ? { nextAttemptAt: iso(d.next_attempt_at) } : {}),
            ...(d.last_attempt_at ? { lastAttemptAt: iso(d.last_attempt_at) } : {}),
            ...(d.last_status ? { lastStatus: d.last_status } : {}),
            ...(d.last_error ? { lastError: d.last_error } : {}),
            ...(d.delivered_at ? { deliveredAt: iso(d.delivered_at) } : {}),
          })),
        }
      })
    })

    // Send one that was given up on again, with a fresh set of retries and the same event ID.
    app.post<{ Params: W & { eventId: string } }>(
      '/scopes/:scopeId/webhooks/:webhookId/deliveries/:eventId/retry',
      async (req, reply) => {
        const actor = actorOf(req)
        const { scopeId, eventId } = req.params
        if (!UUID.test(eventId)) throw notFound()
        await db.tx(async (q) => {
          await requireRole(q, actor, scopeId, 'owner')
          const w = await load(q, req.params)
          const r = await q.query(
            `UPDATE webhook_delivery SET state = 'pending', attempts = 0, next_attempt_at = now(), created_at = now()
             WHERE scope_id = $1 AND endpoint_id = $2 AND event_id = $3 AND state = 'failed'`,
            [scopeId, w.id, eventId],
          )
          if (!r.rowCount) throw new ApiError(409, 'not_failed', 'Only a delivery that failed can be sent again.')
        })
        return reply.code(202).send({ eventId })
      },
    )
  }
