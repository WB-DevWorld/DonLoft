import type { Queryable } from './db.ts'
import { dropFromDeliveries } from './delivery-ends.ts'
import { withdrawMedia } from './media-addresses.ts'
import { endHandoffs } from './events.ts'
import { grantsAbove } from './shares.ts'

/**
 * Moving something to Trash withdraws it from everyone, for good: people, invitations, review
 * links, apps, public pages, galleries and file requests. Restoring brings it back to its workspace
 * only. What was shared is written to ended_share, so the owner can choose to share it again.
 * Call with the tree locked, and the item itself first in `ids`.
 */
export async function endSharing(q: Queryable, scopeId: string, ids: string[]) {
  const root = ids[0]
  const args = [scopeId, ids]
  const note = (kind: string, columns: string, values: string, from: string) =>
    q.query(
      `INSERT INTO ended_share AS e (scope_id, file_id, kind, ref, ${columns})
       SELECT $1::uuid, x.file_id, '${kind}', ${values} FROM (${from}) x
       ON CONFLICT (scope_id, file_id, kind, ref) DO UPDATE
         SET ended_at = now(), version_id = EXCLUDED.version_id, label = EXCLUDED.label, role = EXCLUDED.role`,
      args,
    )
  await note(
    'person',
    'principal_id, version_id, role',
    'x.principal_id::text, x.principal_id, x.version_id, x.role',
    `SELECT DISTINCT ON (file_id, principal_id) file_id, principal_id, version_id, role FROM access_grant
     WHERE scope_id = $1 AND file_id = ANY($2::uuid[]) AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())
     ORDER BY file_id, principal_id, created_at DESC`,
  )
  // Whoever could open it through a shared folder above it loses it too, and a restore does not
  // give it back (cutAbove). Someone it was also shared with directly keeps that line.
  for (const g of root ? await grantsAbove(q, scopeId, root) : [])
    await q.query(
      `INSERT INTO ended_share AS e (scope_id, file_id, kind, ref, principal_id, role) VALUES ($1, $2, 'person', $3::uuid::text, $3, $4)
       ON CONFLICT (scope_id, file_id, kind, ref) DO UPDATE SET ended_at = now(), version_id = NULL, role = EXCLUDED.role
         WHERE e.ended_at < now()`,
      [scopeId, root, g.principal_id, g.role],
    )
  await note(
    'invite',
    'version_id, label, role',
    'x.label, x.version_id, x.label, x.role',
    `SELECT DISTINCT ON (file_id, label) file_id, label, version_id, role FROM access_invite
     WHERE scope_id = $1 AND file_id = ANY($2::uuid[]) AND revoked_at IS NULL AND claimed_at IS NULL AND expires_at > now()
     ORDER BY file_id, label, created_at DESC`,
  )
  for (const kind of ['review', 'public'])
    await note(
      kind,
      'version_id, label',
      `'', x.version_id, x.name`,
      `SELECT DISTINCT ON (file_id) file_id, version_id, name FROM file_link
       WHERE scope_id = $1 AND file_id = ANY($2::uuid[]) AND kind = '${kind}' AND revoked_at IS NULL
         AND (expires_at IS NULL OR expires_at > now())
       ORDER BY file_id, created_at DESC`,
    )
  await note(
    'request',
    'label',
    'x.id::text, x.title',
    `SELECT id, folder_id AS file_id, title FROM file_request
     WHERE scope_id = $1 AND folder_id = ANY($2::uuid[]) AND token IS NOT NULL AND expires_at > now()`,
  )
  await note(
    'collection',
    'version_id, label',
    `x.id::text, x.version_id, x.title`,
    `SELECT c.id, (p ->> 'itemId')::uuid AS file_id, (p ->> 'versionId')::uuid AS version_id, c.published ->> 'title' AS title
     FROM collection c, jsonb_array_elements(c.published -> 'pins') p
     WHERE c.scope_id = $1 AND c.published IS NOT NULL AND (p ->> 'itemId')::uuid = ANY($2::uuid[])`,
  )

  const live = 'WHERE scope_id = $1 AND file_id = ANY($2::uuid[]) AND revoked_at IS NULL'
  await q.query(`UPDATE access_grant SET revoked_at = now() ${live}`, args)
  await q.query(`UPDATE access_invite SET revoked_at = now() ${live} AND claimed_at IS NULL`, args)
  await q.query(`UPDATE file_link SET revoked_at = now() ${live}`, args)
  // Not in ended_share either: a delivery is what was sent then, and is sent again as a new one.
  await dropFromDeliveries(q, scopeId, ids)
  await withdrawMedia(q, scopeId, ids)
  // Not in ended_share: the Apps page lists what was handed to apps, ended ones included.
  await endHandoffs(q, 'h.scope_id = $1 AND h.file_id = ANY($2::uuid[])', args)
  await q.query(
    `UPDATE access_request SET state = 'cancelled', decided_at = now() WHERE scope_id = $1 AND item_id = ANY($2::uuid[]) AND state = 'pending'`,
    args,
  )
  await q.query(`UPDATE file_request SET token = NULL WHERE scope_id = $1 AND folder_id = ANY($2::uuid[])`, args)
  await dropPins(q, scopeId, ids)
}

/** Drop the files from every collection. A gallery with nothing left is withdrawn. */
export async function dropPins(q: Queryable, scopeId: string, ids: string[]) {
  const args = [scopeId, ids]
  const pins = (edition: string) =>
    `CASE WHEN ${edition} IS NULL THEN NULL ELSE jsonb_set(${edition}, '{pins}', coalesce((
       SELECT jsonb_agg(p ORDER BY n) FROM jsonb_array_elements(${edition} -> 'pins') WITH ORDINALITY x (p, n)
       WHERE NOT ((p ->> 'itemId')::uuid = ANY($2::uuid[]))), '[]')) END`
  await q.query(
    `UPDATE collection c SET draft = ${pins('draft')}, published = ${pins('published')}, updated_at = now()
     WHERE scope_id = $1 AND EXISTS (
       SELECT 1 FROM jsonb_array_elements(coalesce(draft -> 'pins', '[]') || coalesce(published -> 'pins', '[]')) p
       WHERE (p ->> 'itemId')::uuid = ANY($2::uuid[]))`,
    args,
  )
  await q.query(
    `UPDATE collection SET draft = coalesce(draft, published), published = NULL, token = NULL, published_at = NULL
     WHERE scope_id = $1 AND published -> 'pins' = '[]'::jsonb`,
    [scopeId],
  )
}

interface EndedRow {
  id: string
  file_id: string
  file_name: string
  kind: 'person' | 'invite' | 'review' | 'public' | 'collection' | 'request'
  principal_id: string | null
  version_id: string | null
  label: string | null
  role: string | null
  person: string | null
  ended_at: Date | string
}

/** An item and every live item below it. */
export const BELOW = `WITH RECURSIVE down AS (
    SELECT id FROM entry WHERE scope_id = $1 AND id = $2
    UNION ALL
    SELECT c.id FROM entry c JOIN down ON c.scope_id = $1 AND c.parent_id = down.id WHERE c.state = 'active'
  )`

/** What Trash ended on an item and everything in it, without what has been shared again since. */
export async function endedSharing(q: Queryable, scopeId: string, itemId: string) {
  const r = await q.query<EndedRow>(
    `${BELOW}
     SELECT s.id, s.file_id, e.display_name AS file_name, s.kind, s.principal_id, s.version_id, s.label, s.role, s.ended_at,
       p.display_name AS person
     FROM ended_share s JOIN down ON down.id = s.file_id
     JOIN entry e ON e.scope_id = s.scope_id AND e.id = s.file_id
     LEFT JOIN principal p ON p.id = s.principal_id
     WHERE s.scope_id = $1 AND NOT CASE s.kind
       WHEN 'person' THEN EXISTS (SELECT 1 FROM access_grant g WHERE g.scope_id = $1 AND g.file_id = s.file_id
         AND g.principal_id = s.principal_id AND g.revoked_at IS NULL)
       WHEN 'invite' THEN EXISTS (SELECT 1 FROM access_invite i WHERE i.scope_id = $1 AND i.file_id = s.file_id
         AND i.label = s.ref AND i.created_at > s.ended_at)
       WHEN 'collection' THEN EXISTS (SELECT 1 FROM collection c WHERE c.scope_id = $1 AND c.id::text = s.ref
         AND c.published -> 'pins' @> jsonb_build_array(jsonb_build_object('itemId', s.file_id::text)))
       WHEN 'request' THEN false
       ELSE EXISTS (SELECT 1 FROM file_link l WHERE l.scope_id = $1 AND l.file_id = s.file_id AND l.kind = s.kind
         AND l.revoked_at IS NULL)
     END
     ORDER BY e.display_name, s.kind, s.id LIMIT 500`,
    [scopeId, itemId],
  )
  return r.rows.map((x) => ({
    id: x.id,
    fileId: x.file_id,
    fileName: x.file_name,
    kind: x.kind,
    label: (x.kind === 'person' ? x.person : x.label) || 'Someone',
    ...(x.principal_id ? { principalId: x.principal_id } : {}),
    ...(x.version_id ? { versionId: x.version_id } : {}),
    ...(x.role ? { role: x.role } : {}),
    endedAt: new Date(x.ended_at).toISOString(),
  }))
}

/** Forget what Trash ended on an item and everything in it. */
export async function forgetEnded(q: Queryable, scopeId: string, itemId: string) {
  await q.query(`${BELOW} DELETE FROM ended_share WHERE scope_id = $1 AND file_id IN (SELECT id FROM down)`, [scopeId, itemId])
}
