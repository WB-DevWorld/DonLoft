import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { noteActivity } from '../activity.ts'
import { actorOf, parse, type Deps } from '../app.ts'
import { requireEditor, requireRole, type Actor } from '../auth.ts'
import type { Queryable } from '../db.ts'
import { inDepartment, member, roleFor } from '../departments.ts'
import { ApiError, badRequest, conflict, notFound } from '../errors.ts'
import { FIRST_REVIEW, resolveLink } from './links.ts'
import { liveVersion } from './versions.ts'

/**
 * Review comments (migration 0009). The workspace comments on any version of its files and can
 * share a thread with everyone on the file's review link. Anyone with a review link that allows
 * comments starts threads and replies on that link's version; only the workspace resolves them.
 */
const unit = z.number().min(0).max(1)
const Anchor = z
  .object({ page: z.number().int().min(1).max(10000), x: unit, y: unit, width: unit, height: unit })
  .strict()
  .refine((a) => a.x + a.width <= 1 && a.y + a.height <= 1, 'outside the page')
  .refine((a) => (a.width === 0) === (a.height === 0), 'a point or an area')
const Text = z.string().trim().min(1).max(2000)
const NewThread = z.object({ id: z.uuid(), messageId: z.uuid(), text: Text, anchor: Anchor.optional() }).strict()
const OwnerThread = NewThread.extend({ itemId: z.uuid(), versionId: z.uuid(), shared: z.boolean().default(false) }).strict()
const Reply = z.object({ id: z.uuid(), text: Text }).strict()
const ThreadQuery = z.object({ itemId: z.uuid().optional(), resolved: z.enum(['true', 'false']).optional() })
const Status = z.object({ resolved: z.boolean() }).strict()

/** Most threads one review link can collect, so a leaked link cannot fill the database. */
const LINK_THREADS = 500
const THREAD_MESSAGES = 200

interface ThreadRow {
  id: string
  file_id: string
  version_id: string
  room: string | null
  anchor: object | null
  resolved: boolean
  created_at: Date
}
interface MessageRow {
  id: string
  thread_id: string
  author: 'owner' | 'reviewer'
  body: string
  created_at: Date
}

async function threadsWhere(q: Queryable, scopeId: string, where: string, args: unknown[]) {
  const t = await q.query<ThreadRow>(
    `SELECT t.id, t.file_id, t.version_id, l.token AS room, t.anchor, t.resolved, t.created_at
     FROM comment_thread t
     JOIN entry e ON e.scope_id = t.scope_id AND e.id = t.file_id AND e.state <> 'purged'
     LEFT JOIN file_link l ON l.scope_id = t.scope_id AND l.id = t.link_id
     WHERE t.scope_id = $1 AND ${where} ORDER BY t.created_at`,
    [scopeId, ...args],
  )
  if (!t.rows.length) return []
  const m = await q.query<MessageRow>(
    `SELECT id, thread_id, author, body, created_at FROM comment_message
     WHERE scope_id = $1 AND thread_id = ANY($2::uuid[]) ORDER BY created_at, id`,
    [scopeId, t.rows.map((r) => r.id)],
  )
  const said = new Map<string, MessageRow[]>()
  for (const x of m.rows) said.set(x.thread_id, [...(said.get(x.thread_id) ?? []), x])
  return t.rows.map((r) => ({
    id: r.id,
    itemId: r.file_id,
    versionId: r.version_id,
    ...(r.room ? { room: r.room } : {}),
    ...(r.anchor ? { anchor: r.anchor } : {}),
    resolved: r.resolved,
    createdAt: r.created_at.toISOString(),
    messages: (said.get(r.id) ?? []).map((x) => ({ id: x.id, author: x.author, text: x.body, createdAt: x.created_at.toISOString() })),
  }))
}

async function addMessage(q: Queryable, scopeId: string, threadId: string, id: string, author: string, text: string, principalId?: string) {
  const n = await q.query<{ n: number }>(`SELECT count(*)::int AS n FROM comment_message WHERE scope_id = $1 AND thread_id = $2`, [
    scopeId,
    threadId,
  ])
  if (n.rows[0]!.n >= THREAD_MESSAGES) throw conflict('thread_full', 'This thread is full. Start a new one.')
  const r = await q.query(
    `INSERT INTO comment_message (scope_id, id, thread_id, author, principal_id, body) VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT DO NOTHING`,
    [scopeId, id, threadId, author, principalId ?? null, text],
  )
  if (!r.rowCount) throw conflict('duplicate', 'That comment was already saved.')
}

export const commentRoutes =
  ({ db }: Deps): FastifyPluginAsync =>
  async (app) => {
    type S = { scopeId: string }
    type T = S & { threadId: string }
    const uuid = (id: string) => {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw notFound()
    }
    async function ownThread(q: Queryable, actor: Actor, scopeId: string, threadId: string) {
      uuid(threadId)
      const r = await q.query<{ id: string; resolved: boolean; link_id: string | null; live: boolean; department_id: string | null }>(
        `SELECT t.id, t.resolved, t.link_id, e.department_id,
           (t.link_id IS NULL OR EXISTS (SELECT 1 FROM file_link l WHERE l.scope_id = t.scope_id AND l.id = t.link_id
              AND l.revoked_at IS NULL AND l.expires_at > now())) AS live
         FROM comment_thread t JOIN entry e ON e.scope_id = t.scope_id AND e.id = t.file_id AND e.state = 'active'
         WHERE t.scope_id = $1 AND t.id = $2 FOR UPDATE OF t`,
        [scopeId, threadId],
      )
      if (!r.rows[0]) throw notFound()
      await roleFor(q, scopeId, r.rows[0].department_id, member(actor, 'editor'))
      return r.rows[0]
    }

    // The workspace's own view: every thread on its files, or on one file, or only the open ones.
    // A workspace collects answered threads for years, so the page asks for those of one file only.
    app.get<{ Params: S; Querystring: Record<string, string> }>('/scopes/:scopeId/threads', async (req) => {
      const actor = actorOf(req)
      const p = parse(ThreadQuery, req.query)
      return db.tx(async (q) => {
        await requireRole(q, actor, req.params.scopeId, 'viewer')
        const where = [inDepartment('e.scope_id', 'e.department_id', '$2')]
        const args: unknown[] = [actor.principalId]
        if (p.itemId) where.push(`t.file_id = $${args.push(p.itemId) + 1}`)
        if (p.resolved) where.push(p.resolved === 'true' ? 't.resolved' : 'NOT t.resolved')
        return { items: await threadsWhere(q, req.params.scopeId, where.join(' AND '), args) }
      })
    })

    app.post<{ Params: S }>('/scopes/:scopeId/threads', async (req, reply) => {
      const actor = actorOf(req)
      const body = parse(OwnerThread, req.body)
      const { scopeId } = req.params
      const out = await db.tx(async (q) => {
        await requireEditor(q, actor, scopeId)
        await liveVersion(q, scopeId, body.itemId, body.versionId, member(actor, 'editor'), true)
        let linkId: string | null = null
        if (body.shared) {
          const l = await q.query<{ id: string }>(
            `SELECT l.id FROM file_link l WHERE l.scope_id = $1 AND l.file_id = $2 AND l.kind = 'review' AND l.comments
               AND l.version_id = $3 AND l.revoked_at IS NULL AND l.expires_at > now()
             ORDER BY ${FIRST_REVIEW} LIMIT 1`,
            [scopeId, body.itemId, body.versionId],
          )
          if (!l.rows[0]) throw conflict('review_changed', 'The review link changed. Check who can see your comment.')
          linkId = l.rows[0].id
        }
        const r = await q.query(
          `INSERT INTO comment_thread (scope_id, id, file_id, version_id, link_id, anchor) VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT DO NOTHING`,
          [scopeId, body.id, body.itemId, body.versionId, linkId, body.anchor ? JSON.stringify(body.anchor) : null],
        )
        if (!r.rowCount) throw conflict('duplicate', 'That thread was already saved.')
        await addMessage(q, scopeId, body.id, body.messageId, 'owner', body.text, actor.principalId)
        return (await threadsWhere(q, scopeId, 't.id = $2', [body.id]))[0]
      })
      return reply.code(201).send(out)
    })

    app.post<{ Params: T }>('/scopes/:scopeId/threads/:threadId/messages', async (req, reply) => {
      const actor = actorOf(req)
      const body = parse(Reply, req.body)
      const { scopeId, threadId } = req.params
      await db.tx(async (q) => {
        await requireEditor(q, actor, scopeId)
        const t = await ownThread(q, actor, scopeId, threadId)
        if (t.resolved) throw conflict('resolved', 'Reopen this thread before you reply.')
        if (!t.live) throw conflict('review_ended', 'This review has ended.')
        await addMessage(q, scopeId, threadId, body.id, 'owner', body.text, actor.principalId)
      })
      return reply.code(201).send({ id: body.id })
    })

    app.put<{ Params: T }>('/scopes/:scopeId/threads/:threadId', async (req) => {
      const actor = actorOf(req)
      const body = parse(Status, req.body)
      const { scopeId, threadId } = req.params
      return db.tx(async (q) => {
        await requireEditor(q, actor, scopeId)
        await ownThread(q, actor, scopeId, threadId)
        await q.query(`UPDATE comment_thread SET resolved = $3 WHERE scope_id = $1 AND id = $2`, [scopeId, threadId, body.resolved])
        return { id: threadId, resolved: body.resolved }
      })
    })

    // Reviewers, through the link itself. No sign-in; only threads on this link are visible.
    async function reviewLink(q: Queryable, req: FastifyRequest<{ Params: { token: string } }>) {
      const { link, version } = await resolveLink(q, req, req.params.token)
      if (link.kind !== 'review' || link.mode !== 'pinned' || !link.comments)
        throw new ApiError(404, 'comments_off', 'Comments are not open on this link.')
      return { link, version }
    }

    app.get<{ Params: { token: string } }>('/links/:token/threads', async (req) =>
      db.tx(async (q) => {
        const { link } = await reviewLink(q, req)
        const items = await threadsWhere(q, link.scope_id, 't.link_id = $2', [link.id])
        // Reviewers see the room, not the token or the file's ID.
        return { items: items.map(({ itemId: _, room: __, ...t }) => t) }
      }),
    )

    app.post<{ Params: { token: string } }>('/links/:token/threads', async (req, reply) => {
      const body = parse(NewThread, req.body)
      await db.tx(async (q) => {
        const { link, version } = await reviewLink(q, req)
        await q.query(`SELECT 1 FROM file_link WHERE scope_id = $1 AND id = $2 FOR UPDATE`, [link.scope_id, link.id])
        const n = await q.query<{ n: number }>(`SELECT count(*)::int AS n FROM comment_thread WHERE scope_id = $1 AND link_id = $2`, [
          link.scope_id,
          link.id,
        ])
        if (n.rows[0]!.n >= LINK_THREADS) throw conflict('link_full', 'This review has reached its comment limit.')
        if (body.anchor && body.anchor.page > 1 && !/pdf/i.test(version.media_type))
          throw badRequest('invalid_anchor', 'Choose a point or area inside this page.')
        const r = await q.query(
          `INSERT INTO comment_thread (scope_id, id, file_id, version_id, link_id, anchor) VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT DO NOTHING`,
          [link.scope_id, body.id, link.file_id, version.id, link.id, body.anchor ? JSON.stringify(body.anchor) : null],
        )
        if (!r.rowCount) throw conflict('duplicate', 'That thread was already saved.')
        await addMessage(q, link.scope_id, body.id, body.messageId, 'reviewer', body.text)
        await noteActivity(q, link.scope_id, null, 'comment.added', link.file_id)
      })
      return reply.code(201).send({ id: body.id })
    })

    app.post<{ Params: { token: string; threadId: string } }>('/links/:token/threads/:threadId/messages', async (req, reply) => {
      const body = parse(Reply, req.body)
      uuid(req.params.threadId)
      await db.tx(async (q) => {
        const { link } = await reviewLink(q, req)
        const t = await q.query<{ resolved: boolean }>(
          `SELECT resolved FROM comment_thread WHERE scope_id = $1 AND id = $2 AND link_id = $3 FOR UPDATE`,
          [link.scope_id, req.params.threadId, link.id],
        )
        if (!t.rows[0]) throw notFound()
        if (t.rows[0].resolved) throw conflict('resolved', 'The owner must reopen this thread before you can reply.')
        await addMessage(q, link.scope_id, req.params.threadId, body.id, 'reviewer', body.text)
      })
      return reply.code(201).send({ id: body.id })
    })
  }
