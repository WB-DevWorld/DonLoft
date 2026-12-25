import type { Actor } from './auth.ts'
import type { Queryable } from './db.ts'
import { liveEntry, type EntryRow } from './entries.ts'
import { ApiError, badRequest, notFound } from './errors.ts'
import { emit } from './events.ts'
import { liveVersion } from './routes/versions.ts'
import { safeSql } from './safety.ts'
import { labelOf, shareEnd } from './sensitive.ts'
import { hideTakenDown, refuseIfTakenDown } from './takedown.ts'

/**
 * Access given to one person (table access_grant): to one version of a file, to a file as it is
 * now, or to a folder with everything in it. This file answers what a grant reaches.
 */
export type ShareRole = 'viewer' | 'downloader' | 'editor'
export interface Grant {
  scope_id: string
  id: string
  /** The shared file or folder. */
  file_id: string
  /** Null: whatever the current version is, or a folder. */
  version_id: string | null
  principal_id: string
  role: ShareRole
  expires_at: Date | string | null
  revoked_at: Date | string | null
}
export const GRANT_COLUMNS = 'g.scope_id, g.id, g.file_id, g.version_id, g.principal_id, g.role, g.expires_at, g.revoked_at'
/** For a query over access_grant g. */
export const LIVE_GRANT = 'g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at > now())'

const rank: Record<ShareRole, number> = { viewer: 1, downloader: 2, editor: 3 }
export const viewOnly = () =>
  new ApiError(403, 'view_only', 'This was shared with you for viewing only. Ask the person who shared it if you need more.')

/**
 * The caller's own live grant. Everything else answers "not found", whoever it belongs to. `hold`
 * keeps it from ending until the transaction does. A change locks the tree before it holds a grant,
 * as withdrawing does, so the two never wait on each other.
 */
export async function openGrant(q: Queryable, actor: Actor, accessId: string, need: ShareRole, hold = false): Promise<Grant> {
  if (!/^[0-9a-f-]{36}$/i.test(accessId)) throw notFound()
  const r = await q.query<Grant>(
    `SELECT ${GRANT_COLUMNS} FROM access_grant g JOIN storage_scope s ON s.id = g.scope_id AND s.state = 'active'
     WHERE g.id = $1 AND g.principal_id = $2 AND ${LIVE_GRANT}${hold ? ' FOR SHARE OF g' : ''}`,
    [accessId, actor.principalId],
  )
  const g = r.rows[0]
  if (!g) throw notFound()
  if (rank[g.role] < rank[need]) {
    if (need === 'downloader') throw viewOnly()
    throw new ApiError(403, 'not_an_editor', 'This was shared with you without editing. Ask the person who shared it if you need to change it.')
  }
  return g
}

/** An item and every folder above it, with the items between, for finding grants above an item. */
const UP = `WITH RECURSIVE up AS (
    SELECT id, parent_id, ARRAY[id] AS path, sensitivity, false AS label_below FROM entry WHERE scope_id = $1 AND id = $2
    UNION ALL
    SELECT p.id, p.parent_id, up.path || p.id, p.sensitivity, up.label_below OR up.sensitivity IS NOT NULL FROM entry p JOIN up ON p.scope_id = $1 AND p.id = up.parent_id
  )`
/**
 * Sharing a folder does not give away what is labelled inside it (src/sensitive.ts), unless the shared
 * folder is covered by a label itself.
 */
const LABEL_ALLOWS = `(NOT up.label_below OR EXISTS (SELECT 1 FROM up t WHERE t.sensitivity IS NOT NULL AND cardinality(t.path) >= cardinality(up.path)))`
const REACHES = `${LABEL_ALLOWS} AND NOT EXISTS (SELECT 1 FROM share_cut c WHERE c.scope_id = $1 AND c.grant_id = g.id AND c.entry_id = ANY(up.path))`

/** A live item this grant reaches: the shared item itself, or something inside the shared folder. */
export async function reached(q: Queryable, g: Grant, itemId: string, lock = false): Promise<EntryRow> {
  const e = await liveEntry(q, g.scope_id, itemId, null, lock)
  // Blocked by staff: gone for everyone outside the workspace, for changes too.
  if (!g.version_id && e.current_version_id) await hideTakenDown(q, g.scope_id, e.current_version_id)
  if (e.id === g.file_id) return e
  const r = await q.query(`${UP} SELECT 1 FROM up JOIN access_grant g ON g.scope_id = $1 AND g.id = $3 AND g.file_id = up.id WHERE ${REACHES}`, [
    g.scope_id,
    e.id,
    g.id,
  ])
  if (!r.rowCount) throw notFound()
  return e
}

/**
 * SQL: the newest version of file e that may be opened. One that is being checked for viruses or
 * was blocked never takes the place of the one before it.
 */
export const LATEST_SAFE = `(SELECT sv.id FROM file_version sv JOIN content sc ON sc.scope_id = sv.scope_id AND sc.id = sv.content_id
  WHERE sv.scope_id = e.scope_id AND sv.file_id = e.id AND sv.removed_at IS NULL AND ${safeSql('sc')} ORDER BY sv.sequence DESC LIMIT 1)`
/**
 * The version a share shows: the one it names, or the latest that may be opened. When there is none
 * yet, the current one, which reading then refuses with the reason. Null for a folder.
 */
export async function shownId(q: Queryable, e: EntryRow, versionId: string | null) {
  if (versionId || !e.current_version_id) return versionId
  const r = await q.query<{ id: string | null }>(`SELECT ${LATEST_SAFE} AS id FROM entry e WHERE e.scope_id = $1 AND e.id = $2`, [e.scope_id, e.id])
  return r.rows[0]?.id ?? e.current_version_id
}
/** Before something is shared: what the other person would open is there, passed its check and is not blocked by staff. */
export async function mayBeShared(q: Queryable, e: EntryRow, versionId: string | null) {
  const shown = await shownId(q, e, versionId)
  if (!shown) return
  await liveVersion(q, e.scope_id, e.id, shown, null)
  await refuseIfTakenDown(q, e.scope_id, shown)
}

/** A folder this grant reaches, to put something in. Null means the shared folder itself. */
export async function reachedFolder(q: Queryable, g: Grant, parentId: string | null): Promise<string> {
  const e = await reached(q, g, parentId ?? g.file_id)
  if (e.kind !== 'folder') throw badRequest('invalid_parent', 'Choose a folder.')
  return e.id
}

export interface Above extends Grant {
  /** The person's name. */
  name: string | null
  /** The shared folder's name. */
  folder: string
}
/** Live grants on the folders above an item that reach it, or with `cut`, also those that no longer do. */
export async function grantsAbove(q: Queryable, scopeId: string, itemId: string, cut = false) {
  const r = await q.query<Above>(
    `${UP} SELECT ${GRANT_COLUMNS}, p.display_name AS name, f.display_name AS folder
     FROM up JOIN access_grant g ON g.scope_id = $1 AND g.file_id = up.id AND ${LIVE_GRANT}
     JOIN entry f ON f.scope_id = $1 AND f.id = up.id
     JOIN principal p ON p.id = g.principal_id
     WHERE up.id <> $2 ${cut ? '' : `AND ${REACHES}`} ORDER BY p.display_name, g.id`,
    [scopeId, itemId],
  )
  return r.rows
}
/** Live grants that would reach something new inside this folder. */
async function grantsInto(q: Queryable, scopeId: string, folderId: string | null) {
  if (!folderId) return []
  const r = await q.query<{ id: string }>(
    `${UP} SELECT g.id FROM up JOIN access_grant g ON g.scope_id = $1 AND g.file_id = up.id AND ${LIVE_GRANT} WHERE ${REACHES}`,
    [scopeId, folderId],
  )
  return r.rows.map((g) => g.id)
}

/** The grants that would start to reach an item in another folder. Call with the tree locked. */
export async function newlyReached(q: Queryable, scopeId: string, itemId: string, folderId: string | null) {
  const into = await grantsInto(q, scopeId, folderId)
  if (!into.length) return []
  const had = new Set((await grantsAbove(q, scopeId, itemId, true)).map((g) => g.id))
  return into.filter((id) => !had.has(id))
}
/** Putting an item into a shared folder on purpose undoes an earlier cut there. */
export async function rejoin(q: Queryable, scopeId: string, itemId: string, grantIds: string[]) {
  if (grantIds.length)
    await q.query('DELETE FROM share_cut WHERE scope_id = $1 AND entry_id = $2 AND grant_id = ANY($3::uuid[])', [scopeId, itemId, grantIds])
}
/**
 * After a restore, or when a label is taken off: nobody reaches the item through a folder above it,
 * whenever that was shared, except by the grants in `keep`.
 */
export async function cutAbove(q: Queryable, scopeId: string, itemId: string, keep: string[] = []) {
  await q.query(
    `${UP} INSERT INTO share_cut (scope_id, grant_id, entry_id)
     SELECT $1, g.id, $2 FROM up JOIN access_grant g ON g.scope_id = $1 AND g.file_id = up.id AND ${LIVE_GRANT}
     WHERE up.id <> $2 AND g.id <> ALL($3::uuid[]) ON CONFLICT DO NOTHING`,
    [scopeId, itemId, keep],
  )
}

/**
 * Give one person access, in place of what they had to the same version, or to the same file or
 * folder as it is now. Call with the tree locked and the item and person checked.
 */
export async function giveAccess(
  q: Queryable,
  to: { scopeId: string; itemId: string; versionId: string | null; principalId: string; role: ShareRole; by: string; expiresAt?: string | null },
): Promise<Grant> {
  const label = await labelOf(q, to.scopeId, to.itemId)
  const event = (id: string) => ({ accessId: id, ...(to.versionId ? { versionId: to.versionId } : {}) })
  const old = await q.query<{ id: string; expires_at: Date | string | null }>(
    `UPDATE access_grant SET revoked_at = now()
     WHERE scope_id = $1 AND file_id = $2 AND version_id IS NOT DISTINCT FROM $3::uuid AND principal_id = $4 AND revoked_at IS NULL RETURNING id, expires_at`,
    [to.scopeId, to.itemId, to.versionId, to.principalId],
  )
  for (const o of old.rows) await emit(q, to.scopeId, 'grant.revoked', to.itemId, event(o.id))
  // Labelled things are shared for a limited time. Changing what someone may do keeps the end they had.
  const had = old.rows.find((o) => o.expires_at && new Date(o.expires_at) > new Date())?.expires_at
  const expiresAt = label ? shareEnd(to.expiresAt ?? had) : (to.expiresAt ?? null)
  const g = (
    await q.query<Grant>(
      `INSERT INTO access_grant AS g (scope_id, file_id, version_id, principal_id, role, created_by, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${GRANT_COLUMNS}`,
      [to.scopeId, to.itemId, to.versionId, to.principalId, to.role, to.by, expiresAt],
    )
  ).rows[0]!
  // Changing what someone may do must not bring back what was taken out of the folder's reach.
  await q.query(
    `INSERT INTO share_cut (scope_id, grant_id, entry_id, cut_at)
     SELECT scope_id, $2, entry_id, min(cut_at) FROM share_cut WHERE scope_id = $1 AND grant_id = ANY($3::uuid[]) GROUP BY scope_id, entry_id`,
    [to.scopeId, g.id, old.rows.map((o) => o.id)],
  )
  await emit(q, to.scopeId, 'grant.created', to.itemId, event(g.id))
  return g
}

/** What a share may be: folders and editing always follow the latest, single versions only for files. */
export function checkShare(kind: 'file' | 'folder', versionId: string | null, role: ShareRole) {
  if (kind === 'folder' && versionId) throw badRequest('folder_version', 'A folder is shared with everything in it, not one version.')
  if (role === 'editor' && versionId) throw badRequest('editor_version', 'Someone who can edit works on the latest version. Share without a version.')
}
