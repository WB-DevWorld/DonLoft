import type { FastifyPluginAsync } from 'fastify'
import { actorOf, type Deps } from '../app.ts'
import { requireRole } from '../auth.ts'

export const scopeRoutes =
  ({ db }: Deps): FastifyPluginAsync =>
  async (app) => {
    app.get('/scopes', async (req) => {
      const actor = actorOf(req)
      const r = await db.query<{ id: string; label: string; kind: string }>(
        `SELECT s.id, s.label, s.kind FROM storage_scope s
         JOIN scope_binding b ON b.scope_id = s.id AND b.principal_id = $1 AND b.status = 'active'
         WHERE s.state = 'active' ORDER BY s.kind = 'personal' DESC, s.label, s.id`,
        [actor.principalId],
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
          asOf: new Date().toISOString(),
        }
      })
    })
  }
