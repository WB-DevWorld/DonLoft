import type { Queryable } from './db.ts'
import { ApiError, notFound } from './errors.ts'
import { liveVersion } from './routes/versions.ts'

/**
 * Staff takedowns (migration 0050). A blocked file is closed to everyone outside its workspace, so
 * every way out of a workspace reads versions through outsideVersion() rather than liveVersion(),
 * and every new share, link or publication asks refuseIfTakenDown() first. Its owner can still
 * open it.
 */
export const REASONS = ['malware', 'scam', 'child_safety', 'violence', 'privacy', 'copyright', 'other'] as const

/**
 * For SQL that lists files to people outside: true while version v (content c) of file v.file_id is
 * not blocked, itself or as a copy of a blocked file in the same workspace.
 */
export const NOT_TAKEN_DOWN = `NOT EXISTS (SELECT 1 FROM takedown t WHERE t.scope_id = v.scope_id AND t.target_kind = 'file'
  AND t.lifted_at IS NULL AND (t.target_id = v.file_id OR (c.byte_length > 0 AND c.sha256 = ANY(t.digests))))`

async function takenDown(q: Queryable, scopeId: string, versionId: string) {
  const r = await q.query(
    `SELECT 1 FROM file_version v JOIN content c ON c.scope_id = v.scope_id AND c.id = v.content_id
     WHERE v.scope_id = $1 AND v.id = $2 AND ${NOT_TAKEN_DOWN}`,
    [scopeId, versionId],
  )
  return !r.rowCount
}

/** A version as people outside the workspace may read it: live, and not blocked by staff. */
export async function outsideVersion(q: Queryable, scopeId: string, itemId: string, versionId: string) {
  const found = await liveVersion(q, scopeId, itemId, versionId, null)
  if (await takenDown(q, scopeId, found.version.id)) throw notFound()
  return found
}

/** For changes by people outside the workspace: a blocked file is not there for them. */
export async function hideTakenDown(q: Queryable, scopeId: string, versionId: string) {
  if (await takenDown(q, scopeId, versionId)) throw notFound()
}

const refused = () =>
  new ApiError(403, 'taken_down', 'DonLoft blocked this from being shared. The reason is shown on the item. Contact support if you think this is wrong.')

/** Before a version is shared, published or handed to an app. Call it after the version was found. */
export async function refuseIfTakenDown(q: Queryable, scopeId: string, versionId: string) {
  if (await takenDown(q, scopeId, versionId)) throw refused()
}

/** Whether a collection, file request, delivery or client page is blocked. */
export async function targetTakenDown(q: Queryable, scopeId: string, kind: 'collection' | 'request' | 'delivery' | 'client', id: string) {
  const r = await q.query(
    `SELECT 1 FROM takedown WHERE scope_id = $1 AND target_kind = $2 AND target_id = $3 AND lifted_at IS NULL`,
    [scopeId, kind, id],
  )
  return r.rowCount > 0
}
export async function refuseTarget(q: Queryable, scopeId: string, kind: 'collection' | 'request' | 'delivery' | 'client', id: string) {
  if (await targetTakenDown(q, scopeId, kind, id)) throw refused()
}

export interface Blocked {
  reason: (typeof REASONS)[number]
  message: string
  at: string
}

/** What the owner is told about blocked things of one kind, by their ID. */
export async function blockedIn(q: Queryable, scopeId: string, kind: 'file' | 'collection' | 'request' | 'delivery' | 'client' | 'workspace', ids: string[]) {
  const out = new Map<string, Blocked>()
  if (!ids.length) return out
  const r = await q.query<{ target_id: string; reason: Blocked['reason']; message: string; created_at: Date | string }>(
    `SELECT target_id, reason, message, created_at FROM takedown
     WHERE scope_id = $1 AND target_kind = $2 AND target_id = ANY($3::uuid[]) AND lifted_at IS NULL`,
    [scopeId, kind, ids],
  )
  for (const t of r.rows) out.set(t.target_id, { reason: t.reason, message: t.message, at: new Date(t.created_at).toISOString() })
  return out
}
