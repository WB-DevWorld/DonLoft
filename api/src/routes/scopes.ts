import type { FastifyPluginAsync } from 'fastify'
import { actorOf, type Deps } from '../app.ts'
import { CONFIRMED, requireRole } from '../auth.ts'
import { readCookie, SESSION_COOKIE } from '../oidc.ts'
import type { TeamCheck } from '../teams.ts'

export const scopeRoutes =
  ({ db, config }: Deps, checkTeam: TeamCheck): FastifyPluginAsync =>
  async (app) => {
    app.get('/scopes', async (req) => {
      const actor = actorOf(req)
      if (!actor.app) await checkTeam(readCookie(req, SESSION_COOKIE), actor)
      const r = await db.query<{ id: string; label: string; kind: string; role: string }>(
        `SELECT s.id, s.label, s.kind, b.role FROM storage_scope s
         JOIN scope_binding b ON b.scope_id = s.id AND b.principal_id = $1 AND b.status = 'active'
         -- An app sees its own storage. People reach an app's through /v1/apps, not among their own.
         WHERE s.state = 'active' AND ${CONFIRMED} AND (s.kind = 'application') = $2 ORDER BY s.kind = 'personal' DESC, s.label, s.id`,
        [actor.principalId, actor.app === true],
      )
      return r.rows
    })

    app.get<{ Params: { scopeId: string } }>('/scopes/:scopeId/usage', async (req) => {
      const actor = actorOf(req)
      return db.tx(async (q) => {
        await requireRole(q, actor, req.params.scopeId, 'viewer')
        const r = await q.query<{ committed_bytes: number; reserved_bytes: number; limit_bytes: number }>(
          'SELECT committed_bytes, reserved_bytes, limit_bytes FROM quota WHERE scope_id = $1',
          [req.params.scopeId],
        )
        const u = r.rows[0]!
        return {
          usedBytes: u.committed_bytes,
          reservedBytes: u.reserved_bytes,
          limitBytes: u.limit_bytes,
          maxUploadBytes: config.maxUploadBytes,
          asOf: new Date().toISOString(),
        }
      })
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
           WHERE a.scope_id = $1 AND ($2::timestamptz IS NULL OR a.at < $2) ORDER BY a.at DESC, a.id LIMIT 300`,
          [req.params.scopeId, before],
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
