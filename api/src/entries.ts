import { z, type ZodType } from 'zod'
import type { Queryable } from './db.ts'
import type { Role } from './auth.ts'
import { roleFor, type Member } from './departments.ts'
import { badRequest, notFound } from './errors.ts'
import type { MediaBlock } from './renditions.ts'
import { isSafe, withSafety, type Safety } from './safety.ts'

export interface EntryRow {
  scope_id: string
  id: string
  kind: 'file' | 'folder'
  parent_id: string | null
  display_name: string
  normalized_name: string
  state: 'active' | 'trashed' | 'purged'
  revision: number
  current_version_id: string | null
  modified_at: Date | string
  byte_length?: number | null
  media_type?: string | null
  trashed_at?: Date | string | null
  /** When a temporary file of an app goes. */
  expires_at?: Date | string | null
  /** When something in Trash goes, where the listing asked for it. */
  deletes_at?: Date | string | null
  content_id?: string | null
  safety?: Safety | null
  safety_reason?: string | null
  /** Who added it, when read with ENTRY_COLUMNS. */
  added_by?: { id: string; name: string } | null
  /** Who looks after it, once it was handed over (src/handover.ts). */
  responsible?: { id: string; name: string } | null
  /** Who added its current version. */
  version_by?: { id: string; name: string } | null
  /** Set while it may not be deleted for good (src/holds.ts). */
  kept?: { until: string | null } | null
  /** The label that covers it (src/sensitive.ts). */
  sensitive?: Label | null
  /** The department folder it is in, or is (src/departments.ts). */
  department_id: string | null
  /** What the member it was loaded for may do with it. */
  role?: Role
}

export type Sensitivity = 'identity' | 'money' | 'legal'
/** Without `folder` the item carries the label itself; otherwise that folder above it does. */
export interface Label {
  kind: Sensitivity
  folder?: string
}

/** One person's marks on an entry (migration 0005). */
export interface Mark {
  starred: boolean
  color: string | null
  tags: string[]
  /** Names of people with a live grant on the file (filled by marksFor). */
  sharedWith?: string[]
  /** Live review link and publication (filled by the listing from routes/links.ts). */
  review?: object
  /** The review links whose comments are open. */
  reviewRooms?: object[]
  publication?: object
  /** Apps that can download it now (routes/handoffs.ts). */
  handoffs?: object[]
  /** How many live links with several files hold it (src/deliveries.ts). */
  deliveries?: number
  /** How many live client pages show it as their logo (src/client-pages.ts). */
  clientLogos?: number
  /** Set while DonLoft's staff block it (src/takedown.ts). */
  takenDown?: object
}

/** Until when the file is kept (src/holds.ts): null when no end is known, no row when it is free. */
const KEPT_COLUMN = `(SELECT json_build_object('until', CASE WHEN bool_and(h.retain_until IS NOT NULL) THEN max(h.retain_until) END)
   FROM file_hold h WHERE h.scope_id = e.scope_id AND h.file_id = e.id AND h.released_at IS NULL
     AND (h.retain_until IS NULL OR h.retain_until > now()) HAVING count(*) > 0) AS kept`

/**
 * For entry e: the label that covers it, its own or that of the nearest labelled folder above it. Most
 * workspaces have none, and then nothing is walked.
 */
export const LABEL = `(CASE WHEN EXISTS (SELECT 1 FROM entry any_label WHERE any_label.scope_id = e.scope_id AND any_label.sensitivity IS NOT NULL) THEN (
   WITH RECURSIVE above AS (
     SELECT e.parent_id AS parent_id, e.sensitivity AS kind, NULL::text AS folder, 0 AS n
     UNION ALL
     SELECT f.parent_id, f.sensitivity, f.display_name, above.n + 1 FROM entry f JOIN above ON f.scope_id = e.scope_id AND f.id = above.parent_id
     WHERE above.kind IS NULL
   ) SELECT json_strip_nulls(json_build_object('kind', kind, 'folder', folder)) FROM above WHERE kind IS NOT NULL ORDER BY n LIMIT 1) END)`

/** Columns for an entry plus its current content's size and type. */
export const ENTRY_COLUMNS = `e.scope_id, e.id, e.kind, e.parent_id, e.display_name, e.normalized_name, e.state,
  e.revision, e.department_id, e.current_version_id, e.modified_at, e.trashed_at, e.expires_at, c.byte_length, c.media_type,
  c.id AS content_id, c.safety, c.safety_reason,
  (SELECT json_build_object('id', a.id, 'name', coalesce(a.display_name, '')) FROM principal a WHERE a.id = e.created_by) AS added_by,
  (SELECT json_build_object('id', a.id, 'name', coalesce(a.display_name, '')) FROM principal a WHERE a.id = e.responsible_id) AS responsible,
  (SELECT json_build_object('id', a.id, 'name', coalesce(a.display_name, '')) FROM file_version w JOIN principal a ON a.id = w.created_by
   WHERE w.scope_id = e.scope_id AND w.id = e.current_version_id) AS version_by,
  ${KEPT_COLUMN}, ${LABEL} AS sensitive`
export const ENTRY_FROM = `entry e
  LEFT JOIN file_version v ON v.scope_id = e.scope_id AND v.id = e.current_version_id
  LEFT JOIN content c ON c.scope_id = v.scope_id AND c.id = v.content_id`

const iso = (d: Date | string) => (d instanceof Date ? d : new Date(d)).toISOString()

/** The API's Entry shape (docs/06-api.yaml). */
export function toEntry(
  e: EntryRow,
  role: 'owner' | 'editor' | 'viewer',
  mark?: Mark,
  media?: MediaBlock,
) {
  const write = role !== 'viewer'
  const open = !e.safety || isSafe(e.safety)
  const actions =
    e.kind === 'file' && e.current_version_id
      ? [
          ...(open ? ['preview', 'download'] : []),
          ...(write ? ['replace', 'manage'] : []),
          ...(open && role === 'owner' ? [...(e.sensitive ? [] : ['publish']), 'export'] : []),
        ]
      : write
        ? ['manage']
        : []
  return {
    id: e.id,
    parentId: e.parent_id,
    name: e.display_name,
    kind: e.kind,
    revision: e.revision,
    state: e.state === 'active' ? 'ready' : e.state === 'trashed' ? 'trashed' : 'purging',
    updatedAt: iso(e.modified_at),
    starred: mark?.starred ?? false,
    ...(e.added_by ? { addedBy: e.added_by } : {}),
    ...(e.responsible ? { responsible: e.responsible } : {}),
    ...(e.version_by ? { versionBy: e.version_by } : {}),
    ...(e.trashed_at ? { trashedAt: iso(e.trashed_at) } : {}),
    ...(e.deletes_at ? { deletesAt: iso(e.deletes_at) } : {}),
    ...(e.expires_at ? { expiresAt: iso(e.expires_at) } : {}),
    ...(e.kept ? { kept: e.kept.until ? { until: iso(e.kept.until) } : {} } : {}),
    ...(e.sensitive ? { sensitive: e.sensitive } : {}),
    ...(e.department_id === e.id ? { department: true } : {}),
    ...(mark?.color ? { color: mark.color } : {}),
    ...(mark?.sharedWith?.length ? { sharedWith: mark.sharedWith } : {}),
    ...(mark?.review ? { review: mark.review } : {}),
    ...(mark?.reviewRooms ? { reviewRooms: mark.reviewRooms } : {}),
    ...(mark?.publication ? { publication: mark.publication } : {}),
    ...(mark?.handoffs ? { handoffs: mark.handoffs } : {}),
    ...(mark?.deliveries ? { deliveries: mark.deliveries } : {}),
    ...(mark?.clientLogos ? { clientLogos: mark.clientLogos } : {}),
    ...(mark?.takenDown ? { takenDown: mark.takenDown } : {}),
    ...(e.current_version_id ? { versionId: e.current_version_id } : {}),
    ...(e.byte_length != null ? { bytes: e.byte_length } : {}),
    ...(e.media_type ? { mediaType: e.media_type } : {}),
    ...withSafety(e),
    tags: mark?.tags ?? ([] as string[]),
    actions,
    ...(media ? { media } : {}),
  }
}

/** The marks one person has put on these entries, by entry id. */
export async function marksFor(q: Queryable, scopeId: string, principalId: string, ids: string[]) {
  const out = new Map<string, Mark>()
  if (!ids.length) return out
  const r = await q.query<Mark & { entry_id: string }>(
    `SELECT entry_id, starred, color, tags FROM entry_mark
     WHERE scope_id = $1 AND principal_id = $2 AND entry_id = ANY($3::uuid[])`,
    [scopeId, principalId, ids],
  )
  for (const m of r.rows) out.set(m.entry_id, { starred: m.starred, color: m.color, tags: m.tags })
  const g = await q.query<{ file_id: string; name: string }>(
    `SELECT DISTINCT g.file_id, coalesce(p.display_name, '') AS name FROM access_grant g
     JOIN principal p ON p.id = g.principal_id
     WHERE g.scope_id = $1 AND g.file_id = ANY($2::uuid[]) AND g.revoked_at IS NULL
       AND (g.expires_at IS NULL OR g.expires_at > now())`,
    [scopeId, ids],
  )
  for (const row of g.rows) {
    const m = out.get(row.file_id) ?? { starred: false, color: null, tags: [] }
    m.sharedWith = [...(m.sharedWith ?? []), row.name || 'Someone']
    out.set(row.file_id, m)
  }
  return out
}

/**
 * Load an entry that is live: it and every ancestor are active. A trashed ancestor hides the
 * whole subtree at once, before any background cleanup (docs/07 §3).
 *
 * `who` is the member it is loaded for: what they may do depends on the department it is in. Pass null
 * only where something else has already decided that it may be opened, such as a share or a link.
 */
export async function liveEntry(q: Queryable, scopeId: string, id: string, who: Member | null, lock = false): Promise<EntryRow> {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  if (!uuid.test(id)) throw notFound()
  const r = await q.query<EntryRow & { dead: number }>(
    `WITH RECURSIVE up AS (
       SELECT scope_id, id, parent_id, state FROM entry WHERE scope_id = $1 AND id = $2
       UNION ALL
       SELECT p.scope_id, p.id, p.parent_id, p.state FROM entry p JOIN up ON p.scope_id = up.scope_id AND p.id = up.parent_id
     )
     SELECT ${ENTRY_COLUMNS}, (SELECT count(*)::int FROM up WHERE state <> 'active') AS dead
     FROM ${ENTRY_FROM} WHERE e.scope_id = $1 AND e.id = $2`,
    [scopeId, id],
  )
  const row = r.rows[0]
  if (!row || row.dead > 0) throw notFound()
  if (who) row.role = await roleFor(q, scopeId, row.department_id, who)
  if (lock) await q.query('SELECT 1 FROM entry WHERE scope_id = $1 AND id = $2 FOR NO KEY UPDATE', [scopeId, id])
  return row
}

/** A destination parent must be a live folder in the same scope, or the root (null). */
export async function requireFolder(q: Queryable, scopeId: string, parentId: unknown, who: Member | null): Promise<string | null> {
  if (parentId === null || parentId === undefined) {
    if (who) await roleFor(q, scopeId, null, who)
    return null
  }
  if (typeof parentId !== 'string') throw badRequest('invalid_parent', 'Choose a folder.')
  const parent = await liveEntry(q, scopeId, parentId, who)
  if (parent.kind !== 'folder') throw badRequest('invalid_parent', 'Choose a folder.')
  return parent.id
}

/**
 * Serialize tree changes within a scope, as docs/07 asks for the first implementation. NO KEY,
 * because rows added earlier in the transaction (the command receipt) already hold their reference
 * to the scope: a plain FOR UPDATE waits for everyone else's, and they for ours, until PostgreSQL
 * ends one of them. That failed uploads whenever several files were added at once.
 */
export async function lockTree(q: Queryable, scopeId: string) {
  await q.query('SELECT 1 FROM storage_scope WHERE id = $1 FOR NO KEY UPDATE', [scopeId])
}

export const encodeCursor = (v: unknown[]) => Buffer.from(JSON.stringify(v)).toString('base64url')
/** Read a cursor back. The caller may have written it, so it must have the shape `key`, or it is refused. */
export function decodeCursor<T>(c: string | undefined, key: ZodType<T>, message = 'This page link is no longer valid.'): T | null {
  if (c === undefined) return null
  let v: unknown
  try {
    v = JSON.parse(Buffer.from(c, 'base64url').toString('utf8'))
  } catch {}
  const r = key.safeParse(v)
  if (!r.success) throw badRequest('invalid_cursor', message)
  return r.data
}
/** Lists of folders, then files, by name: file or not, normalized name, ID. */
export const AfterName = z.tuple([z.literal([0, 1]), z.string().refine((s) => !s.includes('\0')), z.uuid()])
/** Lists by time: the time as PostgreSQL writes it (to the microsecond), and the ID. */
export const AfterTime = z.tuple([
  z.string().refine((s) => {
    if (!/^[1-9]\d{3}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/.test(s)) return false
    const t = new Date(s)
    // The 30th of February becomes a day in March here, and an error in PostgreSQL.
    return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 19) === s.slice(0, 19)
  }),
  z.uuid(),
])
