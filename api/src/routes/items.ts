import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { actorOf, parse, type Deps } from '../app.ts'
import { requireRole } from '../auth.ts'
import type { Queryable } from '../db.ts'
import {
  decodeCursor,
  encodeCursor,
  ENTRY_COLUMNS,
  ENTRY_FROM,
  liveEntry,
  lockTree,
  marksFor,
  requireFolder,
  toEntry,
  type EntryRow,
} from '../entries.ts'
import { conflict } from '../errors.ts'
import { once } from '../idempotency.ts'
import { cleanName } from '../names.ts'

const ListQuery = z.object({
  view: z.enum(['private', 'all', 'shared', 'public', 'starred', 'recent', 'trash']).default('private'),
  parentId: z.uuid().optional(),
  query: z.string().min(1).max(256).optional(),
  kind: z.enum(['file', 'folder']).optional(),
  cursor: z.string().min(1).max(4096).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
})
const Marks = z
  .object({
    starred: z.boolean().optional(),
    color: z.string().min(1).max(32).nullable().optional(),
    tags: z.array(z.string().trim().min(1).max(64)).max(15).optional(),
  })
  .strict()
const NewFolder = z.object({ name: z.string().min(1).max(255), parentId: z.uuid().nullable() }).strict()

type ScopeParams = { scopeId: string }
type ItemParams = { scopeId: string; itemId: string }

/** Escape LIKE wildcards so a search for "50%" means the literal text. */
const likeText = (s: string) => s.replace(/[\\%_]/g, (m) => `\\${m}`)

export const itemRoutes =
  ({ db }: Deps): FastifyPluginAsync =>
  async (app) => {
    app.get<{ Params: ScopeParams; Querystring: Record<string, string> }>('/scopes/:scopeId/items', async (req) => {
      const actor = actorOf(req)
      const p = parse(ListQuery, req.query)
      return db.tx(async (q) => {
        const role = await requireRole(q, actor, req.params.scopeId, 'viewer')
        // Shared and public lists live under /shared and publications; recent is sorted client-side.
        const live = p.view === 'all' || p.view === 'starred' || (p.view === 'private' && p.query)
        if (!live && p.view !== 'private' && p.view !== 'trash') return { items: [] }
        const params: unknown[] = [req.params.scopeId]
        const where: string[] = []
        let from: string
        if (p.view === 'trash') {
          // Trash lists the items that were trashed directly, not their hidden descendants.
          from = ENTRY_FROM
          where.push('e.scope_id = $1', `e.state = 'trashed'`)
        } else if (live) {
          // Every live item (all, starred, or a search): walk down from the root through active entries only.
          from = `(WITH RECURSIVE live AS (
              SELECT scope_id, id FROM entry WHERE scope_id = $1 AND parent_id IS NULL AND state = 'active'
              UNION ALL
              SELECT c.scope_id, c.id FROM entry c JOIN live ON c.scope_id = live.scope_id AND c.parent_id = live.id
              WHERE c.state = 'active'
            ) SELECT * FROM live) l JOIN ${ENTRY_FROM} ON e.scope_id = l.scope_id AND e.id = l.id`
          where.push('TRUE')
          if (p.query) {
            params.push(`%${likeText(p.query.trim().normalize('NFC').toLowerCase())}%`)
            where.push(`e.normalized_name LIKE $${params.length}`)
          }
          if (p.view === 'starred') {
            params.push(actor.principalId)
            where.push(`EXISTS (SELECT 1 FROM entry_mark m WHERE m.scope_id = e.scope_id AND m.entry_id = e.id
              AND m.principal_id = $${params.length} AND m.starred)`)
          }
        } else {
          const parent = p.parentId ? await requireFolder(q, req.params.scopeId, p.parentId) : null
          from = ENTRY_FROM
          where.push('e.scope_id = $1', `e.state = 'active'`)
          if (parent) {
            params.push(parent)
            where.push(`e.parent_id = $${params.length}`)
          } else where.push('e.parent_id IS NULL')
        }
        if (p.kind) {
          params.push(p.kind)
          where.push(`e.kind = $${params.length}`)
        }
        // Folders first, then by name; the cursor is the last row's sort key.
        const after = decodeCursor(p.cursor)
        if (after) {
          params.push(after[0], after[1], after[2])
          const n = params.length
          where.push(`((e.kind = 'file')::int, e.normalized_name, e.id) > ($${n - 2}::int, $${n - 1}::text, $${n}::uuid)`)
        }
        params.push(p.limit + 1)
        const r = await q.query<EntryRow>(
          `SELECT ${ENTRY_COLUMNS} FROM ${from} WHERE ${where.join(' AND ')}
           ORDER BY (e.kind = 'file')::int, e.normalized_name, e.id LIMIT $${params.length}`,
          params,
        )
        const rows = r.rows.slice(0, p.limit)
        const last = rows.at(-1)
        const marks = await marksFor(q, req.params.scopeId, actor.principalId, rows.map((e) => e.id))
        return {
          items: rows.map((e) => toEntry(e, role, marks.get(e.id))),
          ...(r.rows.length > p.limit && last
            ? { nextCursor: encodeCursor([last.kind === 'file' ? 1 : 0, last.normalized_name, last.id]) }
            : {}),
        }
      })
    })

    app.post<{ Params: ScopeParams }>('/scopes/:scopeId/folders', async (req, reply) => {
      const actor = actorOf(req)
      const body = parse(NewFolder, req.body)
      const name = cleanName(body.name)
      const out = await db.tx(async (q) => {
        await requireRole(q, actor, req.params.scopeId, 'editor')
        return once(q, actor, req.params.scopeId, 'createFolder', req.headers['idempotency-key'], body, async () => {
          await lockTree(q, req.params.scopeId)
          const parentId = await requireFolder(q, req.params.scopeId, body.parentId)
          await assertNameFree(q, req.params.scopeId, parentId, name.normalized)
          const r = await q.query<EntryRow>(
            `INSERT INTO entry (scope_id, kind, parent_id, display_name, normalized_name, created_by)
             VALUES ($1, 'folder', $2, $3, $4, $5)
             RETURNING scope_id, id, kind, parent_id, display_name, normalized_name, state, revision,
               current_version_id, modified_at`,
            [req.params.scopeId, parentId, name.display, name.normalized, actor.principalId],
          )
          const e = r.rows[0]!
          await q.query(
            `INSERT INTO outbox (scope_id, resource_id, resource_revision, event_type)
             VALUES ($1, $2, $3, 'entry.created')`,
            [e.scope_id, e.id, e.revision],
          )
          return { status: 201, body: toEntry(e, 'owner') }
        })
      })
      reply.header('ETag', `"${(out.body as { revision: number }).revision}"`)
      return reply.code(out.status).send(out.body)
    })

    app.get<{ Params: ItemParams }>('/scopes/:scopeId/items/:itemId', async (req, reply) => {
      const actor = actorOf(req)
      const entry = await db.tx(async (q) => {
        const role = await requireRole(q, actor, req.params.scopeId, 'viewer')
        const e = await liveEntry(q, req.params.scopeId, req.params.itemId)
        return toEntry(e, role, (await marksFor(q, req.params.scopeId, actor.principalId, [e.id])).get(e.id))
      })
      reply.header('ETag', `"${entry.revision}"`)
      return entry
    })

    // A person's own star, colour and tags. They change nothing for anyone else, so they need no
    // revision check, and any member who can see the entry may set them.
    app.put<{ Params: ItemParams }>('/scopes/:scopeId/items/:itemId/marks', async (req) => {
      const actor = actorOf(req)
      const body = parse(Marks, req.body)
      return db.tx(async (q) => {
        const role = await requireRole(q, actor, req.params.scopeId, 'viewer')
        const e = await liveEntry(q, req.params.scopeId, req.params.itemId)
        const old = (await marksFor(q, req.params.scopeId, actor.principalId, [e.id])).get(e.id)
        const mark = {
          starred: body.starred ?? old?.starred ?? false,
          color: body.color === undefined ? (old?.color ?? null) : body.color,
          tags: body.tags ? [...new Set(body.tags)] : (old?.tags ?? []),
        }
        await q.query(
          `INSERT INTO entry_mark (scope_id, entry_id, principal_id, starred, color, tags)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (scope_id, entry_id, principal_id)
           DO UPDATE SET starred = $4, color = $5, tags = $6, updated_at = now()`,
          [e.scope_id, e.id, actor.principalId, mark.starred, mark.color, mark.tags],
        )
        return toEntry(e, role, mark)
      })
    })
  }

/** Reject an active sibling with the same name, regardless of case. */
export async function assertNameFree(
  q: Queryable,
  scopeId: string,
  parentId: string | null,
  normalized: string,
  ignoreId?: string,
) {
  const r = await q.query(
    `SELECT 1 FROM entry WHERE scope_id = $1 AND parent_id IS NOT DISTINCT FROM $2::uuid AND normalized_name = $3
       AND state = 'active' AND ($4::uuid IS NULL OR id <> $4::uuid)`,
    [scopeId, parentId, normalized, ignoreId ?? null],
  )
  if (r.rowCount > 0) throw conflict('name_taken', 'An item with this name is already here.')
}
