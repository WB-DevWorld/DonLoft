import { createHash } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { actorOf, parse, type Deps } from '../app.ts'
import { CONFIRMED, requireRole, type Actor, type Role } from '../auth.ts'
import type { Queryable } from '../db.ts'
import { deliveryInDepartment, inDepartment, itemInDepartment } from '../departments.ts'
import { ApiError } from '../errors.ts'
import { readCookie, SESSION_COOKIE } from '../oidc.ts'
import { LIVE_GRANT } from '../shares.ts'
import type { TeamCheck } from '../teams.ts'

/**
 * What waits for this person in every workspace they are in: files that arrived through a file
 * request, comments nobody answered, what clients said about the current version of a file or about several
 * files in one link, people asking for access and people to let into a team. It shows only what the person could already see and act on. `mark` changes when anything in that
 * workspace changed, so an open page knows when to read it again without loading everything.
 */
const DAYS = 30
const Seen = z
  .object({
    scopeId: z.uuid(),
    kind: z.enum(['files', 'comments', 'answers']),
    itemId: z.uuid().optional(),
    /** Instead of the item, for answers about several files sent in one link. */
    deliveryId: z.uuid().optional(),
    until: z.iso.datetime(),
  })
  .strict()
  .refine((b) => !b.itemId !== !b.deliveryId && (!b.deliveryId || b.kind === 'answers'), 'Name one item, or one delivery with answers.')

interface Row {
  kind: 'files' | 'comments' | 'answers' | 'access' | 'members'
  answer?: 'approved' | 'changes'
  item_id: string | null
  delivery_id?: string
  name: string | null
  who: string | null
  count: number
  at: Date
}

/**
 * In a team, the person who looks after a file hears about it. When they are gone, the managers do.
 * A workspace of one's own has only its owner. $1 is the workspace, $2 the person.
 */
const minds = (who: string) => `($3 OR ${who} = $2 OR ($4 AND NOT EXISTS (
  SELECT 1 FROM scope_binding k WHERE k.scope_id = $1 AND k.status = 'active' AND k.principal_id = ${who})))`
const mine = (e: string) => minds(`coalesce(${e}.responsible_id, ${e}.created_by)`)
const seen = (kind: string, item: string) =>
  `coalesce((SELECT w.seen_at FROM waiting_seen w WHERE w.principal_id = $2 AND w.scope_id = $1 AND w.kind = '${kind}' AND w.item_id = ${item}), '-infinity')`
// Times leave the server in milliseconds, so they are compared in milliseconds too.
const ms = (at: string) => `date_trunc('milliseconds', ${at})`

async function waitingIn(q: Queryable, actor: Actor, s: { id: string; kind: string; role: Role; sharing: boolean }) {
  const personal = s.kind !== 'organization'
  const args = [s.id, actor.principalId, personal, s.role === 'owner']
  const files = await q.query<Row>(
    `SELECT 'files' AS kind, f.id AS item_id, f.display_name AS name, NULL AS who, count(*)::int AS count, max(a.at) AS at
     FROM activity a
     JOIN entry e ON e.scope_id = a.scope_id AND e.id = a.item_id AND e.state = 'active'
     JOIN entry f ON f.scope_id = e.scope_id AND f.id = e.parent_id AND f.state = 'active'
     WHERE a.scope_id = $1 AND a.action = 'request.received' AND a.at > now() - interval '${DAYS} days'
       AND ${inDepartment('f.scope_id', 'f.department_id', '$2')} AND ${mine('e')} AND ${ms('a.at')} > ${seen('files', 'f.id')}
     GROUP BY f.id, f.display_name`,
    args,
  )
  // Waiting until the workspace answers or resolves the thread, or the person is done with it.
  const comments = await q.query<Row>(
    `SELECT 'comments' AS kind, e.id AS item_id, e.display_name AS name, NULL AS who, count(*)::int AS count, max(m.created_at) AS at
     FROM comment_thread t
     JOIN entry e ON e.scope_id = t.scope_id AND e.id = t.file_id AND e.state = 'active'
     JOIN LATERAL (SELECT c.author, c.created_at FROM comment_message c WHERE c.scope_id = t.scope_id AND c.thread_id = t.id
       ORDER BY c.created_at DESC, c.id DESC LIMIT 1) m ON m.author = 'reviewer'
     WHERE t.scope_id = $1 AND NOT t.resolved AND m.created_at > now() - interval '${DAYS} days'
       AND ${inDepartment('e.scope_id', 'e.department_id', '$2')} AND ${mine('e')} AND ${ms('m.created_at')} > ${seen('comments', 'e.id')}
     GROUP BY e.id, e.display_name`,
    args,
  )
  // What clients answered is for those who may edit the file. A newer version is the reply to it.
  const answers = await q.query<Row>(
    `SELECT 'answers' AS kind, e.id AS item_id, e.display_name AS name, count(*)::int AS count, max(l.created_at) AS at,
       (array_agg(l.name ORDER BY l.created_at DESC, l.id))[1] AS who, (array_agg(l.answer ORDER BY l.created_at DESC, l.id))[1] AS answer
     FROM link_answer l JOIN entry e ON e.scope_id = l.scope_id AND e.id = l.file_id AND e.state = 'active' AND e.current_version_id = l.version_id
     WHERE l.scope_id = $1 AND $5 AND l.created_at > now() - interval '${DAYS} days'
       AND ${inDepartment('e.scope_id', 'e.department_id', '$2')} AND ${mine('e')} AND ${ms('l.created_at')} > ${seen('answers', 'e.id')}
     GROUP BY e.id, e.display_name`,
    [...args, s.role !== 'viewer'],
  )
  // About several files in one link: for whoever sent it, with the same view as its receipt.
  const sent = await q.query<Row>(
    `SELECT 'answers' AS kind, NULL AS item_id, d.id AS delivery_id, d.title AS name, count(*)::int AS count, max(a.created_at) AS at,
       (array_agg(a.name ORDER BY a.created_at DESC, a.id))[1] AS who, (array_agg(a.answer ORDER BY a.created_at DESC, a.id))[1] AS answer
     FROM delivery_answer a JOIN delivery d ON d.scope_id = a.scope_id AND d.id = a.delivery_id
     LEFT JOIN waiting_seen_delivery w ON w.principal_id = $2 AND w.scope_id = d.scope_id AND w.delivery_id = d.id
     WHERE a.scope_id = $1 AND $5 AND a.created_at > now() - interval '${DAYS} days'
       AND ${deliveryInDepartment('$2')} AND ${minds('d.created_by')} AND ${ms('a.created_at')} > coalesce(w.seen_at, '-infinity')
     GROUP BY d.id, d.title`,
    [...args, s.role !== 'viewer'],
  )
  const rows = [...files.rows, ...comments.rows, ...answers.rows, ...sent.rows]
  if (s.sharing)
    rows.push(
      ...(
        await q.query<Row>(
          `SELECT 'access' AS kind, (array_agg(r.item_id ORDER BY r.created_at DESC))[1] AS item_id,
             (array_agg(e.display_name ORDER BY r.created_at DESC))[1] AS name,
             (array_agg(coalesce(p.display_name, 'Someone') ORDER BY r.created_at DESC))[1] AS who, count(*)::int AS count, max(r.created_at) AS at
           FROM access_request r JOIN entry e ON e.scope_id = r.scope_id AND e.id = r.item_id AND e.state = 'active'
           JOIN principal p ON p.id = r.principal_id AND p.status = 'active'
           WHERE r.scope_id = $1 AND r.state = 'pending' AND ${inDepartment('e.scope_id', 'e.department_id', '$2')}
           HAVING count(*) > 0`,
          [s.id, actor.principalId],
        )
      ).rows,
    )
  if (!personal && s.role === 'owner')
    rows.push(
      ...(
        await q.query<Row>(
          `SELECT 'members' AS kind, NULL AS item_id, NULL AS name,
             (array_agg(coalesce(p.display_name, 'Someone') ORDER BY b.confirmed_at DESC NULLS LAST, p.id))[1] AS who, count(*)::int AS count, coalesce(max(b.confirmed_at), now()) AS at
           FROM scope_binding b JOIN principal p ON p.id = b.principal_id AND p.status = 'active'
           WHERE b.scope_id = $1 AND b.status = 'pending' HAVING count(*) > 0`,
          [s.id],
        )
      ).rows,
    )
  return rows
}

/** Differs from the last one when the workspace's history, its comments or, in one's own, what others shared changed. */
async function markOf(q: Queryable, actor: Actor, s: { id: string; kind: string }, rows: Row[]) {
  const r = await q.query<{ mark: string | null }>(
    `SELECT concat_ws('|',
       (SELECT string_agg(x.id::text, ',') FROM (SELECT a.id FROM activity a
          WHERE a.scope_id = $1 AND ${itemInDepartment('a.scope_id', 'a.item_id', '$2')} ORDER BY a.at DESC, a.id LIMIT 20) x),
       (SELECT max(m.created_at)::text FROM comment_message m WHERE m.scope_id = $1),
       (SELECT string_agg(g.id::text || g.role || e.revision, ',' ORDER BY g.id) FROM access_grant g
          JOIN entry e ON e.scope_id = g.scope_id AND e.id = g.file_id AND e.state = 'active'
          JOIN storage_scope o ON o.id = g.scope_id AND o.state = 'active'
          WHERE $3 AND g.principal_id = $2 AND ${LIVE_GRANT})) AS mark`,
    [s.id, actor.principalId, s.kind !== 'organization'],
  )
  // When a member was last confirmed says nothing new about the workspace.
  const waiting = rows.map((x) => [x.kind, x.item_id ?? x.delivery_id, x.who, x.count, x.kind === 'members' ? 0 : new Date(x.at).getTime()])
  return createHash('sha256').update(JSON.stringify([r.rows[0]?.mark, waiting])).digest('base64url').slice(0, 22)
}

export const waitingRoutes =
  ({ db }: Deps, checkTeam: TeamCheck): FastifyPluginAsync =>
  async (app) => {
    const person = (actor: Actor) => {
      if (actor.app) throw new ApiError(403, 'people_only', 'Only people have a list of what waits for them.')
      return actor
    }

    app.get('/waiting', async (req) => {
      const actor = person(actorOf(req))
      await checkTeam(readCookie(req, SESSION_COOKIE), actor)
      return db.tx(async (q) => {
        const scopes = await q.query<{ id: string; kind: string; role: Role; sharing: boolean }>(
          `SELECT s.id, s.kind, b.role, b.role = 'owner' OR (b.role = 'editor'
             AND NOT EXISTS (SELECT 1 FROM team_settings t WHERE t.scope_id = s.id AND t.outside_sharing = 'managers')) AS sharing
           FROM storage_scope s JOIN scope_binding b ON b.scope_id = s.id AND b.principal_id = $1 AND b.status = 'active'
           -- A suspended or closing workspace can't be changed, so nothing in it waits for an answer.
           WHERE s.state = 'active' AND s.kind IN ('personal', 'organization') AND ${CONFIRMED} ORDER BY s.kind = 'personal' DESC, s.id`,
          [actor.principalId],
        )
        const marks: { scopeId: string; mark: string }[] = []
        const items = []
        for (const s of scopes.rows) {
          const rows = await waitingIn(q, actor, s)
          marks.push({ scopeId: s.id, mark: await markOf(q, actor, s, rows) })
          for (const x of rows)
            items.push({
              kind: x.kind,
              scopeId: s.id,
              count: x.count,
              at: new Date(x.at).toISOString(),
              ...(x.item_id ? { itemId: x.item_id } : {}),
              ...(x.delivery_id ? { deliveryId: x.delivery_id } : {}),
              ...(x.name ? { name: x.name } : {}),
              ...(x.who ? { who: x.who } : {}),
              ...(x.answer ? { answer: x.answer } : {}),
            })
        }
        items.sort((a, b) => b.at.localeCompare(a.at))
        return { items, scopes: marks }
      })
    })

    // Looked at, or done with: everything up to `until`. What arrives later waits again.
    app.post('/waiting/seen', async (req, reply) => {
      const actor = person(actorOf(req))
      const b = parse(Seen, req.body)
      await checkTeam(readCookie(req, SESSION_COOKIE), actor)
      await db.tx(async (q) => {
        await requireRole(q, actor, b.scopeId, 'viewer')
        for (const table of ['waiting_seen', 'waiting_seen_delivery'])
          await q.query(`DELETE FROM ${table} WHERE principal_id = $1 AND seen_at < now() - interval '${DAYS} days'`, [actor.principalId])
        // What is not there, or not theirs to see, is left out without saying so.
        if (b.deliveryId) {
          await q.query(
            `INSERT INTO waiting_seen_delivery AS w (principal_id, scope_id, delivery_id, seen_at)
             SELECT $1, d.scope_id, d.id, least($4::timestamptz, now()) FROM delivery d
             WHERE d.scope_id = $2 AND d.id = $3 AND ${deliveryInDepartment('$1')}
             ON CONFLICT (principal_id, scope_id, delivery_id) DO UPDATE SET seen_at = greatest(w.seen_at, EXCLUDED.seen_at)`,
            [actor.principalId, b.scopeId, b.deliveryId, b.until],
          )
          return
        }
        await q.query(
          `INSERT INTO waiting_seen AS w (principal_id, scope_id, kind, item_id, seen_at)
           SELECT $1, e.scope_id, $4, e.id, least($5::timestamptz, now()) FROM entry e
           WHERE e.scope_id = $2 AND e.id = $3 AND ${inDepartment('e.scope_id', 'e.department_id', '$1')}
           ON CONFLICT (principal_id, scope_id, kind, item_id) DO UPDATE SET seen_at = greatest(w.seen_at, EXCLUDED.seen_at)`,
          [actor.principalId, b.scopeId, b.itemId, b.kind, b.until],
        )
      })
      return reply.code(204).send()
    })
  }
