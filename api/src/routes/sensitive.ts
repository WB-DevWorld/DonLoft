import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { noteActivity } from '../activity.ts'
import { actorOf, parse, type Deps } from '../app.ts'
import { requireEditor, requireRole } from '../auth.ts'
import { member } from '../departments.ts'
import { BELOW } from '../ended.ts'
import { liveEntry, lockTree, toEntry } from '../entries.ts'
import { ApiError, conflict } from '../errors.ts'
import { emit } from '../events.ts'
import { once } from '../idempotency.ts'
import { closeSensitive } from '../sensitive.ts'
import { cutAbove, grantsAbove } from '../shares.ts'
import { checkRevision } from './lifecycle.ts'
import { ifMatch } from './sharing.ts'

/** Marking identity, money and legal files, and seeing who opened them (docs/sensitive-files.md). */
const Body = z.object({ kind: z.enum(['identity', 'money', 'legal']).nullable() }).strict()

export const sensitiveRoutes =
  ({ db }: Deps): FastifyPluginAsync =>
  async (app) => {
    type P = { scopeId: string; itemId: string }

    // Editors may protect something. Only an owner or manager may take the protection off.
    app.put<{ Params: P }>('/scopes/:scopeId/items/:itemId/sensitivity', async (req, reply) => {
      const actor = actorOf(req)
      const expected = ifMatch(req.headers['if-match'])
      const { kind } = parse(Body, req.body)
      const { scopeId, itemId } = req.params
      const out = await db.tx(async (q) => {
        const role = await requireEditor(q, actor, scopeId)
        if (!kind && role !== 'owner')
          throw new ApiError(403, 'managers_only', 'Only the owner or a manager of this workspace can take this mark off.')
        return once(q, actor, scopeId, 'setSensitivity', req.headers['idempotency-key'], { itemId, expected, kind }, async () => {
          await lockTree(q, scopeId)
          const item = await liveEntry(q, scopeId, itemId, member(actor, 'editor'))
          checkRevision(item, expected)
          // An app signs addresses for its own files itself, so DonLoft could not keep this promise there.
          const own = await q.query(`SELECT 1 FROM storage_scope WHERE id = $1 AND kind = 'application'`, [scopeId])
          if (own.rowCount) throw conflict('app_storage', 'Files in an app’s own storage can’t be marked as sensitive.')
          const was = item.sensitive
          if (!kind && was?.folder)
            throw conflict('marked_by_folder', `This is marked because it is in “${was.folder}”. Move it out first, or take the mark off that folder.`)
          if (!kind && !was) return { status: 200, body: toEntry(item, item.role!) }
          const reaches = kind ? [] : (await grantsAbove(q, scopeId, item.id)).map((g) => g.id)
          await q.query('UPDATE entry SET sensitivity = $3, revision = revision + 1, modified_at = now() WHERE scope_id = $1 AND id = $2', [
            scopeId,
            item.id,
            kind,
          ])
          if (kind && !was) await closeSensitive(q, scopeId, item.id)
          // Whoever a folder above it is shared with did not have it, and does not get it now.
          if (!kind) await cutAbove(q, scopeId, item.id, reaches)
          await q.query('UPDATE storage_scope SET policy_generation = policy_generation + 1 WHERE id = $1', [scopeId])
          await q.query(
            `INSERT INTO audit_event (scope_id, actor_id, action, target_id, decision, request_id, detail) VALUES ($1, $2, $3, $4, 'allowed', $5, $6)`,
            [scopeId, actor.principalId, kind ? 'sensitive.mark' : 'sensitive.unmark', item.id, req.id, JSON.stringify({ kind: kind ?? was!.kind })],
          )
          await noteActivity(q, scopeId, actor.principalId, kind ? 'item.labelled' : 'item.unlabelled', item.id, { kind: kind ?? was!.kind })
          await emit(q, scopeId, 'entry.updated', item.id)
          return { status: 200, body: toEntry(await liveEntry(q, scopeId, item.id, null), item.role!) }
        })
      })
      reply.header('ETag', `"${(out.body as { revision: number }).revision}"`)
      return reply.code(out.status).send(out.body)
    })

    // Who opened a labelled file, or anything in a labelled folder. For whoever answers for the files.
    app.get<{ Params: P }>('/scopes/:scopeId/items/:itemId/opens', async (req) => {
      const actor = actorOf(req)
      const { scopeId, itemId } = req.params
      return db.tx(async (q) => {
        await requireRole(q, actor, scopeId, 'owner', 'read')
        await liveEntry(q, scopeId, itemId, member(actor, 'owner'))
        const r = await q.query<{ file_id: string; name: string; who: string | null; how: 'download' | 'look'; at: Date; member: boolean }>(
          `${BELOW}
           SELECT a.target_id AS file_id, e.display_name AS name, p.display_name AS who, a.detail ->> 'how' AS how, a.at,
             EXISTS (SELECT 1 FROM scope_binding b WHERE b.scope_id = $1 AND b.principal_id = a.actor_id AND b.status = 'active') AS member
           FROM audit_event a JOIN down ON down.id = a.target_id JOIN entry e ON e.scope_id = $1 AND e.id = a.target_id
           LEFT JOIN principal p ON p.id = a.actor_id
           WHERE a.scope_id = $1 AND a.action = 'sensitive.open' ORDER BY a.at DESC, a.id LIMIT 200`,
          [scopeId, itemId],
        )
        return {
          items: r.rows.map((x) => ({
            fileId: x.file_id,
            fileName: x.name,
            name: x.who || 'Someone',
            member: x.member,
            how: x.how,
            at: new Date(x.at).toISOString(),
          })),
        }
      })
    })
  }
