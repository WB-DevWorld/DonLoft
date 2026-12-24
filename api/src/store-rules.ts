import type { Queryable } from './db.ts'
import { activeStores, type BlobStore } from './storage.ts'

/*
 * Which store a file belongs in (docs/ops/storage.md). Operators keep an ordered list of rules; the
 * first that fits wins, and a file that fits none belongs in the main store. A rule whose store is
 * not set up is passed over. New files follow the rules at once; src/store-moves.ts brings files
 * already stored in line.
 */

/** Whether rule r fits the facts f. Used for one new file and for everything stored alike. */
const FITS = `(r.scope_id IS NULL OR r.scope_id = f.scope_id)
  AND (r.scope_kind IS NULL OR r.scope_kind = f.scope_kind)
  AND (r.plan_id IS NULL OR r.plan_id = f.plan_id)
  AND (r.media IS NULL OR r.media = f.media)
  AND (r.min_bytes IS NULL OR r.min_bytes <= f.byte_length)
  AND (r.state IS NULL OR r.state = f.state)
  AND (NOT r.public OR f.public)
  AND (r.min_age_days IS NULL OR f.since <= now() - r.min_age_days * interval '1 day')`

/** The rule that decides for f, for use after FROM f. $1: accounts that take files. */
const ruleFor = (what: 'files' | 'previews') => `LEFT JOIN LATERAL (
    SELECT r.account_id, CASE WHEN r.second_account_id = ANY($1::text[]) THEN r.second_account_id END AS second
    FROM storage_rule r WHERE r.what = '${what}' AND r.account_id = ANY($1::text[]) AND ${FITS}
    ORDER BY r.position LIMIT 1) r ON true`

const mediaClass = (type: string) =>
  `CASE WHEN ${type} LIKE 'image/%' THEN 'image' WHEN ${type} LIKE 'video/%' THEN 'video' WHEN ${type} LIKE 'audio/%' THEN 'audio' ELSE 'other' END`

/**
 * Every stored file's contents and every preview with the store it belongs in (`target`), and for
 * files the store its second copy belongs in. $1: accounts that take files, the main one first.
 *
 * One stored object can be used by several versions and files. It counts as in Trash or as an
 * earlier version only when that is true of every use. `since` is when it was uploaded or, in
 * Trash, when it was put there.
 */
export const WANTED = `WITH RECURSIVE trashed AS (
    SELECT scope_id, id, trashed_at FROM entry WHERE state = 'trashed'
    UNION
    SELECT e.scope_id, e.id, t.trashed_at FROM trashed t JOIN entry e
      ON e.scope_id = t.scope_id AND e.parent_id = t.id WHERE e.state = 'active'
  ), published AS (
    SELECT scope_id, version_id FROM file_link WHERE kind = 'public' AND revoked_at IS NULL
    UNION
    SELECT c.scope_id, (p ->> 'versionId')::uuid FROM collection c, jsonb_array_elements(c.published -> 'pins') p
  ), uses AS (
    SELECT v.scope_id, v.content_id,
      CASE WHEN bool_and(t.id IS NOT NULL) THEN 'trash'
        WHEN bool_or(t.id IS NULL AND e.current_version_id = v.id) THEN 'current' ELSE 'old' END AS state,
      max(t.trashed_at) AS trashed_at, bool_or(p.version_id IS NOT NULL) AS public
    FROM file_version v JOIN entry e ON e.scope_id = v.scope_id AND e.id = v.file_id AND e.state <> 'purged'
      AND v.removed_at IS NULL
    LEFT JOIN trashed t ON t.scope_id = e.scope_id AND t.id = e.id
    LEFT JOIN published p ON p.scope_id = v.scope_id AND p.version_id = v.id
    GROUP BY v.scope_id, v.content_id
  ), f AS (
    SELECT u.scope_id, u.content_id AS id, s.kind AS scope_kind, q.plan_id, ${mediaClass('c.media_type')} AS media,
      c.byte_length, c.sha256, u.state, u.public, CASE WHEN u.state = 'trash' THEN u.trashed_at ELSE c.verified_at END AS since,
      p.account_id, p.locator
    FROM uses u JOIN content c ON c.scope_id = u.scope_id AND c.id = u.content_id
    JOIN placement p ON p.scope_id = c.scope_id AND p.content_id = c.id AND p.preferred AND p.status = 'verified'
    JOIN storage_scope s ON s.id = u.scope_id LEFT JOIN quota q ON q.scope_id = u.scope_id
  ), files AS (
    SELECT f.*, coalesce(r.account_id, ($1::text[])[1]) AS target, r.second FROM f ${ruleFor('files')}
  ), previews AS (
    SELECT f.*, coalesce(r.account_id, ($1::text[])[1]) AS target FROM (
      SELECT x.scope_id, x.id, s.kind AS scope_kind, q.plan_id, NULL::text AS media, x.byte_length, x.sha256,
        NULL::text AS state, false AS public, NULL::timestamptz AS since, x.account_id, x.locator
      FROM rendition x JOIN storage_scope s ON s.id = x.scope_id LEFT JOIN quota q ON q.scope_id = x.scope_id
    ) f ${ruleFor('previews')}
  )`

/** The store for something about to be saved. */
export async function chooseStore(
  q: Queryable,
  store: BlobStore,
  x: { what: 'files'; scopeId: string; mediaType: string; bytes: number } | { what: 'previews'; scopeId: string },
): Promise<BlobStore> {
  // One store only: nothing to choose.
  if (!store.more?.length) return store
  const stores = activeStores(store)
  const r = await q.query<{ account_id: string | null }>(
    `SELECT r.account_id FROM (
       SELECT s.id AS scope_id, s.kind AS scope_kind, q.plan_id, ${mediaClass('$3::text')} AS media, $4::bigint AS byte_length,
         'current' AS state, false AS public, now() AS since
       FROM storage_scope s LEFT JOIN quota q ON q.scope_id = s.id WHERE s.id = $2) f ${ruleFor(x.what)}`,
    [stores.map((s) => s.account), x.scopeId, x.what === 'files' ? x.mediaType : '', x.what === 'files' ? x.bytes : 0],
  )
  return stores.find((s) => s.account === r.rows[0]?.account_id) ?? store
}
