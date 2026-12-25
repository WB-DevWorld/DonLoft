import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { noteActivity } from '../activity.ts'
import { actorOf, parse, type Deps } from '../app.ts'
import { requireRole } from '../auth.ts'
import { previewVersions, removeVersions, RULE_WAIT_DAYS, trashDaysNow, versionRule, type RuleRow } from '../cleanup.ts'
import type { Queryable } from '../db.ts'
import { inDepartment, member } from '../departments.ts'
import { liveEntry, lockTree } from '../entries.ts'
import { conflict, notFound } from '../errors.ts'
import { once } from '../idempotency.ts'
import { removeRetired } from './lifecycle.ts'

const Latest = z.coerce.number().int().min(1).max(1000)
const PreviewQuery = z.object({ keepLatest: Latest, keepDays: z.coerce.number().int().min(0).max(3650).default(0), fileId: z.uuid().optional() })
const seen = z.number().int().min(0)
const RuleBody = z
  .object({ keepLatest: z.number().int().min(1).max(1000), keepDays: z.number().int().min(1).max(3650), expectedVersions: seen })
  .strict()
const RemoveBody = z.object({ keepLatest: z.number().int().min(1).max(1000), expectedVersions: seen }).strict()

const iso = (d: Date | string) => new Date(d).toISOString()
const toRule = (r: RuleRow) => ({
  keepLatest: r.keep_latest,
  keepDays: r.keep_days,
  setAt: iso(r.set_at),
  startsAt: iso(r.starts_at),
  ...(r.set_by ? { setBy: r.set_by } : {}),
})

/** Deleting is for good, so what goes must not be more than the person was shown. */
function assertSeen(now: number, expected: number) {
  if (now > expected) throw conflict('preview_changed', `This would now remove ${now} versions. Look at what would go, then confirm again.`)
}

/** What takes up room in a workspace, and its rule for earlier versions (docs/32-keeping-files.md). */
export const cleanupRoutes =
  ({ db, config, store }: Deps): FastifyPluginAsync =>
  async (app) => {
    type S = { scopeId: string }
    const audit = (q: Queryable, req: FastifyRequest, scopeId: string, action: string, target: string) =>
      q.query(`INSERT INTO audit_event (scope_id, actor_id, action, target_id, decision, request_id) VALUES ($1, $2, $3, $4, 'allowed', $5)`, [
        scopeId,
        actorOf(req).principalId,
        action,
        target,
        req.id,
      ])

    app.get<{ Params: S }>('/scopes/:scopeId/cleanup', async (req) => {
      const { scopeId } = req.params
      return db.tx(async (q) => {
        await requireRole(q, actorOf(req), scopeId, 'viewer')
        // Everything but each file's current version, were nothing kept.
        const all = await previewVersions(q, scopeId, { keepLatest: 1, keepDays: 0 })
        // The totals are the workspace's; names only of files this person may open.
        const mine = await q.query<{ id: string }>(
          `SELECT e.id FROM entry e WHERE e.scope_id = $1 AND e.id = ANY($2::uuid[]) AND ${inDepartment('e.scope_id', 'e.department_id', '$3')}`,
          [scopeId, all.largest.map((f) => f.fileId), actorOf(req).principalId],
        )
        all.largest = all.largest.filter((f) => mine.rows.some((m) => m.id === f.fileId))
        const rule = await versionRule(q, scopeId)
        const t = await q.query<{ files: number; bytes: number }>(
          `SELECT count(*)::int AS files, coalesce(sum(c.byte_length), 0)::bigint AS bytes FROM entry e
           JOIN file_version v ON v.scope_id = e.scope_id AND v.id = e.current_version_id
           JOIN content c ON c.scope_id = v.scope_id AND c.id = v.content_id
           WHERE e.scope_id = $1 AND e.state = 'active' AND e.expires_at IS NOT NULL`,
          [scopeId],
        )
        return {
          trashDays: (await trashDaysNow(q, config, scopeId)) || null,
          rule: rule && toRule(rule),
          ruleWaitDays: RULE_WAIT_DAYS,
          earlierVersions: all,
          temporary: { files: t.rows[0]!.files, bytes: t.rows[0]!.bytes },
        }
      })
    })

    app.get<{ Params: S; Querystring: Record<string, string> }>('/scopes/:scopeId/cleanup/versions', async (req) => {
      const { scopeId } = req.params
      const { fileId, ...keep } = parse(PreviewQuery, req.query)
      return db.tx(async (q) => {
        await requireRole(q, actorOf(req), scopeId, 'owner', 'read')
        if (fileId) await liveEntry(q, scopeId, fileId, member(actorOf(req), 'owner'))
        return previewVersions(q, scopeId, keep, fileId ?? null)
      })
    })

    app.put<{ Params: S }>('/scopes/:scopeId/cleanup/rule', async (req) => {
      const actor = actorOf(req)
      const { scopeId } = req.params
      const { expectedVersions, ...keep } = parse(RuleBody, req.body)
      return db.tx(async (q) => {
        await requireRole(q, actor, scopeId, 'owner')
        await lockTree(q, scopeId)
        const old = await versionRule(q, scopeId)
        if (old?.keep_latest === keep.keepLatest && old.keep_days === keep.keepDays) return toRule(old)
        assertSeen((await previewVersions(q, scopeId, keep)).versions, expectedVersions)
        // A rule that keeps at least as much as the one before removes nothing new, so it need not wait.
        const gentler = old && keep.keepLatest >= old.keep_latest && keep.keepDays >= old.keep_days
        await q.query(
          `INSERT INTO version_rule (scope_id, keep_latest, keep_days, set_by, starts_at)
           VALUES ($1, $2, $3, $4, coalesce($5::timestamptz, now() + make_interval(days => $6)))
           ON CONFLICT (scope_id) DO UPDATE SET keep_latest = EXCLUDED.keep_latest, keep_days = EXCLUDED.keep_days,
             set_by = EXCLUDED.set_by, set_at = now(), starts_at = EXCLUDED.starts_at`,
          [scopeId, keep.keepLatest, keep.keepDays, actor.principalId, gentler ? iso(old.starts_at) : null, RULE_WAIT_DAYS],
        )
        await audit(q, req, scopeId, 'cleanup.rule', scopeId)
        await noteActivity(q, scopeId, actor.principalId, 'cleanup.rule', null, { ...keep })
        return toRule((await versionRule(q, scopeId))!)
      })
    })

    app.delete<{ Params: S }>('/scopes/:scopeId/cleanup/rule', async (req, reply) => {
      const actor = actorOf(req)
      const { scopeId } = req.params
      await db.tx(async (q) => {
        await requireRole(q, actor, scopeId, 'owner')
        await lockTree(q, scopeId)
        const r = await q.query('DELETE FROM version_rule WHERE scope_id = $1', [scopeId])
        if (!r.rowCount) return
        await audit(q, req, scopeId, 'cleanup.rule_off', scopeId)
        await noteActivity(q, scopeId, actor.principalId, 'cleanup.rule', null, { off: true })
      })
      return reply.code(204).send()
    })

    // One file's earlier versions, now.
    app.post<{ Params: S & { itemId: string } }>('/scopes/:scopeId/items/:itemId/versions/remove', async (req, reply) => {
      const actor = actorOf(req)
      const { scopeId, itemId } = req.params
      const { keepLatest, expectedVersions } = parse(RemoveBody, req.body)
      const out = await db.tx(async (q) => {
        await requireRole(q, actor, scopeId, 'owner')
        return once(q, actor, scopeId, 'removeVersions', req.headers['idempotency-key'], { itemId, keepLatest, expectedVersions }, async () => {
          await lockTree(q, scopeId)
          const file = await liveEntry(q, scopeId, itemId, member(actor, 'owner'))
          if (file.kind !== 'file') throw notFound()
          const keep = { keepLatest, keepDays: 0 }
          assertSeen((await previewVersions(q, scopeId, keep, file.id)).versions, expectedVersions)
          const done = await removeVersions(q, scopeId, file.id, keep, actor.principalId)
          await audit(q, req, scopeId, 'versions.remove', file.id)
          return { status: 200, body: done }
        })
      })
      // A failure leaves retired placements for the sweep.
      await removeRetired(db, store, scopeId).catch((e) => req.log.error(e))
      return reply.code(out.status).send(out.body)
    })
  }
