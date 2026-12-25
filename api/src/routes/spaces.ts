import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { refuseWhileClosing } from '../account.ts'
import { actorOf, parse, type Deps } from '../app.ts'
import { requireRole } from '../auth.ts'
import type { Queryable } from '../db.ts'
import { conflict, forbidden, notFound } from '../errors.ts'

/**
 * Spaces: separate storage inside one app, for an app that serves several shops or customers
 * (docs/31-apps.md). The app makes them; whoever connected it owns them and can see the list.
 */
const Key = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/, 'Use up to 64 lowercase letters, digits, dots, dashes and underscores.')
const Body = z.object({ name: z.string().trim().min(1).max(80) }).strict()

/** Each has the server's normal allowance, so this also bounds what one app can take. */
export const MAX_SPACES = 100

interface SpaceRow {
  id: string
  key: string
  name: string
  created_at: Date
  committed_bytes: number
  limit_bytes: number
}
const toSpace = (s: SpaceRow) => ({
  id: s.id,
  key: s.key,
  name: s.name,
  createdAt: new Date(s.created_at).toISOString(),
  usedBytes: s.committed_bytes,
  limitBytes: s.limit_bytes,
})
const SELECT = `SELECT s.id, x.key, s.label AS name, x.created_at, u.committed_bytes, u.limit_bytes
  FROM app_space x JOIN storage_scope s ON s.id = x.scope_id JOIN quota u ON u.scope_id = s.id WHERE x.app_scope_id = $1`

export const spaceRoutes =
  ({ db, config }: Deps): FastifyPluginAsync =>
  async (app) => {
    /** The owner of an app's main storage, or nothing when this is not one. */
    const ownerOf = async (q: Queryable, scopeId: string) => {
      const r = await q.query<{ owner: string; principal_id: string }>(
        `SELECT b.principal_id AS owner, a.principal_id FROM connected_app a
         JOIN scope_binding b ON b.scope_id = a.scope_id AND b.role = 'owner' AND b.status = 'active' WHERE a.scope_id = $1`,
        [scopeId],
      )
      if (!r.rows[0]) throw notFound()
      return r.rows[0]
    }

    app.get<{ Params: { scopeId: string } }>('/scopes/:scopeId/spaces', async (req) => {
      const actor = actorOf(req)
      const { scopeId } = req.params
      return db.tx(async (q) => {
        await requireRole(q, actor, scopeId, 'viewer')
        await ownerOf(q, scopeId)
        return { items: (await q.query<SpaceRow>(`${SELECT} ORDER BY x.key`, [scopeId])).rows.map(toSpace) }
      })
    })

    app.put<{ Params: { scopeId: string; key: string } }>('/scopes/:scopeId/spaces/:key', async (req, reply) => {
      const actor = actorOf(req)
      const { scopeId } = req.params
      const key = parse(Key, req.params.key)
      const { name } = parse(Body, req.body)
      const out = await db.tx(async (q) => {
        await requireRole(q, actor, scopeId, 'editor')
        if (!actor.app) throw forbidden('Only the app makes its spaces.')
        // One at a time for each app, so asking twice at once makes one space and the limit holds.
        await q.query('SELECT 1 FROM connected_app WHERE scope_id = $1 FOR NO KEY UPDATE', [scopeId])
        const { owner } = await ownerOf(q, scopeId)
        const one = async () => (await q.query<SpaceRow>(`${SELECT} AND x.key = $2`, [scopeId, key])).rows[0]
        const old = await one()
        if (old) {
          if (old.name !== name) await q.query('UPDATE storage_scope SET label = $2 WHERE id = $1', [old.id, name])
          return { made: false, space: { ...old, name } }
        }
        await refuseWhileClosing(q, owner)
        const n = await q.query<{ n: number }>('SELECT count(*)::int AS n FROM app_space WHERE app_scope_id = $1', [scopeId])
        if (n.rows[0]!.n >= MAX_SPACES) throw conflict('too_many_spaces', `One app can have up to ${MAX_SPACES} spaces.`)
        const s = await q.query<{ id: string }>(
          `INSERT INTO storage_scope (kind, label, owner_ref) VALUES ('application', $1, $2) RETURNING id`,
          [name, `app:${actor.principalId}`],
        )
        const id = s.rows[0]!.id
        await q.query(`INSERT INTO scope_binding (scope_id, principal_id, role) VALUES ($1, $2, 'owner'), ($1, $3, 'editor')`, [id, owner, actor.principalId])
        await q.query('INSERT INTO quota (scope_id, limit_bytes) VALUES ($1, $2)', [id, config.defaultQuotaBytes])
        await q.query('INSERT INTO app_space (scope_id, app_scope_id, key) VALUES ($1, $2, $3)', [id, scopeId, key])
        await q.query(
          `INSERT INTO audit_event (scope_id, actor_id, action, target_id, decision, request_id) VALUES ($1, $2, 'app.space', $1, 'allowed', $3)`,
          [id, actor.principalId, req.id],
        )
        return { made: true, space: (await one())! }
      })
      return reply.code(out.made ? 201 : 200).send(toSpace(out.space))
    })
  }
