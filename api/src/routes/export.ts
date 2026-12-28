import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { actorOf, parse, type Deps } from '../app.ts'
import { requireRole } from '../auth.ts'
import { decodeCursor, encodeCursor, ENTRY_COLUMNS, ENTRY_FROM, toEntry, type EntryRow } from '../entries.ts'
import { notFound } from '../errors.ts'
import { assertSafe } from '../safety.ts'
import { decorate } from './items.ts'
import { sendVersion, toRevision, VERSION_SELECT, type VersionRow } from './versions.ts'

const ExportQuery = z.object({
  cursor: z.string().min(1).max(4096).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(200),
})

/**
 * For entry e: whether it or a folder above it is gone for good, and when it went to Trash, itself
 * or with the topmost folder above it that did. Looked up per row, so a page costs the same however
 * large the workspace is.
 */
const KEPT = `LATERAL (WITH RECURSIVE up AS (
    SELECT e.parent_id, e.state, e.trashed_at, 0 AS above
    UNION ALL
    SELECT p.parent_id, p.state, p.trashed_at, up.above + 1 FROM up
    JOIN entry p ON p.scope_id = $1 AND p.id = up.parent_id
  ) SELECT bool_or(state = 'purged') AS gone,
      (array_agg(trashed_at ORDER BY above DESC) FILTER (WHERE trashed_at IS NOT NULL))[1] AS trashed_at
    FROM up) kept`

/**
 * What an owner takes away with them: the whole workspace in one listing, with every version of
 * every file, and the bytes of any of those versions. Unlike the everyday routes this reaches
 * into Trash, so only the owner may use it.
 */
export const exportRoutes =
  ({ db, store }: Deps): FastifyPluginAsync =>
  async (app) => {
    app.get<{ Params: { scopeId: string }; Querystring: Record<string, string> }>('/scopes/:scopeId/export', async (req) => {
      const actor = actorOf(req)
      const p = parse(ExportQuery, req.query)
      const { scopeId } = req.params
      return db.tx(async (q) => {
        await requireRole(q, actor, scopeId, 'owner', 'read')
        const after = decodeCursor(p.cursor, z.tuple([z.uuid()]))
        const r = await q.query<EntryRow & { hidden_at: Date | string | null }>(
          `SELECT ${ENTRY_COLUMNS}, kept.trashed_at AS hidden_at
           FROM ${ENTRY_FROM} CROSS JOIN ${KEPT}
           WHERE e.scope_id = $1 AND NOT kept.gone AND ($2::uuid IS NULL OR e.id > $2::uuid) ORDER BY e.id LIMIT $3`,
          [scopeId, after?.[0] ?? null, p.limit + 1],
        )
        const rows = r.rows.slice(0, p.limit)
        const ids = rows.map((e) => e.id)
        const marks = await decorate(q, scopeId, actor.principalId, ids)
        const versions = new Map<string, ReturnType<typeof toRevision>[]>()
        const v = await q.query<VersionRow>(`${VERSION_SELECT} WHERE v.scope_id = $1 AND v.file_id = ANY($2::uuid[]) AND v.removed_at IS NULL ORDER BY v.sequence`, [scopeId, ids])
        for (const row of v.rows) versions.set(row.file_id, [...(versions.get(row.file_id) ?? []), toRevision(row)])
        return {
          items: rows.map((e) => ({
            // Something inside a trashed folder is in Trash too, since that folder was moved there.
            ...toEntry({ ...e, trashed_at: e.hidden_at }, 'owner', marks.get(e.id)),
            versions: versions.get(e.id) ?? [],
          })),
          ...(r.rows.length > p.limit ? { nextCursor: encodeCursor([rows.at(-1)!.id]) } : {}),
        }
      })
    })

    app.get<{ Params: { scopeId: string; versionId: string } }>('/scopes/:scopeId/export/versions/:versionId/content', async (req, reply) => {
      const actor = actorOf(req)
      const { scopeId, versionId } = req.params
      const row = await db.tx(async (q) => {
        await requireRole(q, actor, scopeId, 'owner', 'read')
        if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(versionId)) throw notFound()
        const r = await q.query<VersionRow & { account_id: string; locator: string; display_name: string }>(
          `SELECT c.byte_length, c.sha256, c.media_type, c.safety, p.account_id, p.locator, e.display_name FROM file_version v
           JOIN entry e ON e.scope_id = v.scope_id AND e.id = v.file_id
           JOIN content c ON c.scope_id = v.scope_id AND c.id = v.content_id AND c.verified_at IS NOT NULL
           JOIN placement p ON p.scope_id = c.scope_id AND p.content_id = c.id AND p.preferred AND p.status = 'verified'
           CROSS JOIN ${KEPT}
           WHERE v.scope_id = $1 AND v.id = $2 AND v.removed_at IS NULL AND NOT kept.gone`,
          [scopeId, versionId],
        )
        if (!r.rows[0]) throw notFound()
        assertSafe(r.rows[0].safety)
        return r.rows[0]
      })
      return sendVersion(req, reply, store, row, row.display_name, { scopeId, kind: 'export' })
    })
  }
