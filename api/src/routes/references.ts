import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { actorOf, parse, type Deps } from '../app.ts'
import { requireRole } from '../auth.ts'
import type { Queryable } from '../db.ts'
import { member } from '../departments.ts'
import { decodeCursor, encodeCursor, liveEntry } from '../entries.ts'
import { ApiError, badRequest, conflict, notFound } from '../errors.ts'
import { liveVersion } from './versions.ts'

/**
 * What an app uses a file for (docs/31-apps.md): a note from the app that one of its records uses a
 * file. It gives nobody access and stops nobody from deleting; people see it before they do.
 */
const Url = z.string().min(1).max(2000)
export const RecordShape = z
  .object({
    type: z.string().regex(/^[a-z0-9][a-z0-9_.-]{0,39}$/, 'Use up to 40 lowercase letters, digits, dots, dashes and underscores.'),
    id: z.string().trim().min(1).max(200),
    label: z.string().trim().min(1).max(160).optional(),
    url: Url.optional(),
    purpose: z.string().trim().min(1).max(80).optional(),
  })
  .strict()
export type AppRecord = z.infer<typeof RecordShape>
const NewReference = z
  .object({ record: RecordShape, fileId: z.uuid().optional(), versionId: z.uuid().optional(), receivedId: z.uuid().optional() })
  .strict()
  .refine((b) => !!b.fileId !== !!b.receivedId, 'Send fileId or receivedId.')
  .refine((b) => !b.versionId || !!b.fileId, 'versionId goes with fileId.')
const Query = z.object({
  type: z.string().max(40).optional(),
  record: z.string().max(200).optional(),
  fileId: z.uuid().optional(),
  receivedId: z.uuid().optional(),
  cursor: z.string().min(1).max(4096).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
})
const After = z.tuple([z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/), z.uuid()])
/** Records one file can be used by. */
const MAX_PER_FILE = 200

/** Whether an address is on the app's own site, so DonLoft may send a person there. */
export function onSite(url: string, website: string | null): boolean {
  try {
    const u = new URL(url)
    return !!website && u.origin === website && !u.username && !u.password
  } catch {
    return false
  }
}
export const siteOf = async (q: Queryable, appScopeId: string) =>
  (await q.query<{ website: string | null }>('SELECT website FROM connected_app WHERE scope_id = $1', [appScopeId])).rows[0]?.website ?? null
export async function checkOnSite(q: Queryable, appScopeId: string, ...urls: (string | undefined)[]) {
  const given = urls.filter((u) => u !== undefined)
  if (!given.length) return
  const website = await siteOf(q, appScopeId)
  if (!website) throw conflict('website_needed', 'The app’s website is not set. Its owner adds it on DonLoft’s Developers page.')
  if (!given.every((u) => onSite(u, website))) throw badRequest('not_on_website', `Addresses must start with ${website}/.`)
}

interface ReferenceRow {
  id: string
  record_type: string
  record_id: string
  purpose: string
  label: string | null
  url: string | null
  file_id: string | null
  version_id: string | null
  handoff_id: string | null
  live: boolean
  created_at: Date
  sort_at: string
}
const SELECT = `SELECT r.id, r.record_type, r.record_id, r.purpose, r.label, r.url, r.file_id, r.version_id, r.handoff_id, r.created_at,
    to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS sort_at,
    CASE WHEN r.handoff_id IS NOT NULL THEN h.ended_at IS NULL AND h.expires_at > now()
      ELSE NOT EXISTS (WITH RECURSIVE up AS (
        SELECT parent_id, state FROM entry WHERE scope_id = r.app_scope_id AND id = r.file_id
        UNION ALL SELECT e.parent_id, e.state FROM entry e JOIN up ON e.scope_id = r.app_scope_id AND e.id = up.parent_id
      ) SELECT 1 FROM up WHERE state <> 'active') END AS live
  FROM file_reference r LEFT JOIN file_handoff h ON h.scope_id = r.handoff_scope_id AND h.id = r.handoff_id`
const toReference = (r: ReferenceRow) => ({
  id: r.id,
  record: {
    type: r.record_type,
    id: r.record_id,
    ...(r.label ? { label: r.label } : {}),
    ...(r.url ? { url: r.url } : {}),
    ...(r.purpose ? { purpose: r.purpose } : {}),
  },
  ...(r.file_id ? { fileId: r.file_id } : {}),
  ...(r.version_id ? { versionId: r.version_id } : {}),
  ...(r.handoff_id ? { receivedId: r.handoff_id } : {}),
  state: r.live ? 'available' : 'unavailable',
  createdAt: new Date(r.created_at).toISOString(),
})

type Target = { fileId: string; versionId?: string } | { handoffScopeId: string; handoffId: string }
/** Note it, or bring the name and address of a noted record up to date. */
export async function saveReference(q: Queryable, appScopeId: string, record: AppRecord, to: Target) {
  const file = 'fileId' in to ? to : null
  const handoff = 'handoffId' in to ? to : null
  const r = await q.query<{ id: string; made: boolean }>(
    `INSERT INTO file_reference (app_scope_id, record_type, record_id, purpose, label, url, file_id, version_id, handoff_scope_id, handoff_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     ON CONFLICT (app_scope_id, record_type, record_id, purpose, coalesce(file_id, handoff_id), coalesce(version_id, '00000000-0000-0000-0000-000000000000'))
     DO UPDATE SET label = EXCLUDED.label, url = EXCLUDED.url
     RETURNING id, xmax = 0 AS made`,
    [
      appScopeId,
      record.type,
      record.id,
      record.purpose ?? '',
      record.label ?? null,
      record.url ?? null,
      file?.fileId ?? null,
      file?.versionId ?? null,
      handoff?.handoffScopeId ?? null,
      handoff?.handoffId ?? null,
    ],
  )
  return r.rows[0]!
}

/** What the app's records are, by handoff, for the people who handed the files over. */
export async function recordsFor(q: Queryable, scopeId: string, handoffIds: string[]) {
  const out = new Map<string, { label: string; url?: string }[]>()
  if (!handoffIds.length) return out
  const r = await q.query<{ handoff_id: string; record_type: string; record_id: string; label: string | null; url: string | null; website: string | null }>(
    `SELECT r.handoff_id, r.record_type, r.record_id, r.label, r.url, a.website FROM file_reference r
     JOIN connected_app a ON a.scope_id = r.app_scope_id
     WHERE r.handoff_scope_id = $1 AND r.handoff_id = ANY($2::uuid[]) ORDER BY r.created_at, r.id`,
    [scopeId, handoffIds],
  )
  for (const x of r.rows) {
    const list = out.get(x.handoff_id) ?? []
    if (list.length < 20)
      list.push({ label: x.label ?? `${x.record_type} ${x.record_id}`, ...(x.url && onSite(x.url, x.website) ? { url: x.url } : {}) })
    out.set(x.handoff_id, list)
  }
  return out
}

export const referenceRoutes =
  ({ db }: Deps): FastifyPluginAsync =>
  async (app) => {
    type S = { scopeId: string }

    app.get<{ Params: S; Querystring: Record<string, string> }>('/scopes/:scopeId/references', async (req) => {
      const actor = actorOf(req)
      const p = parse(Query, req.query)
      const c = decodeCursor(p.cursor)
      const after = c && After.safeParse(c)
      if (after && !after.success) throw badRequest('invalid_cursor', 'This page link is no longer valid.')
      return db.tx(async (q) => {
        // For the app: what it uses other people's files for is not for whoever connected it.
        if (!actor.app) throw notFound()
        await requireRole(q, actor, req.params.scopeId, 'viewer')
        const r = await q.query<ReferenceRow>(
          `${SELECT} WHERE r.app_scope_id = $1 AND ($2::text IS NULL OR r.record_type = $2) AND ($3::text IS NULL OR r.record_id = $3)
             AND ($4::uuid IS NULL OR r.file_id = $4) AND ($5::uuid IS NULL OR r.handoff_id = $5)
             AND ($6::timestamptz IS NULL OR (r.created_at, r.id) > ($6::timestamptz, $7::uuid))
           ORDER BY r.created_at, r.id LIMIT $8`,
          [
            req.params.scopeId,
            p.type ?? null,
            p.record ?? null,
            p.fileId ?? null,
            p.receivedId ?? null,
            after?.data?.[0] ?? null,
            after?.data?.[1] ?? null,
            p.limit + 1,
          ],
        )
        const rows = r.rows.slice(0, p.limit)
        const last = rows.at(-1)
        return { items: rows.map(toReference), ...(r.rows.length > p.limit && last ? { nextCursor: encodeCursor([last.sort_at, last.id]) } : {}) }
      })
    })

    app.post<{ Params: S }>('/scopes/:scopeId/references', async (req, reply) => {
      const actor = actorOf(req)
      const body = parse(NewReference, req.body)
      const { scopeId } = req.params
      const out = await db.tx(async (q) => {
        if (!actor.app) throw notFound()
        await requireRole(q, actor, scopeId, 'editor')
        await checkOnSite(q, scopeId, body.record.url)
        let to: Target
        if (body.fileId) {
          const file = body.versionId
            ? (await liveVersion(q, scopeId, body.fileId, body.versionId, member(actor, 'editor'))).file
            : await liveEntry(q, scopeId, body.fileId, member(actor, 'editor'))
          if (file.kind !== 'file') throw badRequest('not_a_file', 'Only files can be linked to a record.')
          to = { fileId: file.id, ...(body.versionId ? { versionId: body.versionId } : {}) }
        } else {
          const h = await q.query<{ scope_id: string; id: string }>(
            `SELECT scope_id, id FROM file_handoff WHERE app_scope_id = $1 AND id = $2 AND ended_at IS NULL AND expires_at > now()`,
            [scopeId, body.receivedId],
          )
          if (!h.rows[0]) throw notFound()
          to = { handoffScopeId: h.rows[0].scope_id, handoffId: h.rows[0].id }
        }
        const made = await saveReference(q, scopeId, body.record, to)
        const n = await q.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM file_reference WHERE app_scope_id = $1 AND (file_id = $2 OR handoff_id = $3)`,
          [scopeId, body.fileId ?? null, body.receivedId ?? null],
        )
        if (made.made && n.rows[0]!.n > MAX_PER_FILE)
          throw new ApiError(409, 'too_many_references', `One file can be linked to up to ${MAX_PER_FILE} records.`)
        const r = await q.query<ReferenceRow>(`${SELECT} WHERE r.app_scope_id = $1 AND r.id = $2`, [scopeId, made.id])
        return { status: made.made ? 201 : 200, body: toReference(r.rows[0]!) }
      })
      return reply.code(out.status).send(out.body)
    })

    app.delete<{ Params: S & { referenceId: string } }>('/scopes/:scopeId/references/:referenceId', async (req, reply) => {
      const actor = actorOf(req)
      await db.tx(async (q) => {
        if (!actor.app) throw notFound()
        await requireRole(q, actor, req.params.scopeId, 'editor')
        const id = z.uuid().safeParse(req.params.referenceId)
        if (!id.success) throw notFound()
        const r = await q.query('DELETE FROM file_reference WHERE app_scope_id = $1 AND id = $2', [req.params.scopeId, id.data])
        if (!r.rowCount) throw notFound()
      })
      return reply.code(204).send()
    })
  }
