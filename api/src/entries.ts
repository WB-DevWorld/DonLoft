import type { Queryable } from './db.ts'
import { badRequest, notFound } from './errors.ts'
import type { MediaBlock } from './renditions.ts'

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
  content_id?: string | null
}

/** Columns for an entry plus its current content's size and type. */
export const ENTRY_COLUMNS = `e.scope_id, e.id, e.kind, e.parent_id, e.display_name, e.normalized_name, e.state,
  e.revision, e.current_version_id, e.modified_at, c.byte_length, c.media_type, c.id AS content_id`
export const ENTRY_FROM = `entry e
  LEFT JOIN file_version v ON v.scope_id = e.scope_id AND v.id = e.current_version_id
  LEFT JOIN content c ON c.scope_id = v.scope_id AND c.id = v.content_id`

const iso = (d: Date | string) => (d instanceof Date ? d : new Date(d)).toISOString()

/** The API's Entry shape (docs/06-api.yaml). */
export function toEntry(e: EntryRow, role: 'owner' | 'editor' | 'viewer', media?: MediaBlock) {
  const write = role !== 'viewer'
  const actions =
    e.kind === 'file' && e.current_version_id
      ? ['preview', 'download', ...(write ? ['replace', 'manage'] : []), ...(role === 'owner' ? ['publish', 'export'] : [])]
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
    starred: false,
    ...(e.current_version_id ? { versionId: e.current_version_id } : {}),
    ...(e.byte_length != null ? { bytes: e.byte_length } : {}),
    ...(e.media_type ? { mediaType: e.media_type } : {}),
    tags: [] as string[],
    actions,
    ...(media ? { media } : {}),
  }
}

/**
 * Load an entry that is live: it and every ancestor are active. A trashed ancestor hides the
 * whole subtree at once, before any background cleanup (docs/07 §3).
 */
export async function liveEntry(q: Queryable, scopeId: string, id: string, lock = false): Promise<EntryRow> {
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
  if (lock) await q.query('SELECT 1 FROM entry WHERE scope_id = $1 AND id = $2 FOR UPDATE', [scopeId, id])
  return row
}

/** A destination parent must be a live folder in the same scope, or the root (null). */
export async function requireFolder(q: Queryable, scopeId: string, parentId: unknown): Promise<string | null> {
  if (parentId === null || parentId === undefined) return null
  if (typeof parentId !== 'string') throw badRequest('invalid_parent', 'Choose a folder.')
  const parent = await liveEntry(q, scopeId, parentId)
  if (parent.kind !== 'folder') throw badRequest('invalid_parent', 'Choose a folder.')
  return parent.id
}

/** Serialize tree changes within a scope, as docs/07 asks for the first implementation. */
export async function lockTree(q: Queryable, scopeId: string) {
  await q.query('SELECT 1 FROM storage_scope WHERE id = $1 FOR UPDATE', [scopeId])
}

export const encodeCursor = (v: unknown[]) => Buffer.from(JSON.stringify(v)).toString('base64url')
export function decodeCursor(c: unknown): unknown[] | null {
  if (c === undefined) return null
  try {
    const v = JSON.parse(Buffer.from(String(c), 'base64url').toString('utf8'))
    if (Array.isArray(v)) return v
  } catch {}
  throw badRequest('invalid_cursor', 'This page link is no longer valid.')
}
