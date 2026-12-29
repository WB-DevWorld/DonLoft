import type { FastifyInstance, FastifyPluginAsync, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { actorOf, parse, type Deps } from '../app.ts'
import type { Actor } from '../auth.ts'
import type { Config } from '../config.ts'
import type { Queryable } from '../db.ts'
import { ApiError, conflict, notFound } from '../errors.ts'
import { placeHold, releaseHold, type HoldRow } from '../holds.ts'
import type { Inventory } from '../inventory.ts'
import type { Meter } from '../meter.ts'
import { JOBS, QUEUES, scrub } from '../observe.ts'
import { READINGS, type Reading } from '../reread.ts'
import { activeStores, allStores } from '../storage.ts'
import { storageRuleRoutes } from './operator-storage.ts'
import { publicDailyLimit } from '../traffic.ts'
import { monthOf, transfersSince, usageIn } from '../usage.ts'
import { weeklyTotals } from '../weeks.ts'
import { HoldBody, ReleaseBody, toHold } from './holds.ts'

/** The person's own AccessLobby ID, which they keep for life; the test name with test sign-in. */
function accountId(config: Config, actor: Actor) {
  const from = config.authMode === 'oidc' ? `${config.oidc?.issuer}#` : 'dev:'
  return actor.personRef.startsWith(from) ? actor.personRef.slice(from.length) : ''
}
/**
 * The people named in DONLOFT_OPERATORS by their AccessLobby ID. Nobody when it is empty.
 * AccessLobby says who someone is and whether their sign-in is still good; what they may do here is
 * DonLoft's to keep (AccessLobby's peer guide: an organization role grants nothing in an app).
 */
export function isOperator(config: Config, actor: Actor) {
  const id = accountId(config, actor)
  // Never a connected app, whatever its ID.
  return !actor.app && id !== '' && config.operators.includes(id)
}

/** Refuse everyone else before a body is read, on every route added to `app` after this. */
export function operatorsOnly(app: FastifyInstance, config: Config) {
  app.addHook('onRequest', async (req) => {
    if (!isOperator(config, actorOf(req))) throw new ApiError(403, 'operators_only', 'Only DonLoft’s operators can open this.')
  })
}

const Bytes = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
const PlanBody = z
  .object({ name: z.string().trim().min(1).max(60), storageBytes: Bytes, maxUploadBytes: Bytes.min(1).nullable(), trashDays: z.number().int().min(1).max(3650).nullable().optional(), hideInvitation: z.boolean().optional() })
  .strict()
const PublicLimitBody = z.object({ dailyBytes: Bytes }).strict()
const AssignBody = z.object({ planId: z.uuid().nullable() }).strict()
const CostBody = z
  .object({
    month: z.string(),
    supplier: z.string().trim().min(1).max(80),
    note: z.string().trim().max(200).default(''),
    currency: z.enum(['USD', 'EUR', 'GBP', 'GHS']),
    amountMinor: z.number().int().min(1).max(100_000_000_00),
  })
  .strict()
const Id = z.object({ id: z.uuid() })
const FileId = z.object({ scopeId: z.uuid(), fileId: z.uuid() })
const HoldId = z.object({ scopeId: z.uuid(), holdId: z.uuid() })
const LISTED = 500

interface PlanRow {
  id: string
  name: string
  storage_bytes: number
  max_upload_bytes: number | null
  trash_days: number | null
  hide_invitation: boolean
  workspaces: number
}
const toPlan = (p: PlanRow) => ({
  id: p.id,
  name: p.name,
  storageBytes: p.storage_bytes,
  maxUploadBytes: p.max_upload_bytes,
  trashDays: p.trash_days,
  hideInvitation: p.hide_invitation,
  workspaces: p.workspaces,
})
const PLANS = `SELECT p.id, p.name, p.storage_bytes, p.max_upload_bytes, p.trash_days, p.hide_invitation,
  (SELECT count(*)::int FROM quota q WHERE q.plan_id = p.id) AS workspaces FROM plan p`

interface HealthRow {
  account_id: string
  checked_at: Date
  failures: number
  failing_since: Date | null
  last_ok_at: Date | null
  milliseconds: number
  last_error: string | null
}

interface CostRow {
  id: string
  month: string
  supplier: string
  note: string
  currency: string
  amount_minor: number
}
const toCost = (c: CostRow) => ({
  id: c.id,
  month: c.month,
  supplier: c.supplier,
  note: c.note,
  currency: c.currency,
  amountMinor: c.amount_minor,
})
const COSTS = `SELECT id, to_char(month, 'YYYY-MM') AS month, supplier, note, currency, amount_minor FROM running_cost`

/**
 * DonLoft's own operations: health, usage of every workspace, plan limits and running costs. These
 * are company figures, so everything except /operator/access is for operators only. File names,
 * contents and links never appear here.
 */
export const operatorRoutes =
  (deps: Deps, meter: Meter): FastifyPluginAsync =>
  async (app) => {
    const { db, config, store } = deps
    // Any signed-in person may ask about themselves. The ID is what goes into DONLOFT_OPERATORS.
    app.get('/operator/access', async (req) => {
      const actor = actorOf(req)
      return { operator: isOperator(config, actor), accountId: accountId(config, actor) }
    })

    await app.register(async (own) => {
      operatorsOnly(own, config)
      const audit = (q: Queryable, req: FastifyRequest, action: string, target: string | null, scopeId: string | null = null) =>
        q.query(
          `INSERT INTO audit_event (scope_id, actor_id, action, target_id, decision, request_id) VALUES ($1, $2, $3, $4, 'allowed', $5)`,
          [scopeId, actorOf(req).principalId, action, target, req.id],
        )

      storageRuleRoutes(own, deps, audit)

      own.get('/operator/overview', async () => {
        const [totals, accounts, uploads, queues, jobs, reports, readings, health] = await Promise.all([
          db.query<{
            people: number
            workspaces: number
            used: number
            reserved: number
            allowed: number
            full: number
            mismatched: number
            webhooks_off: number
            reports: number
          }>(
            `SELECT (SELECT count(*)::int FROM principal WHERE kind = 'person' AND status = 'active') AS people,
               count(*)::int AS workspaces, coalesce(sum(q.committed_bytes), 0)::bigint AS used,
               coalesce(sum(q.reserved_bytes), 0)::bigint AS reserved, coalesce(sum(q.limit_bytes), 0)::bigint AS allowed,
               count(*) FILTER (WHERE q.committed_bytes >= q.limit_bytes * 0.9)::int AS full,
               count(*) FILTER (WHERE q.committed_bytes <> coalesce(u.stored, 0))::int AS mismatched,
               (SELECT count(*)::int FROM webhook_endpoint WHERE state = 'disabled') AS webhooks_off,
               (SELECT count(*)::int FROM abuse_report WHERE state = 'open') AS reports
             FROM storage_scope s JOIN quota q ON q.scope_id = s.id
             LEFT JOIN (SELECT scope_id, sum(logical_delta) AS stored FROM usage_entry GROUP BY scope_id) u ON u.scope_id = s.id
             WHERE s.state = 'active'`,
          ),
          db.query<{ id: string; adapter: string; files: number; file_bytes: number; size_bytes: number }>(
            `SELECT a.id, a.adapter, coalesce(f.n, 0)::int AS files, coalesce(f.bytes, 0)::bigint AS file_bytes, coalesce(r.bytes, 0)::bigint AS size_bytes
             FROM provider_account a
             LEFT JOIN (SELECT p.account_id, count(*) AS n, sum(c.byte_length) AS bytes FROM placement p
               JOIN content c ON c.scope_id = p.scope_id AND c.id = p.content_id GROUP BY p.account_id) f ON f.account_id = a.id
             LEFT JOIN (SELECT account_id, sum(byte_length) AS bytes FROM rendition GROUP BY account_id) r ON r.account_id = a.id
             ORDER BY a.id`,
          ),
          db.query<{ stage: string; n: number }>(
            `SELECT stage, count(*)::int AS n FROM upload WHERE created_at > now() - interval '7 days' GROUP BY stage ORDER BY stage`,
          ),
          db.query<{ queue: string; waiting: number; failed: number; oldest: number | null }>(QUEUES),
          db.query<{ job: string; failures: number; since: number | null; last_error: string | null }>(JOBS),
          db.query<{ account_id: string; at: Date; counts: Omit<Inventory, 'account'> }>(`SELECT account_id, at, counts FROM storage_report`),
          db.query<Reading>(READINGS),
          db.query<HealthRow>(`SELECT account_id, checked_at, failures, failing_since, last_ok_at, milliseconds, last_error FROM storage_health`),
        ])
        const t = totals.rows[0]!
        const stores = allStores(store)
        const known = new Map(accounts.rows.map((a) => [a.id, a]))
        const checked = new Map(reports.rows.map((r) => [r.account_id, r]))
        const listed = [...new Set([...stores.map((s) => s.account), ...known.keys()])]
        return {
          asOf: new Date().toISOString(),
          people: t.people,
          workspaces: t.workspaces,
          nearlyFull: t.full,
          storage: { usedBytes: t.used, reservedBytes: t.reserved, allowedBytes: t.allowed },
          countMismatches: t.mismatched,
          webhooksOff: t.webhooks_off,
          openReports: t.reports,
          accounts: await Promise.all(
            listed.map(async (id) => {
              const s = stores.find((x) => x.account === id)
              const a = known.get(id)
              const check = checked.get(id)
              const reading = readings.rows.find((x) => x.account_id === id)
              const h = s && health.rows.find((x) => x.account_id === id)
              const space = await s?.space?.().catch(() => null)
              return {
                id,
                adapter: s?.adapter ?? a!.adapter,
                /**
                 * new: new files go here unless a rule says otherwise; rules: only what rules send here;
                 * reading: older files are read from here; missing: not set up now.
                 */
                use: s === store ? 'new' : s && activeStores(store).includes(s) ? 'rules' : s ? 'reading' : 'missing',
                files: a?.files ?? 0,
                fileBytes: a?.file_bytes ?? 0,
                previewBytes: a?.size_bytes ?? 0,
                ...(space ? { freeBytes: space.free, totalBytes: space.total } : {}),
                // The last write, read and delete of a small object (src/store-health.ts).
                ...(h
                  ? {
                      health: {
                        at: new Date(h.checked_at).toISOString(),
                        milliseconds: h.milliseconds,
                        failures: h.failures,
                        ...(h.failing_since ? { failingSince: new Date(h.failing_since).toISOString() } : {}),
                        ...(h.last_ok_at ? { lastOkAt: new Date(h.last_ok_at).toISOString() } : {}),
                        ...(h.last_error ? { error: h.last_error } : {}),
                      },
                    }
                  : {}),
                // Files read again and compared with what was saved (src/reread.ts).
                ...(reading?.at
                  ? { reread: { at: new Date(reading.at).toISOString(), copies: reading.copies, damaged: reading.damaged, unproven: reading.unproven } }
                  : {}),
                // Yesterday's comparison of this storage with the records (src/inventory.ts).
                ...(check
                  ? {
                      check: {
                        at: new Date(check.at).toISOString(),
                        leftovers: check.counts.leftovers,
                        leftoverBytes: check.counts.leftoverBytes,
                        missing: check.counts.missing,
                        wrongSize: check.counts.wrongSize,
                      },
                    }
                  : {}),
              }
            }),
          ),
          uploads: uploads.rows.map((u) => ({ stage: u.stage, count: u.n })),
          queues: queues.rows.map((q) => ({
            name: q.queue,
            waiting: q.waiting,
            failed: q.failed,
            oldestSeconds: Math.max(0, Math.round(q.oldest ?? 0)),
          })),
          jobs: jobs.rows.map((j) => ({
            name: j.job,
            failures: j.failures,
            ...(j.since === null ? {} : { finishedSecondsAgo: Math.max(0, Math.round(j.since)) }),
            ...(j.failures && j.last_error ? { lastError: scrub(j.last_error) } : {}),
          })),
        }
      })

      own.get<{ Querystring: { month?: string } }>('/operator/usage', async (req) => {
        const m = monthOf(req.query.month)
        await meter.flush()
        const [usage, since, first, scopes] = await Promise.all([
          usageIn(db, m),
          transfersSince(db),
          db.query<{ at: Date | string | null }>('SELECT min(at) AS at FROM usage_entry'),
          db.query<{
            id: string
            kind: string
            label: string
            owner: string | null
            plan_id: string | null
            used: number
            limit_bytes: number
          }>(
            `SELECT s.id, s.kind, s.label, q.plan_id, q.committed_bytes AS used, q.limit_bytes,
               (SELECT p.display_name FROM scope_binding b JOIN principal p ON p.id = b.principal_id
                WHERE b.scope_id = s.id AND b.role = 'owner' AND b.status = 'active' ORDER BY p.created_at LIMIT 1) AS owner
             FROM storage_scope s JOIN quota q ON q.scope_id = s.id WHERE s.created_at < $1::timestamptz
             ORDER BY q.committed_bytes DESC, s.id`,
            [m.to.toISOString()],
          ),
        ])
        const by = new Map(usage.map((u) => [u.scopeId, u]))
        const sum = (pick: (u: (typeof usage)[number]) => number) => usage.reduce((n, u) => n + pick(u), 0)
        const kinds = new Map<string, { bytes: number; requests: number }>()
        for (const t of usage.flatMap((u) => u.transfers)) {
          const k = kinds.get(t.kind) ?? { bytes: 0, requests: 0 }
          kinds.set(t.kind, { bytes: k.bytes + t.bytes, requests: k.requests + t.requests })
        }
        const rows = scopes.rows.map((s) => {
          const u = by.get(s.id)
          return {
            scopeId: s.id,
            kind: s.kind,
            label: s.label,
            owner: s.owner,
            planId: s.plan_id,
            usedBytes: s.used,
            limitBytes: s.limit_bytes,
            averageBytes: u?.averageBytes ?? 0,
            addedBytes: u?.addedBytes ?? 0,
            sentBytes: (u?.transfers ?? []).reduce((n, t) => n + t.bytes, 0),
          }
        })
        // The workspaces that cost the most this month first; the totals cover every one.
        rows.sort((a, b) => b.averageBytes - a.averageBytes || b.usedBytes - a.usedBytes)
        return {
          month: m.month,
          from: m.from.toISOString(),
          to: m.to.toISOString(),
          complete: m.complete,
          firstMonth: (first.rows[0]?.at ? new Date(first.rows[0].at) : new Date()).toISOString().slice(0, 7),
          transfersSince: since.toISOString(),
          totals: {
            averageBytes: sum((u) => u.averageBytes),
            addedBytes: sum((u) => u.addedBytes),
            endBytes: sum((u) => u.endBytes),
            transfers: [...kinds].map(([kind, k]) => ({ kind, ...k })),
          },
          workspaceCount: rows.length,
          workspaces: rows.slice(0, LISTED),
        }
      })

      // How many people send, and how often it is opened and answered. No names of anything.
      own.get('/operator/weeks', async () => weeklyTotals(db))

      own.get('/operator/plans', async () => ({
        standard: { storageBytes: config.defaultQuotaBytes, maxUploadBytes: config.maxUploadBytes, trashDays: config.trashRetentionDays || null },
        publicDailyBytes: await publicDailyLimit(db, config),
        items: (await db.query<PlanRow>(`${PLANS} ORDER BY p.storage_bytes, p.name`)).rows.map(toPlan),
      }))

      // For every workspace, from the next download on. 0 is no limit.
      own.put('/operator/public-limit', async (req) => {
        const { dailyBytes } = parse(PublicLimitBody, req.body)
        await db.tx(async (q) => {
          await q.query(
            `INSERT INTO public_limit (daily_bytes) VALUES ($1)
             ON CONFLICT (one) DO UPDATE SET daily_bytes = EXCLUDED.daily_bytes, updated_at = now()`,
            [dailyBytes],
          )
          await audit(q, req, 'public-limit.save', null)
        })
        return { dailyBytes }
      })

      // The caller chooses the ID, so sending the same plan twice makes one.
      own.put<{ Params: { id: string } }>('/operator/plans/:id', async (req) => {
        const { id } = parse(Id, req.params)
        const p = parse(PlanBody, req.body)
        return db.tx(async (q) => {
          const taken = await q.query('SELECT 1 FROM plan WHERE lower(name) = lower($2) AND id <> $1', [id, p.name])
          if (taken.rowCount) throw conflict('name_taken', 'Another plan has this name.')
          await q.query(
            `INSERT INTO plan (id, name, storage_bytes, max_upload_bytes, trash_days, hide_invitation) VALUES ($1, $2, $3, $4, $5, coalesce($7, false))
             ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, storage_bytes = EXCLUDED.storage_bytes,
               max_upload_bytes = EXCLUDED.max_upload_bytes,
               -- Left out: unchanged.
               trash_days = CASE WHEN $6 THEN EXCLUDED.trash_days ELSE plan.trash_days END,
               hide_invitation = coalesce($7, plan.hide_invitation), updated_at = now()`,
            [id, p.name, p.storageBytes, p.maxUploadBytes, p.trashDays ?? null, p.trashDays !== undefined, p.hideInvitation ?? null],
          )
          // Workspaces above a lowered limit keep their files and can read them; they cannot add more.
          await q.query(
            `UPDATE quota SET limit_bytes = $2, entitlement_revision = entitlement_revision + 1, updated_at = now()
             WHERE plan_id = $1 AND limit_bytes <> $2`,
            [id, p.storageBytes],
          )
          await audit(q, req, 'plan.save', id)
          return toPlan((await q.query<PlanRow>(`${PLANS} WHERE p.id = $1`, [id])).rows[0]!)
        })
      })

      own.delete<{ Params: { id: string } }>('/operator/plans/:id', async (req, reply) => {
        const { id } = parse(Id, req.params)
        await db.tx(async (q) => {
          const plan = await q.query('SELECT 1 FROM plan WHERE id = $1 FOR UPDATE', [id])
          if (!plan.rowCount) throw notFound()
          if ((await q.query('SELECT 1 FROM quota WHERE plan_id = $1 LIMIT 1', [id])).rowCount)
            throw conflict('plan_in_use', 'Workspaces still have this plan. Give them another one first.')
          // Dropping the rule with it would move files nobody asked to move.
          if ((await q.query('SELECT 1 FROM storage_rule WHERE plan_id = $1 LIMIT 1', [id])).rowCount)
            throw conflict('plan_in_use', 'A storage rule names this plan. Change that rule first.')
          await q.query('DELETE FROM plan WHERE id = $1', [id])
          await audit(q, req, 'plan.delete', id)
        })
        return reply.code(204).send()
      })

      own.put<{ Params: { id: string } }>('/operator/workspaces/:id/plan', async (req) => {
        const { id } = parse(Id, req.params)
        const { planId } = parse(AssignBody, req.body)
        return db.tx(async (q) => {
          const w = await q.query<{ kind: string }>('SELECT kind FROM storage_scope WHERE id = $1', [id])
          let limit = w.rows[0]?.kind === 'organization' ? config.teamQuotaBytes : config.defaultQuotaBytes
          if (planId) {
            // Shared lock: the plan cannot change or go while the workspace takes its limits.
            const p = await q.query<{ storage_bytes: number }>('SELECT storage_bytes FROM plan WHERE id = $1 FOR SHARE', [planId])
            if (!p.rows[0]) throw notFound()
            limit = p.rows[0].storage_bytes
          }
          const r = await q.query<{ committed_bytes: number }>(
            `UPDATE quota SET plan_id = $2, limit_bytes = $3, entitlement_revision = entitlement_revision + 1, updated_at = now()
             WHERE scope_id = $1 RETURNING committed_bytes`,
            [id, planId, limit],
          )
          if (!r.rows[0]) throw notFound()
          await audit(q, req, 'plan.assign', planId ?? id, id)
          return { scopeId: id, planId, limitBytes: limit, usedBytes: r.rows[0].committed_bytes }
        })
      })

      // Files DonLoft itself must keep, such as for a legal demand. Never with a file's name.
      const ownHold = (h: HoldRow) => ({ ...toHold(h, true), scopeId: h.scope_id })
      own.get('/operator/holds', async () => {
        const r = await db.query<HoldRow>(
          `SELECT * FROM file_hold WHERE placed_as = 'operator' ORDER BY released_at IS NOT NULL, placed_at DESC, id LIMIT ${LISTED}`,
        )
        return { items: r.rows.map(ownHold) }
      })
      own.post<{ Params: { scopeId: string; fileId: string } }>('/operator/workspaces/:scopeId/files/:fileId/holds', async (req, reply) => {
        const { scopeId, fileId } = parse(FileId, req.params)
        const body = parse(HoldBody, req.body)
        const h = await db.tx((q) => placeHold(q, { scopeId, fileId, ...body, actorId: actorOf(req).principalId }))
        return reply.code(201).send(ownHold(h))
      })
      own.post<{ Params: { scopeId: string; holdId: string } }>('/operator/workspaces/:scopeId/holds/:holdId/release', async (req) => {
        const { scopeId, holdId } = parse(HoldId, req.params)
        const { reason } = parse(ReleaseBody, req.body)
        return ownHold(await db.tx((q) => releaseHold(q, scopeId, holdId, actorOf(req).principalId, reason)))
      })

      own.get<{ Querystring: { month?: string } }>('/operator/costs', async (req) => {
        const { month } = monthOf(req.query.month)
        const r = await db.query<CostRow>(
          `${COSTS} WHERE removed_at IS NULL AND month = $1::date ORDER BY created_at, id`,
          [`${month}-01`],
        )
        return { month, items: r.rows.map(toCost) }
      })

      own.put<{ Params: { id: string } }>('/operator/costs/:id', async (req) => {
        const { id } = parse(Id, req.params)
        const c = parse(CostBody, req.body)
        const { month } = monthOf(c.month)
        return db.tx(async (q) => {
          const r = await q.query(
            `INSERT INTO running_cost (id, month, supplier, note, currency, amount_minor, created_by) VALUES ($1, $2::date, $3, $4, $5, $6, $7)
             ON CONFLICT (id) DO UPDATE SET month = EXCLUDED.month, supplier = EXCLUDED.supplier, note = EXCLUDED.note,
               currency = EXCLUDED.currency, amount_minor = EXCLUDED.amount_minor
             WHERE running_cost.removed_at IS NULL`,
            [id, `${month}-01`, c.supplier, c.note, c.currency, c.amountMinor, actorOf(req).principalId],
          )
          if (!r.rowCount) throw notFound()
          await audit(q, req, 'cost.save', id)
          return toCost((await q.query<CostRow>(`${COSTS} WHERE id = $1`, [id])).rows[0]!)
        })
      })

      own.delete<{ Params: { id: string } }>('/operator/costs/:id', async (req, reply) => {
        const { id } = parse(Id, req.params)
        await db.tx(async (q) => {
          const r = await q.query('UPDATE running_cost SET removed_at = now() WHERE id = $1 AND removed_at IS NULL', [id])
          if (!r.rowCount) throw notFound()
          await audit(q, req, 'cost.remove', id)
        })
        return reply.code(204).send()
      })
    })
  }
