import type { Queryable } from './db.ts'
import { LIVE_GRANT } from './shares.ts'

/** What one person looks after in a team workspace. */
export interface Held {
  files: number
  folders: number
  /** Open file requests. */
  requests: number
  /** Live shares with people outside. */
  shares: number
}
const OPEN_REQUEST = 'r.token IS NOT NULL AND r.expires_at > now()'

/** Everyone who looks after something here, whether they are still in the team or not. */
export async function heldBy(q: Queryable, scopeId: string) {
  const r = await q.query<Held & { id: string }>(
    `SELECT id, sum(files)::int AS files, sum(folders)::int AS folders, sum(requests)::int AS requests, sum(shares)::int AS shares FROM (
       SELECT coalesce(e.responsible_id, e.created_by) AS id, count(*) FILTER (WHERE e.kind = 'file') AS files,
         count(*) FILTER (WHERE e.kind = 'folder') AS folders, 0 AS requests, 0 AS shares
       FROM entry e WHERE e.scope_id = $1 AND e.state <> 'purged' GROUP BY 1
       UNION ALL
       SELECT r.created_by, 0, 0, count(*), 0 FROM file_request r WHERE r.scope_id = $1 AND ${OPEN_REQUEST} GROUP BY 1
       UNION ALL
       SELECT g.created_by, 0, 0, 0, count(*) FROM access_grant g WHERE g.scope_id = $1 AND ${LIVE_GRANT} GROUP BY 1
     ) x GROUP BY id`,
    [scopeId],
  )
  return new Map(r.rows.map(({ id, ...held }) => [id, held]))
}

/**
 * Give everything one person looks after to another member. The organization owns it before and
 * after, and who added what stays written down. Nobody's access changes. Call with the tree locked.
 */
export async function handOver(q: Queryable, scopeId: string, from: string, to: string): Promise<Held> {
  const items = await q.query<{ kind: 'file' | 'folder' }>(
    `UPDATE entry SET responsible_id = $3 WHERE scope_id = $1 AND coalesce(responsible_id, created_by) = $2 AND state <> 'purged' RETURNING kind`,
    [scopeId, from, to],
  )
  // What arrives from now on is added in the new person's name. They turn on emails themselves.
  const requests = await q.query(
    `UPDATE file_request r SET created_by = $3, notify_email = NULL WHERE r.scope_id = $1 AND r.created_by = $2 AND ${OPEN_REQUEST}`,
    [scopeId, from, to],
  )
  // Recipients see the new person's name. Nobody can be on both sides of a share.
  const shares = await q.query(
    `UPDATE access_grant g SET created_by = $3 WHERE g.scope_id = $1 AND g.created_by = $2 AND g.principal_id <> $3 AND ${LIVE_GRANT}`,
    [scopeId, from, to],
  )
  const files = items.rows.filter((x) => x.kind === 'file').length
  return { files, folders: items.rows.length - files, requests: requests.rowCount ?? 0, shares: shares.rowCount ?? 0 }
}
