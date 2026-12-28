import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { noteActivity } from '../activity.ts'
import { answersWhere, toAnswer, toVisitor } from '../answers.ts'
import { actorOf, parse, type Deps } from '../app.ts'
import { requireEditor } from '../auth.ts'
import { member } from '../departments.ts'
import { liveEntry } from '../entries.ts'
import { ApiError, conflict } from '../errors.ts'
import { emit } from '../events.ts'
import { clientIp, enforce, RateLimiter } from '../ratelimit.ts'
import { deliveryAnswers } from '../sent-receipts.ts'
import { resolveDelivery } from '../deliveries.ts'
import { DELIVERY_FILES } from './deliveries.ts'
import { resolveLink } from './links.ts'

/**
 * Client approval (migration 0080). Whoever opens a review link that asks for it approves the version
 * they were shown, or asks for changes. The answer is tied to that version and its digest, and is
 * never edited: answering again adds another.
 */
const Said = z
  .object({
    id: z.uuid(),
    answer: z.enum(['approved', 'changes']),
    name: z.string().trim().min(1).max(80),
    note: z.string().trim().max(2000).optional(),
  })
  .strict()
const saysWhat = (a: { answer: string; note?: string }) => a.answer === 'approved' || !!a.note
const why = { path: ['note'], message: 'say what should change' }
/** With the version the visitor was looking at. */
const NewAnswer = Said.extend({ versionId: z.uuid() }).refine(saysWhat, why)
/** With every version the page of the delivery showed. */
const DeliveryAnswer = Said.extend({ versionIds: z.array(z.uuid()).min(1).max(DELIVERY_FILES) }).refine(saysWhat, why)

/** Most answers one link can collect, so a leaked link cannot fill the database. */
const LINK_ANSWERS = 200

export const answerRoutes =
  ({ db, config }: Deps): FastifyPluginAsync =>
  async (app) => {
    const perIp = new RateLimiter(db, 'link-answer', 30, 3600_000)

    // Every answer about a file, those given through links that have ended included.
    app.get<{ Params: { scopeId: string; itemId: string } }>('/scopes/:scopeId/items/:itemId/answers', async (req) => {
      const actor = actorOf(req)
      const { scopeId, itemId } = req.params
      return db.tx(async (q) => {
        await requireEditor(q, actor, scopeId, 'read')
        const file = await liveEntry(q, scopeId, itemId, member(actor, 'editor'))
        return { items: (await answersWhere(q, scopeId, 'a.file_id = $2', [file.id])).map(toAnswer) }
      })
    })

    app.post<{ Params: { token: string } }>('/links/:token/answers', async (req, reply) => {
      const body = parse(NewAnswer, req.body)
      await enforce(perIp, clientIp(req, config.clientIpHeader))
      const saved = await db.tx(async (q) => {
        const { link, version, name } = await resolveLink(q, req, req.params.token)
        if (link.kind !== 'review' || !link.answers) throw new ApiError(404, 'answers_off', 'This link does not ask for an answer.')
        await q.query(`SELECT 1 FROM file_link WHERE scope_id = $1 AND id = $2 FOR UPDATE`, [link.scope_id, link.id])
        // The same answer sent again, because its first reply was lost.
        const [before] = await answersWhere(q, link.scope_id, 'a.id = $2', [body.id], 1)
        if (before) {
          if (before.link_id !== link.id || before.version_id !== body.versionId || before.answer !== body.answer)
            throw conflict('duplicate', 'That answer was already saved.')
          return before
        }
        if (body.versionId !== version.id)
          throw conflict('version_changed', 'This link now shows a newer version. Look at it before you answer.')
        const n = await q.query<{ n: number }>(`SELECT count(*)::int AS n FROM link_answer WHERE scope_id = $1 AND link_id = $2`, [
          link.scope_id,
          link.id,
        ])
        if (n.rows[0]!.n >= LINK_ANSWERS) throw conflict('link_full', 'This link has reached its limit of answers.')
        await q.query(
          `INSERT INTO link_answer (scope_id, id, link_id, file_id, version_id, sha256, file_name, answer, name, note)
           SELECT v.scope_id, $2, $3, v.file_id, v.id, c.sha256, $5, $6, $7, $8
           FROM file_version v JOIN content c ON c.scope_id = v.scope_id AND c.id = v.content_id WHERE v.scope_id = $1 AND v.id = $4`,
          [link.scope_id, body.id, link.id, version.id, name, body.answer, body.name, body.note || null],
        )
        const [row] = await answersWhere(q, link.scope_id, 'a.id = $2', [body.id], 1)
        await noteActivity(q, link.scope_id, null, body.answer === 'approved' ? 'review.approved' : 'review.changes', link.file_id, {
          version: Number(row!.sequence),
        })
        await emit(q, link.scope_id, 'review.answered', link.file_id, { versionId: version.id, linkId: link.id, answer: body.answer })
        return row!
      })
      return reply.code(201).send(toVisitor(saved))
    })

    // One answer for everything in a delivery, about exactly the files its page showed.
    app.post<{ Params: { token: string } }>('/links/delivery/:token/answers', async (req, reply) => {
      const body = parse(DeliveryAnswer, req.body)
      await enforce(perIp, clientIp(req, config.clientIpHeader))
      const saved = await db.tx(async (q) => {
        const { delivery: d, files } = await resolveDelivery(q, req, req.params.token)
        if (!d.answers) throw new ApiError(404, 'answers_off', 'This link does not ask for an answer.')
        await q.query(`SELECT 1 FROM delivery WHERE scope_id = $1 AND id = $2 FOR UPDATE`, [d.scope_id, d.id])
        const all = await deliveryAnswers(q, d.scope_id, d.id)
        const before = all.find((a) => a.id === body.id.toLowerCase())
        if (before) {
          if (before.answer !== body.answer) throw conflict('duplicate', 'That answer was already saved.')
          return before
        }
        const shown = new Set(body.versionIds.map((v) => v.toLowerCase()))
        if (shown.size !== files.length || files.some((f) => !shown.has(f.version.id)))
          throw conflict('files_changed', 'The files in this link have changed. Look at them again before you answer.')
        if (all.length >= LINK_ANSWERS) throw conflict('link_full', 'This link has reached its limit of answers.')
        const r = await q.query(
          `INSERT INTO delivery_answer (scope_id, id, delivery_id, answer, name, note) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`,
          [d.scope_id, body.id, d.id, body.answer, body.name, body.note || null],
        )
        if (!r.rowCount) throw conflict('duplicate', 'That answer was already saved.')
        await q.query(
          `INSERT INTO delivery_answer_item (scope_id, answer_id, file_id, version_id, sha256, name)
           SELECT i.scope_id, $3, i.file_id, i.version_id, c.sha256, i.name FROM delivery_item i
           JOIN file_version v ON v.scope_id = i.scope_id AND v.id = i.version_id JOIN content c ON c.scope_id = v.scope_id AND c.id = v.content_id
           WHERE i.scope_id = $1 AND i.delivery_id = $2 AND i.version_id = ANY($4::uuid[])`,
          [d.scope_id, d.id, body.id, files.map((f) => f.version.id)],
        )
        const only = files.length === 1 ? files[0]!.item.file_id : null
        await noteActivity(q, d.scope_id, null, body.answer === 'approved' ? 'delivery.approved' : 'delivery.changes', only, { delivery: d.id }, d.title)
        return (await deliveryAnswers(q, d.scope_id, d.id)).find((a) => a.id === body.id.toLowerCase())!
      })
      return reply.code(201).send({ answer: saved.answer, name: saved.name, createdAt: saved.createdAt })
    })
  }
