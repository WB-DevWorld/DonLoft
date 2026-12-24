import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { refuseWhileClosing } from '../account.ts'
import { actorOf, parse, type Deps } from '../app.ts'
import { requireRole, type Actor } from '../auth.ts'
import type { Queryable } from '../db.ts'
import { ApiError, conflict, notFound } from '../errors.ts'

/** Connecting apps that keep their files in DonLoft (docs/31-apps.md). For people only. */
const Name = z.string().trim().min(1).max(80)
/** The app's own site, kept as an origin. http only for a developer's own computer. */
const Website = z
  .string()
  .max(300)
  .transform((v, ctx) => {
    try {
      const u = new URL(v)
      if (!u.username && !u.password && (u.protocol === 'https:' || (u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname))))
        return u.origin
    } catch {}
    ctx.addIssue({ code: 'custom', message: 'Enter the app’s web address, starting with https://.' })
    return z.NEVER
  })
const NewApp = z.object({ name: Name, accessLobbyId: z.uuid(), website: Website.optional() }).strict()
const Change = z
  .object({ name: Name.optional(), accessLobbyId: z.uuid().optional(), state: z.enum(['on', 'off']).optional(), website: Website.nullable().optional() })
  .strict()
  .refine((c) => Object.keys(c).length > 0, 'Send at least one change.')

const MAX_APPS = 20

interface AppRow {
  scope_id: string
  principal_id: string
  name: string
  accesslobby_id: string
  state: 'on' | 'off'
  website: string | null
  created_at: Date
  last_seen_at: Date | null
  last_access: string | null
  identity_ends_at: Date | null
  committed_bytes: number
  limit_bytes: number
}
const iso = (d: Date | string) => new Date(d).toISOString()
const toApp = (a: AppRow) => ({
  id: a.scope_id,
  name: a.name,
  accessLobbyId: a.accesslobby_id,
  state: a.state,
  ...(a.website ? { website: a.website } : {}),
  createdAt: iso(a.created_at),
  usedBytes: a.committed_bytes,
  limitBytes: a.limit_bytes,
  ...(a.last_seen_at ? { lastSeenAt: iso(a.last_seen_at) } : {}),
  ...(a.last_access ? { access: a.last_access } : {}),
  ...(a.identity_ends_at ? { identityEndsAt: iso(a.identity_ends_at) } : {}),
})
const SELECT = `SELECT a.scope_id, a.principal_id, s.label AS name, a.accesslobby_id, a.state, a.website, a.created_at, a.last_seen_at,
    a.last_access, a.identity_ends_at, u.committed_bytes, u.limit_bytes
  FROM connected_app a JOIN storage_scope s ON s.id = a.scope_id JOIN quota u ON u.scope_id = a.scope_id`

export const appRoutes =
  ({ db, config }: Deps): FastifyPluginAsync =>
  async (app) => {
    const issuer = config.oidc?.issuer ?? 'none'
    const mayConnect = (a: Actor) => config.appDevelopers === '*' || config.appDevelopers.includes(a.principalId)
    const audit = (q: Queryable, scopeId: string, actor: Actor, action: string, requestId: string) =>
      q.query(
        `INSERT INTO audit_event (scope_id, actor_id, action, target_id, decision, request_id) VALUES ($1, $2, $3, $1, 'allowed', $4)`,
        [scopeId, actor.principalId, action, requestId],
      )
    const load = async (q: Queryable, scopeId: string) => {
      const r = await q.query<AppRow>(`${SELECT} WHERE a.scope_id = $1`, [scopeId])
      if (!r.rows[0]) throw notFound()
      return r.rows[0]
    }
    const assertFree = async (q: Queryable, accessLobbyId: string, except: string | null) => {
      const r = await q.query(
        `SELECT 1 FROM connected_app WHERE issuer = $1 AND accesslobby_id = $2 AND scope_id IS DISTINCT FROM $3::uuid`,
        [issuer, accessLobbyId, except],
      )
      if (r.rowCount) throw conflict('app_connected', 'An app with this AccessLobby ID is already connected.')
    }

    app.get('/apps', async (req) => {
      const actor = actorOf(req)
      const r = await db.query<AppRow>(
        `${SELECT} JOIN scope_binding b ON b.scope_id = a.scope_id AND b.principal_id = $1 AND b.role = 'owner' AND b.status = 'active'
         WHERE s.state = 'active' ORDER BY lower(s.label), a.scope_id`,
        [actor.principalId],
      )
      return {
        items: r.rows.map(toApp),
        mayConnect: mayConnect(actor),
        ...(config.oidc?.accessLobbyApi ? { signIn: { issuer: config.oidc.issuer, clientId: config.oidc.clientId } } : {}),
      }
    })

    app.post('/apps', async (req, reply) => {
      const actor = actorOf(req)
      const body = parse(NewApp, req.body)
      if (!mayConnect(actor)) throw new ApiError(403, 'apps_closed', 'Connecting apps is open to chosen people only.')
      const made = await db.tx(async (q) => {
        // One at a time per person, so the limit holds.
        await q.query('SELECT 1 FROM principal WHERE id = $1 FOR NO KEY UPDATE', [actor.principalId])
        await refuseWhileClosing(q, actor.principalId)
        const n = await q.query<{ n: number }>(`SELECT count(*)::int AS n FROM connected_app WHERE created_by = $1`, [actor.principalId])
        if (n.rows[0]!.n >= MAX_APPS) throw conflict('too_many_apps', `One person can connect up to ${MAX_APPS} apps.`)
        await assertFree(q, body.accessLobbyId, null)
        const p = await q.query<{ id: string }>(`INSERT INTO principal (kind, display_name) VALUES ('workload', $1) RETURNING id`, [body.name])
        const s = await q.query<{ id: string }>(
          `INSERT INTO storage_scope (kind, label, owner_ref) VALUES ('application', $1, $2) RETURNING id`,
          [body.name, `app:${p.rows[0]!.id}`],
        )
        const scopeId = s.rows[0]!.id
        await q.query(`INSERT INTO scope_binding (scope_id, principal_id, role) VALUES ($1, $2, 'owner'), ($1, $3, 'editor')`, [
          scopeId,
          actor.principalId,
          p.rows[0]!.id,
        ])
        await q.query(`INSERT INTO quota (scope_id, limit_bytes) VALUES ($1, $2)`, [scopeId, config.defaultQuotaBytes])
        await q.query(
          `INSERT INTO connected_app (scope_id, principal_id, issuer, accesslobby_id, created_by, website) VALUES ($1, $2, $3, $4, $5, $6)`,
          [scopeId, p.rows[0]!.id, issuer, body.accessLobbyId, actor.principalId, body.website ?? null],
        )
        await audit(q, scopeId, actor, 'app.connect', req.id)
        return load(q, scopeId)
      })
      return reply.code(201).send(toApp(made))
    })

    app.patch<{ Params: { appId: string } }>('/apps/:appId', async (req) => {
      const actor = actorOf(req)
      const body = parse(Change, req.body)
      const { appId } = req.params
      return db.tx(async (q) => {
        await requireRole(q, actor, appId, 'owner')
        const old = await load(q, appId)
        // Pointing the storage at another identity lets that one read it: the same right as connecting.
        if (body.accessLobbyId && body.accessLobbyId !== old.accesslobby_id) {
          if (!mayConnect(actor)) throw new ApiError(403, 'apps_closed', 'Connecting apps is open to chosen people only.')
          await assertFree(q, body.accessLobbyId, appId)
          await q.query(
            `UPDATE connected_app SET accesslobby_id = $2, last_seen_at = NULL, last_access = NULL, identity_ends_at = NULL WHERE scope_id = $1`,
            [appId, body.accessLobbyId],
          )
          await audit(q, appId, actor, 'app.identity', req.id)
        }
        if (body.name && body.name !== old.name) {
          await q.query('UPDATE storage_scope SET label = $2 WHERE id = $1', [appId, body.name])
          await q.query('UPDATE principal SET display_name = $2 WHERE id = $1', [old.principal_id, body.name])
          await audit(q, appId, actor, 'app.rename', req.id)
        }
        if (body.website !== undefined && body.website !== old.website) {
          // Records keep addresses on the old site; they are not shown once it is not the app's.
          await q.query('UPDATE connected_app SET website = $2 WHERE scope_id = $1', [appId, body.website])
          await audit(q, appId, actor, 'app.website', req.id)
        }
        if (body.state && body.state !== old.state) {
          await q.query('UPDATE connected_app SET state = $2 WHERE scope_id = $1', [appId, body.state])
          await audit(q, appId, actor, `app.${body.state}`, req.id)
        }
        return toApp(await load(q, appId))
      })
    })
  }
