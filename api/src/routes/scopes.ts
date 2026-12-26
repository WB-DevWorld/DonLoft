import type { FastifyPluginAsync } from 'fastify'
import { actorOf, type Deps } from '../app.ts'
import { trashDaysNow } from '../cleanup.ts'
import { CONFIRMED, requireRole } from '../auth.ts'
import { itemInDepartment } from '../departments.ts'
import type { Meter } from '../meter.ts'
import { readCookie, SESSION_COOKIE } from '../oidc.ts'
import type { TeamCheck } from '../teams.ts'
import { blockedIn } from '../takedown.ts'
import { monthOf, transfersSince, uploadLimit, usageIn } from '../usage.ts'

export const scopeRoutes =
  ({ db, config }: Deps, meter: Meter, checkTeam: TeamCheck): FastifyPluginAsync =>
  async (app) => {
    app.get('/scopes', async (req) => {
      const actor = actorOf(req)
      if (!actor.app) await checkTeam(readCookie(req, SESSION_COOKIE), actor)
      const r = await db.query<{ id: string; label: string; kind: string; role: string; state: string; closes_at: Date | null }>(
        `SELECT s.id, s.label, s.kind, b.role, s.state, CASE WHEN b.role = 'owner' AND s.kind <> 'organization' THEN x.closes_at END AS closes_at FROM storage_scope s
         JOIN scope_binding b ON b.scope_id = s.id AND b.principal_id = $1 AND b.status = 'active'
         LEFT JOIN account_closing x ON x.principal_id = b.principal_id
         -- An app sees its own storage. People reach an app's through /v1/apps, not among their own.
         WHERE s.state IN ('active', 'suspended', 'closing') AND ${CONFIRMED} AND (s.kind = 'application') = $2
           -- Its spaces are listed apart (src/routes/spaces.ts), so the only one here is its main storage.
           AND NOT EXISTS (SELECT 1 FROM app_space x WHERE x.scope_id = s.id) ORDER BY s.kind = 'personal' DESC, s.label, s.id`,
        [actor.principalId, actor.app === true],
      )
      return Promise.all(
        r.rows.map(async ({ state, closes_at, ...s }) => {
          const suspended = state === 'suspended' ? (await blockedIn(db, s.id, 'workspace', [s.id])).get(s.id) : undefined
          return { ...s, ...(suspended ? { suspended } : {}), ...(closes_at ? { closesAt: closes_at.toISOString() } : {}) }
        }),
      )
    })

    app.get<{ Params: { scopeId: string } }>('/scopes/:scopeId/usage', async (req) => {
      const actor = actorOf(req)
      return db.tx(async (q) => {
        await requireRole(q, actor, req.params.scopeId, 'viewer')
        const r = await q.query<{ committed_bytes: number; reserved_bytes: number; limit_bytes: number; plan: string | null }>(
          'SELECT q.committed_bytes, q.reserved_bytes, q.limit_bytes, p.name AS plan FROM quota q LEFT JOIN plan p ON p.id = q.plan_id WHERE q.scope_id = $1',
          [req.params.scopeId],
        )
        const u = r.rows[0]!
        return {
          usedBytes: u.committed_bytes,
          reservedBytes: u.reserved_bytes,
          limitBytes: u.limit_bytes,
          maxUploadBytes: await uploadLimit(q, config, req.params.scopeId),
          trashDays: (await trashDaysNow(q, config, req.params.scopeId)) || null,
          ...(u.plan ? { plan: u.plan } : {}),
          asOf: new Date().toISOString(),
        }
      })
    })

    // What the workspace stored and sent in each of the last six months, newest first.
    app.get<{ Params: { scopeId: string } }>('/scopes/:scopeId/usage/months', async (req) => {
      const actor = actorOf(req)
      const { scopeId } = req.params
      await requireRole(db, actor, scopeId, 'viewer')
      await meter.flush()
      const made = await db.query<{ created_at: Date | string }>('SELECT created_at FROM storage_scope WHERE id = $1', [scopeId])
      const now = new Date()
      const items = []
      for (let back = 0; back < 6; back++) {
        const m = monthOf(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)).toISOString().slice(0, 7), now)
        if (back && m.to <= new Date(made.rows[0]!.created_at)) break
        const u = (await usageIn(db, m, scopeId))[0]
        items.push({
          month: m.month,
          complete: m.complete,
          averageBytes: u?.averageBytes ?? 0,
          addedBytes: u?.addedBytes ?? 0,
          transfers: u?.transfers ?? [],
          processing: u?.processing ?? [],
        })
      }
      return { transfersSince: (await transfersSince(db)).toISOString(), items }
    })

    // The workspace's history, newest first: up to 300 entries, or older than `before`.
    app.get<{ Params: { scopeId: string }; Querystring: { before?: string } }>('/scopes/:scopeId/activity', async (req) => {
      const actor = actorOf(req)
      const before = req.query.before && !Number.isNaN(Date.parse(req.query.before)) ? req.query.before : null
      return db.tx(async (q) => {
        await requireRole(q, actor, req.params.scopeId, 'viewer')
        const r = await q.query<{
          id: string
          at: Date
          action: string
          item_id: string | null
          item_name: string | null
          detail: Record<string, unknown>
          actor_id: string | null
          actor_name: string | null
        }>(
          `SELECT a.id, a.at, a.action, a.item_id, a.item_name, a.detail, a.actor_id, p.display_name AS actor_name
           FROM activity a LEFT JOIN principal p ON p.id = a.actor_id
           WHERE a.scope_id = $1 AND ($2::timestamptz IS NULL OR a.at < $2) AND ${itemInDepartment('a.scope_id', 'a.item_id', '$3')} ORDER BY a.at DESC, a.id LIMIT 300`,
          [req.params.scopeId, before, actor.principalId],
        )
        return {
          items: r.rows.map((a) => ({
            id: a.id,
            at: a.at.toISOString(),
            action: a.action,
            ...(a.item_id ? { itemId: a.item_id } : {}),
            ...(a.item_name ? { itemName: a.item_name } : {}),
            detail: a.detail,
            by: a.actor_id === actor.principalId ? 'you' : a.actor_id ? (a.actor_name ?? 'Someone') : 'guest',
          })),
        }
      })
    })
  }
