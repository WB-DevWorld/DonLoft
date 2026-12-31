import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { carryAbout } from '../about.ts'
import { noteActivity } from '../activity.ts'
import { actorOf, parse, type Deps } from '../app.ts'
import { requireEditor, requireRole, requireSharing, type Actor } from '../auth.ts'
import { TRASH_PLAN, trashDays } from '../cleanup.ts'
import type { Queryable } from '../db.ts'
import { inDepartment, member, rolesIn } from '../departments.ts'
import {
  AfterName,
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
import { emit } from '../events.ts'
import { once } from '../idempotency.ts'
import { heldBelow } from '../holds.ts'
import { cleanName } from '../names.ts'
import { mediaFor } from '../renditions.ts'
import { assertSafe, safeSql } from '../safety.ts'
import { inScope, textQuery } from '../text-index.ts'
import { plainWords } from '../words.ts'
import { handoffsFor } from './handoffs.ts'
import { linksFor } from './links.ts'
import { deliveriesHolding, logosOf } from '../delivery-ends.ts'
import { blockedIn } from '../takedown.ts'
import { commit, reserve } from '../quota.ts'
import { labelOf } from '../sensitive.ts'
import { newlyReached } from '../shares.ts'
import { randomUUID } from 'node:crypto'

/** The caller's marks plus each file's live links and handoffs to apps, by entry id. */
export async function decorate(q: Queryable, scopeId: string, principalId: string, ids: string[]) {
  const marks = await marksFor(q, scopeId, principalId, ids)
  for (const [id, l] of await linksFor(q, scopeId, ids))
    marks.set(id, { ...(marks.get(id) ?? { starred: false, color: null, tags: [] }), ...l })
  for (const [id, handoffs] of await handoffsFor(q, scopeId, ids))
    marks.set(id, { ...(marks.get(id) ?? { starred: false, color: null, tags: [] }), handoffs })
  for (const [id, deliveries] of await deliveriesHolding(q, scopeId, ids))
    marks.set(id, { ...(marks.get(id) ?? { starred: false, color: null, tags: [] }), deliveries })
  for (const [id, clientLogos] of await logosOf(q, scopeId, ids))
    marks.set(id, { ...(marks.get(id) ?? { starred: false, color: null, tags: [] }), clientLogos })
  for (const [id, takenDown] of await blockedIn(q, scopeId, 'file', ids))
    marks.set(id, { ...(marks.get(id) ?? { starred: false, color: null, tags: [] }), takenDown })
  return marks
}

const ListQuery = z.object({
  view: z.enum(['private', 'all', 'shared', 'public', 'starred', 'recent', 'trash']).default('private'),
  parentId: z.uuid().optional(),
  query: z.string().min(1).max(256).optional(),
  kind: z.enum(['file', 'folder']).optional(),
  cursor: z.string().min(1).max(4096).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
})
const SearchQuery = z.object({
  query: z.string().trim().min(2).max(256),
  limit: z.coerce.number().int().min(1).max(50).default(20),
})
const Marks = z
  .object({
    starred: z.boolean().optional(),
    color: z.string().min(1).max(32).nullable().optional(),
    tags: z.array(z.string().trim().min(1).max(64)).max(15).optional(),
  })
  .strict()
const CopyBody = z.object({ parentId: z.uuid().nullable(), name: z.string().min(1).max(255).optional() }).strict()
const NewFolder = z.object({ name: z.string().min(1).max(255), parentId: z.uuid().nullable() }).strict()

type ScopeParams = { scopeId: string }
type ItemParams = { scopeId: string; itemId: string }

/** SQL: entry e of workspace $1 is not under a folder that is in Trash or gone. */
const NOT_IN_TRASH = `(e.parent_id IS NULL OR e.parent_id NOT IN (WITH RECURSIVE hidden AS (
    SELECT id FROM entry WHERE scope_id = $1 AND kind = 'folder' AND state <> 'active'
    UNION
    SELECT c.id FROM hidden h JOIN entry c ON c.scope_id = $1 AND c.parent_id = h.id AND c.kind = 'folder'
  ) SELECT id FROM hidden))`

/** Escape LIKE wildcards so a search for "50%" means the literal text. */
const likeText = (s: string) => s.replace(/[\\%_]/g, (m) => `\\${m}`)

export const itemRoutes =
  ({ db, config }: Deps): FastifyPluginAsync =>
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
        let columns = ENTRY_COLUMNS
        if (p.view === 'trash') {
          // Trash lists the items that were trashed directly, not their hidden descendants.
          from = `${ENTRY_FROM} ${TRASH_PLAN}`
          params.push(config.trashRetentionDays)
          columns += `, CASE WHEN ${heldBelow('e.scope_id', 'e.id')} THEN NULL
            ELSE e.trashed_at + make_interval(days => ${trashDays('$2')}) END AS deletes_at`
          where.push('e.scope_id = $1', `e.state = 'trashed'`)
        } else if (live) {
          // Every live item (all, starred, or a search): active, and not under a folder that is in Trash
          // or gone. The hidden folders are few, so they are what gets walked; the page itself comes
          // off entry_live_in_order (0032), so the last page of a large workspace costs what the first does.
          from = ENTRY_FROM
          where.push('e.scope_id = $1', `e.state = 'active'`)
          where.push(NOT_IN_TRASH)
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
          const parent = p.parentId ? await requireFolder(q, req.params.scopeId, p.parentId, member(actor, 'viewer')) : null
          from = ENTRY_FROM
          where.push('e.scope_id = $1', `e.state = 'active'`)
          if (parent) {
            params.push(parent)
            where.push(`e.parent_id = $${params.length}`)
          } else where.push('e.parent_id IS NULL')
        }
        // Departments the person is not in do not exist for them.
        if (role !== 'owner') {
          params.push(actor.principalId)
          where.push(inDepartment('e.scope_id', 'e.department_id', `$${params.length}`))
        }
        if (p.kind) {
          params.push(p.kind)
          where.push(`e.kind = $${params.length}`)
        }
        // Folders first, then by name; the cursor is the last row's sort key.
        const after = decodeCursor(p.cursor, AfterName)
        if (after) {
          params.push(after[0], after[1], after[2])
          const n = params.length
          where.push(`((e.kind = 'file')::int, e.normalized_name, e.id) > ($${n - 2}::int, $${n - 1}::text, $${n}::uuid)`)
        }
        params.push(p.limit + 1)
        const r = await q.query<EntryRow>(
          `SELECT ${columns} FROM ${from} WHERE ${where.join(' AND ')}
           ORDER BY (e.kind = 'file')::int, e.normalized_name, e.id LIMIT $${params.length}`,
          params,
        )
        const rows = r.rows.slice(0, p.limit)
        const last = rows.at(-1)
        const marks = await decorate(q, req.params.scopeId, actor.principalId, rows.map((e) => e.id))
        const media = await mediaFor(q, req.params.scopeId, rows)
        const roleIn = await rolesIn(q, req.params.scopeId, actor, role)
        return {
          items: rows.map((e) => toEntry(e, roleIn(e), marks.get(e.id), media.get(e.id))),
          ...(r.rows.length > p.limit && last
            ? { nextCursor: encodeCursor([last.kind === 'file' ? 1 : 0, last.normalized_name, last.id]) }
            : {}),
        }
      })
    })

    // By name and by the words inside (docs/text-search.md). Best first, and never more than `limit`:
    // whoever does not see it there adds a word.
    app.get<{ Params: ScopeParams; Querystring: Record<string, string> }>('/scopes/:scopeId/search', async (req) => {
      const actor = actorOf(req)
      const { scopeId } = req.params
      const p = parse(SearchQuery, req.query)
      return db.tx(async (q) => {
        const role = await requireRole(q, actor, scopeId, 'viewer')
        const mine = role === 'owner' ? 'true' : inDepartment('e.scope_id', 'e.department_id', '$2::uuid')
        const live = `e.scope_id = $1 AND e.state = 'active' AND $2::uuid IS NOT NULL AND ${NOT_IN_TRASH} AND ${mine}`
        const terms = p.query.normalize('NFC').toLowerCase().split(/\s+/).slice(0, 12).map((t) => `%${likeText(t)}%`)
        const named = await q.query<EntryRow>(
          `SELECT ${ENTRY_COLUMNS} FROM ${ENTRY_FROM} WHERE ${live} AND e.normalized_name LIKE ALL ($3::text[])
           ORDER BY length(e.normalized_name), e.normalized_name, e.id LIMIT $4`,
          [scopeId, actor.principalId, terms, p.limit],
        )
        // A labelled file is never found by its words: that would show what is in it without anyone
        // opening it, and the opening is what its owner is told about (src/sensitive.ts).
        const worded = !config.textSearch ? { rows: [] } : await q.query<EntryRow>(
          `SELECT * FROM (
             SELECT ${ENTRY_COLUMNS}, ts_rank_cd(t.words, wanted.q, 1) AS rank
             FROM (SELECT ${textQuery('$3::text')} AS q) wanted, ${ENTRY_FROM}
             JOIN content_text t ON t.scope_id = c.scope_id AND t.content_id = c.id AND t.state = 'done'
             WHERE ${live} AND ${safeSql('c')} AND numnode(wanted.q) > 0 AND t.words @@ (wanted.q && ${inScope('$1::text')}) AND NOT e.id = ANY($5::uuid[])
           ) found WHERE sensitive IS NULL ORDER BY rank DESC, modified_at DESC, id LIMIT $4`,
          [scopeId, actor.principalId, plainWords(p.query), p.limit, named.rows.map((e) => e.id)],
        )
        // A few by name first, then by words, so neither hides the other.
        const byName = named.rows.map((e) => ({ e, match: 'name' as const }))
        const byText = worded.rows.map((e) => ({ e, match: 'text' as const }))
        const rows = [...byName.slice(0, 3), ...byText, ...byName.slice(3)].slice(0, p.limit)
        const marks = await decorate(q, scopeId, actor.principalId, rows.map((x) => x.e.id))
        const media = await mediaFor(q, scopeId, rows.map((x) => x.e))
        const roleIn = await rolesIn(q, scopeId, actor, role)
        const reading = await q.query(`SELECT 1 FROM content_text WHERE scope_id = $1 AND state IN ('waiting', 'reading') LIMIT 1`, [scopeId])
        return {
          items: rows.map(({ e, match }) => ({ match, item: toEntry(e, roleIn(e), marks.get(e.id), media.get(e.id)) })),
          // Files whose words are still being read may be missing.
          complete: !config.textSearch || !reading.rowCount,
        }
      })
    })

    app.post<{ Params: ScopeParams }>('/scopes/:scopeId/folders', async (req, reply) => {
      const actor = actorOf(req)
      const body = parse(NewFolder, req.body)
      const name = cleanName(body.name)
      const out = await db.tx(async (q) => {
        await requireEditor(q, actor, req.params.scopeId)
        return once(q, actor, req.params.scopeId, 'createFolder', req.headers['idempotency-key'], body, async () => {
          await lockTree(q, req.params.scopeId)
          const parentId = await requireFolder(q, req.params.scopeId, body.parentId, member(actor, 'editor'))
          return { status: 201, body: toEntry(await makeFolder(q, actor, req.params.scopeId, parentId, name), 'editor') }
        })
      })
      reply.header('ETag', `"${(out.body as { revision: number }).revision}"`)
      return reply.code(out.status).send(out.body)
    })

    app.get<{ Params: ItemParams }>('/scopes/:scopeId/items/:itemId', async (req, reply) => {
      const actor = actorOf(req)
      const entry = await db.tx(async (q) => {
        await requireRole(q, actor, req.params.scopeId, 'viewer')
        const e = await liveEntry(q, req.params.scopeId, req.params.itemId, member(actor, 'viewer'))
        const marks = await decorate(q, req.params.scopeId, actor.principalId, [e.id])
        const media = await mediaFor(q, req.params.scopeId, [e])
        return toEntry(e, e.role!, marks.get(e.id), media.get(e.id))
      })
      reply.header('ETag', `"${entry.revision}"`)
      return entry
    })

    // Copy a file's current version into a folder. The copy shares the stored bytes but is a
    // file of its own, so it counts against storage like an upload and keeps no history or access.
    app.post<{ Params: ItemParams }>('/scopes/:scopeId/items/:itemId/copy', async (req, reply) => {
      const actor = actorOf(req)
      const body = parse(CopyBody, req.body)
      const { scopeId, itemId } = req.params
      const out = await db.tx(async (q) => {
        await requireEditor(q, actor, scopeId)
        return once(q, actor, scopeId, 'copyFile', req.headers['idempotency-key'], { itemId, ...body }, async () => {
          await lockTree(q, scopeId)
          const src = await liveEntry(q, scopeId, itemId, member(actor, 'viewer'))
          if (src.kind !== 'file' || !src.current_version_id)
            throw conflict('not_a_file', 'Only files can be copied. Make the folder, then copy its files.')
          // One still being checked may be copied: the copy has the same bytes and the same answer.
          if (src.safety === 'blocked') assertSafe(src.safety)
          const parentId = await requireFolder(q, scopeId, body.parentId, member(actor, 'editor'))
          // Out of a department, a copy shows the file to others: that takes someone who may edit it there.
          if (src.department_id) {
            const to = parentId ? await liveEntry(q, scopeId, parentId, null) : null
            if (to?.department_id !== src.department_id) await liveEntry(q, scopeId, itemId, member(actor, 'editor'))
          }
          // A copy into a shared folder shows the file to the people it is shared with.
          if ((await newlyReached(q, scopeId, src.id, parentId)).length) await requireSharing(q, actor, scopeId)
          const name = cleanName(body.name ?? src.display_name)
          await assertNameFree(q, scopeId, parentId, name.normalized)
          const v = await q.query<{ content_id: string; byte_length: number }>(
            `SELECT v.content_id, c.byte_length FROM file_version v JOIN content c ON c.scope_id = v.scope_id AND c.id = v.content_id
             WHERE v.scope_id = $1 AND v.id = $2`,
            [scopeId, src.current_version_id],
          )
          const { content_id, byte_length } = v.rows[0]!
          const bytes = Number(byte_length)
          const opId = randomUUID()
          await reserve(q, scopeId, bytes, opId)
          const e = await q.query<{ id: string }>(
            `INSERT INTO entry (scope_id, kind, parent_id, display_name, normalized_name, created_by)
             VALUES ($1, 'file', $2, $3, $4, $5) RETURNING id`,
            [scopeId, parentId, name.display, name.normalized, actor.principalId],
          )
          const fileId = e.rows[0]!.id
          const nv = await q.query<{ id: string }>(
            `INSERT INTO file_version (scope_id, file_id, sequence, content_id, created_by) VALUES ($1, $2, 1, $3, $4) RETURNING id`,
            [scopeId, fileId, content_id, actor.principalId],
          )
          await q.query(`UPDATE entry SET current_version_id = $3 WHERE scope_id = $1 AND id = $2`, [scopeId, fileId, nv.rows[0]!.id])
          // A copy is as sensitive as what it was made from.
          if (src.sensitive && !(await labelOf(q, scopeId, fileId)))
            await q.query('UPDATE entry SET sensitivity = $3 WHERE scope_id = $1 AND id = $2', [scopeId, fileId, src.sensitive.kind])
          await carryAbout(q, scopeId, src.current_version_id, nv.rows[0]!.id)
          await commit(q, scopeId, fileId, content_id, bytes, bytes, opId)
          await emit(q, scopeId, 'entry.created', fileId, { copiedFrom: src.id })
          await noteActivity(q, scopeId, actor.principalId, 'file.copied', fileId, { from: src.display_name })
          return { status: 201, body: toEntry(await liveEntry(q, scopeId, fileId, null), 'editor') }
        })
      })
      reply.header('ETag', `"${(out.body as { revision: number }).revision}"`)
      return reply.code(out.status).send(out.body)
    })

    // A person's own star, colour and tags. They change nothing for anyone else, so they need no
    // revision check, and any member who can see the entry may set them.
    app.put<{ Params: ItemParams }>('/scopes/:scopeId/items/:itemId/marks', async (req) => {
      const actor = actorOf(req)
      const body = parse(Marks, req.body)
      return db.tx(async (q) => {
        await requireRole(q, actor, req.params.scopeId, 'viewer')
        const e = await liveEntry(q, req.params.scopeId, req.params.itemId, member(actor, 'viewer'))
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
        return toEntry(e, e.role!, mark)
      })
    })
  }

/** Make a folder inside a checked parent, with the tree locked. */
export async function makeFolder(
  q: Queryable,
  actor: Actor,
  scopeId: string,
  parentId: string | null,
  name: { display: string; normalized: string },
): Promise<EntryRow> {
  await assertNameFree(q, scopeId, parentId, name.normalized)
  const r = await q.query<{ id: string }>(
    `INSERT INTO entry (scope_id, kind, parent_id, display_name, normalized_name, created_by)
     VALUES ($1, 'folder', $2, $3, $4, $5) RETURNING id`,
    [scopeId, parentId, name.display, name.normalized, actor.principalId],
  )
  const id = r.rows[0]!.id
  await emit(q, scopeId, 'entry.created', id)
  await noteActivity(q, scopeId, actor.principalId, 'folder.created', id)
  return liveEntry(q, scopeId, id, null)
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
