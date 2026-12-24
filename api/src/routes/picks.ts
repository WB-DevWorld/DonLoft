import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { actorOf, parse, type Deps } from '../app.ts'
import { requireRole } from '../auth.ts'
import type { Queryable } from '../db.ts'
import { badRequest, conflict, notFound } from '../errors.ts'
import { APP_STATE } from './handoffs.ts'
import { checkOnSite, onSite, RecordShape, saveReference, type AppRecord } from './references.ts'

/**
 * Asking a person for a file (docs/31-apps.md). The app's server makes a pick and sends the person to
 * its address; they sign in to DonLoft, choose one file and give it to the app, or don't. The ID is
 * unguessable and works for an hour, for one file.
 */
const PICK_MINUTES = 60
const NewPick = z
  .object({
    note: z.string().trim().min(1).max(160).optional(),
    days: z.union([z.literal(1), z.literal(7), z.literal(30), z.literal(90)]).default(7),
    accept: z.array(z.string().regex(/^[a-z]+\/(\*|[a-z0-9][a-z0-9.+-]{0,100})$/, 'Use types such as image/* or application/pdf.')).max(20).default([]),
    record: RecordShape.optional(),
    returnUrl: z.string().min(1).max(2000).optional(),
  })
  .strict()

interface PickRow {
  id: string
  app_scope_id: string
  note: string | null
  days: number
  accept: string[]
  record: AppRecord | null
  return_url: string | null
  expires_at: Date
  handoff_scope_id: string | null
  handoff_id: string | null
}
const stateOf = (p: PickRow) => (p.handoff_id ? 'given' : p.expires_at <= new Date() ? 'expired' : 'open')
export const accepts = (accept: string[], mediaType: string) =>
  !accept.length || accept.some((a) => (a.endsWith('/*') ? mediaType.startsWith(a.slice(0, -1)) : mediaType.split(';')[0]!.trim() === a))

/** The open pick a handoff answers, locked so that it is answered once. */
export async function openPick(q: Queryable, pickId: string, appId: string, mediaType: string) {
  const p = (await q.query<PickRow>('SELECT * FROM file_pick WHERE id = $1 FOR UPDATE', [pickId])).rows[0]
  if (!p || p.app_scope_id !== appId) throw notFound()
  if (stateOf(p) !== 'open') throw conflict('pick_closed', 'This request is no longer open. Go back to the app and start again.')
  if (!accepts(p.accept, mediaType)) throw badRequest('wrong_type', 'The app does not take this kind of file.')
  return p
}
/** Answer it, and note the app's record on the handoff. */
export async function answerPick(q: Queryable, p: PickRow, handoffScopeId: string, handoffId: string) {
  await q.query('UPDATE file_pick SET handoff_scope_id = $2, handoff_id = $3 WHERE id = $1', [p.id, handoffScopeId, handoffId])
  if (p.record) await saveReference(q, p.app_scope_id, p.record, { handoffScopeId, handoffId })
}

/** Forget picks a week after they closed. Run on a timer. */
export async function prunePicks(q: Queryable, batch = 5000) {
  return (await q.query(`DELETE FROM file_pick WHERE id IN (SELECT id FROM file_pick WHERE expires_at < now() - interval '7 days' LIMIT $1)`, [batch]))
    .rowCount
}

export const pickRoutes =
  ({ db, config }: Deps): FastifyPluginAsync =>
  async (app) => {
    const forApp = (p: PickRow) => ({
      id: p.id,
      url: `${config.siteUrl}/#pick/${p.id}`,
      state: stateOf(p),
      expiresAt: new Date(p.expires_at).toISOString(),
      ...(p.handoff_id ? { receivedId: p.handoff_id } : {}),
    })

    app.post<{ Params: { scopeId: string } }>('/scopes/:scopeId/picks', async (req, reply) => {
      const actor = actorOf(req)
      if (!actor.app) throw notFound()
      const body = parse(NewPick, req.body)
      const made = await db.tx(async (q) => {
        await requireRole(q, actor, req.params.scopeId, 'viewer')
        await checkOnSite(q, req.params.scopeId, body.record?.url, body.returnUrl)
        const r = await q.query<PickRow>(
          `INSERT INTO file_pick (app_scope_id, note, days, accept, record, return_url, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6, now() + make_interval(mins => $7::int)) RETURNING *`,
          [
            req.params.scopeId,
            body.note ?? null,
            body.days,
            body.accept,
            body.record ? JSON.stringify(body.record) : null,
            body.returnUrl ?? null,
            PICK_MINUTES,
          ],
        )
        return r.rows[0]!
      })
      return reply.code(201).send(forApp(made))
    })

    app.get<{ Params: { scopeId: string; pickId: string } }>('/scopes/:scopeId/picks/:pickId', async (req) => {
      const actor = actorOf(req)
      const id = z.uuid().safeParse(req.params.pickId)
      if (!actor.app || !id.success) throw notFound()
      return db.tx(async (q) => {
        await requireRole(q, actor, req.params.scopeId, 'viewer')
        const r = await q.query<PickRow>('SELECT * FROM file_pick WHERE id = $1 AND app_scope_id = $2', [id.data, req.params.scopeId])
        if (!r.rows[0]) throw notFound()
        return forApp(r.rows[0])
      })
    })

    // What the person who followed the address is asked.
    app.get<{ Params: { pickId: string } }>('/picks/:pickId', async (req) => {
      const actor = actorOf(req)
      const id = z.uuid().safeParse(req.params.pickId)
      if (!id.success) throw notFound()
      const r = await db.query<PickRow & { app_name: string; app_state: string; website: string | null }>(
        `SELECT p.*, s.label AS app_name, a.website, ${APP_STATE('$2', '$3')} AS app_state FROM file_pick p
         JOIN connected_app a ON a.scope_id = p.app_scope_id JOIN storage_scope s ON s.id = a.scope_id WHERE p.id = $1`,
        [id.data, actor.principalId, config.sharedApps],
      )
      const p = r.rows[0]
      if (!p) throw notFound()
      return {
        id: p.id,
        app: { id: p.app_scope_id, name: p.app_name, state: p.app_state },
        state: stateOf(p),
        days: p.days,
        accept: p.accept,
        ...(p.note ? { note: p.note } : {}),
        ...(p.record ? { record: p.record.label ?? `${p.record.type} ${p.record.id}` } : {}),
        // Checked again: the app's website may have changed since.
        ...(p.return_url && onSite(p.return_url, p.website) ? { returnUrl: p.return_url } : {}),
        expiresAt: new Date(p.expires_at).toISOString(),
      }
    })
  }
