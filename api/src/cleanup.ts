import { randomUUID } from 'node:crypto'
import { noteActivity } from './activity.ts'
import type { Config } from './config.ts'
import type { Db, Queryable } from './db.ts'
import { lockTree } from './entries.ts'
import { emit } from './events.ts'
import { heldFile, heldVersion } from './holds.ts'
import { safeSql } from './safety.ts'

/*
 * What DonLoft may delete by itself (docs/32-keeping-files.md): items whose time in Trash is over,
 * earlier versions past a rule the workspace's owner chose, and files an app stored for a limited
 * time. A file's current version is never touched here, and a hold (src/holds.ts) always wins.
 */

/** Days between choosing a rule and the first removal. */
export const RULE_WAIT_DAYS = 7

export interface Keep {
  keepLatest: number
  /** Days since a version was replaced. 0: only the number counts. */
  keepDays: number
}

const pinned = (edition: string, v: string) =>
  `EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(k.${edition} -> 'pins', '[]')) p WHERE (p ->> 'versionId') = ${v}.id::text)`

/**
 * Whether something still points at version v, so it must stay. Every new way to share, publish or
 * refer to one version belongs here. Never name a table here as v is named outside (`a`): it would
 * hide v, and the version would look unused.
 */
export const inUse = (v: string) => `(
  EXISTS (SELECT 1 FROM access_grant g WHERE g.scope_id = ${v}.scope_id AND g.file_id = ${v}.file_id AND g.version_id = ${v}.id
    AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at > now()))
  OR EXISTS (SELECT 1 FROM access_invite i WHERE i.scope_id = ${v}.scope_id AND i.file_id = ${v}.file_id AND i.version_id = ${v}.id
    AND i.revoked_at IS NULL AND i.claimed_at IS NULL AND i.expires_at > now())
  OR EXISTS (SELECT 1 FROM file_link l WHERE l.scope_id = ${v}.scope_id AND l.file_id = ${v}.file_id AND l.version_id = ${v}.id
    AND l.revoked_at IS NULL AND (l.expires_at IS NULL OR l.expires_at > now()))
  OR EXISTS (SELECT 1 FROM delivery_item di JOIN delivery d ON d.scope_id = di.scope_id AND d.id = di.delivery_id
    WHERE di.scope_id = ${v}.scope_id AND di.file_id = ${v}.file_id AND di.version_id = ${v}.id AND di.removed_at IS NULL
      AND d.revoked_at IS NULL AND d.expires_at > now())
  OR EXISTS (SELECT 1 FROM file_handoff h WHERE h.scope_id = ${v}.scope_id AND h.file_id = ${v}.file_id AND h.version_id = ${v}.id
    AND h.ended_at IS NULL AND h.expires_at > now())
  -- An app's record uses exactly this version. EXPIRED covers records that use the file as a whole.
  OR EXISTS (SELECT 1 FROM file_reference r WHERE r.app_scope_id = ${v}.scope_id AND r.file_id = ${v}.file_id AND r.version_id = ${v}.id)
  OR EXISTS (SELECT 1 FROM comment_thread t WHERE t.scope_id = ${v}.scope_id AND t.file_id = ${v}.file_id AND t.version_id = ${v}.id)
  OR EXISTS (SELECT 1 FROM delivery_answer_item da WHERE da.scope_id = ${v}.scope_id AND da.file_id = ${v}.file_id AND da.version_id = ${v}.id)
  OR EXISTS (SELECT 1 FROM link_answer la WHERE la.scope_id = ${v}.scope_id AND la.file_id = ${v}.file_id AND la.version_id = ${v}.id)
  OR EXISTS (SELECT 1 FROM client_page cp WHERE cp.scope_id = ${v}.scope_id AND cp.logo_file_id = ${v}.file_id AND cp.logo_version_id = ${v}.id
    AND cp.revoked_at IS NULL AND cp.expires_at > now())
  -- A copy to the owner's own storage still has to read it.
  OR EXISTS (SELECT 1 FROM export_item i JOIN export_job j ON j.scope_id = i.scope_id AND j.id = i.job_id
    WHERE i.scope_id = ${v}.scope_id AND i.ref = ${v}.id AND i.state = 'pending' AND j.state IN ('running', 'paused'))
  -- Staff still have to look at what was reported.
  OR EXISTS (SELECT 1 FROM abuse_report r WHERE r.scope_id = ${v}.scope_id AND r.target_kind = 'file' AND r.target_id = ${v}.file_id
    AND r.version_id = ${v}.id AND r.state = 'open')
  -- Offered to be shared again after a restore from Trash.
  OR EXISTS (SELECT 1 FROM ended_share s WHERE s.scope_id = ${v}.scope_id AND s.file_id = ${v}.file_id AND s.version_id = ${v}.id)
  OR EXISTS (SELECT 1 FROM collection k WHERE k.scope_id = ${v}.scope_id AND (${pinned('draft', v)} OR ${pinned('published', v)})))`

/** The folders of scope $1 whose contents are hidden, because they or one above are in Trash or gone. */
const HIDDEN = `hidden AS (
    SELECT id FROM entry WHERE scope_id = $1 AND kind = 'folder' AND state <> 'active'
    UNION
    SELECT c.id FROM hidden h JOIN entry c ON c.scope_id = $1 AND c.parent_id = h.id AND c.kind = 'folder')`

/**
 * Every version of the live files of scope $1 (of file $2 only, unless null), judged by keeping the
 * newest $3 and what was replaced in the last $4 days: `old` is past both, `removable` is old and
 * needed by nobody. While a newer version is being checked or blocked (src/safety.ts), the newest one
 * that can be opened stays.
 */
const JUDGED = `WITH RECURSIVE ${HIDDEN}, placed AS (
    SELECT v.scope_id, v.file_id, v.id, v.content_id, e.display_name, v.id = e.current_version_id AS current,
      row_number() OVER (PARTITION BY v.file_id ORDER BY v.sequence DESC) AS place,
      lead(v.created_at) OVER (PARTITION BY v.file_id ORDER BY v.sequence) AS replaced_at,
      ${safeSql('c')} AND NOT coalesce(bool_or(${safeSql('c')}) OVER (PARTITION BY v.file_id ORDER BY v.sequence
        ROWS BETWEEN 1 FOLLOWING AND UNBOUNDED FOLLOWING), false) AS newest_safe
    FROM file_version v JOIN entry e ON e.scope_id = v.scope_id AND e.id = v.file_id
    JOIN content c ON c.scope_id = v.scope_id AND c.id = v.content_id
    WHERE v.scope_id = $1 AND ($2::uuid IS NULL OR v.file_id = $2::uuid) AND v.removed_at IS NULL AND e.state = 'active'
      AND (e.parent_id IS NULL OR e.parent_id NOT IN (SELECT id FROM hidden))
  ), aged AS (
    SELECT p.*, NOT p.current AND NOT p.newest_safe AND p.place > $3::int AND p.replaced_at <= now() - make_interval(days => $4::int) AS old FROM placed p
  ), judged AS (
    SELECT a.*, CASE WHEN a.old THEN NOT ${inUse('a')} AND NOT ${heldVersion('a.scope_id', 'a.file_id', 'a.id')} ELSE false END AS removable
    FROM aged a
  )`
/** Space comes back only when no remaining version of the file has the same contents. */
const BY_FILE = `, contents AS (
    SELECT j.file_id, j.display_name, j.content_id, count(*) FILTER (WHERE j.removable) AS versions,
      count(*) FILTER (WHERE j.old AND NOT j.removable) AS kept, bool_and(j.removable) AS gone
    FROM judged j GROUP BY j.file_id, j.display_name, j.content_id
  ), files AS (
    SELECT x.file_id, x.display_name, sum(x.versions)::int AS versions, sum(x.kept)::int AS kept,
      coalesce(sum(c.byte_length) FILTER (WHERE x.gone), 0)::bigint AS bytes
    FROM contents x JOIN content c ON c.scope_id = $1 AND c.id = x.content_id GROUP BY x.file_id, x.display_name
  )`

export interface Preview {
  versions: number
  bytes: number
  files: number
  /** Old enough to go, but shared, published, discussed or protected. */
  keptVersions: number
  largest: { fileId: string; name: string; versions: number; bytes: number }[]
}

/** What keeping only this much would remove now. */
export async function previewVersions(q: Queryable, scopeId: string, keep: Keep, fileId: string | null = null): Promise<Preview> {
  const r = await q.query<{ file_id: string; display_name: string; versions: number; bytes: number; all_versions: number; all_bytes: number; all_files: number; all_kept: number }>(
    `${JUDGED}${BY_FILE}, totals AS (
       SELECT coalesce(sum(versions), 0)::int AS all_versions, coalesce(sum(bytes), 0)::bigint AS all_bytes,
         count(*) FILTER (WHERE versions > 0)::int AS all_files, coalesce(sum(kept), 0)::int AS all_kept FROM files)
     SELECT f.file_id, f.display_name, f.versions, f.bytes, t.* FROM totals t
     LEFT JOIN files f ON f.versions > 0 ORDER BY f.bytes DESC NULLS LAST, f.versions DESC, f.file_id LIMIT 10`,
    [scopeId, fileId, keep.keepLatest, keep.keepDays],
  )
  const t = r.rows[0]!
  return {
    versions: t.all_versions,
    bytes: t.all_bytes,
    files: t.all_files,
    keptVersions: t.all_kept,
    largest: r.rows.filter((f) => f.file_id).map((f) => ({ fileId: f.file_id, name: f.display_name, versions: f.versions, bytes: f.bytes })),
  }
}

/**
 * Remove a file's earlier versions that `keep` does not cover. For good. Call with the tree locked,
 * so nobody can share or hold one of them meanwhile; the bytes go after the commit (removeRetired).
 */
export async function removeVersions(q: Queryable, scopeId: string, fileId: string, keep: Keep, actorId: string | null) {
  const gone = await q.query<{ id: string; content_id: string }>(
    `${JUDGED} SELECT id, content_id FROM judged WHERE removable`,
    [scopeId, fileId, keep.keepLatest, keep.keepDays],
  )
  const ids = gone.rows.map((v) => v.id)
  if (!ids.length) return { versions: 0, bytes: 0 }
  await q.query('UPDATE file_version SET removed_at = now() WHERE scope_id = $1 AND id = ANY($2::uuid[])', [scopeId, ids])
  const contents = [...new Set(gone.rows.map((v) => v.content_id))]
  // Counted again rather than counted down, so the number always says what is there.
  await q.query(
    `UPDATE file_content_ref r SET ref_count = (SELECT count(*) FROM file_version v
       WHERE v.scope_id = r.scope_id AND v.file_id = r.file_id AND v.content_id = r.content_id AND v.removed_at IS NULL)
     WHERE r.scope_id = $1 AND r.file_id = $2 AND r.content_id = ANY($3::uuid[]) AND r.ref_count > 0`,
    [scopeId, fileId, contents],
  )
  const freed = await q.query<{ id: string; byte_length: number }>(
    `SELECT c.id, c.byte_length FROM file_content_ref r JOIN content c ON c.scope_id = r.scope_id AND c.id = r.content_id
     WHERE r.scope_id = $1 AND r.file_id = $2 AND r.content_id = ANY($3::uuid[]) AND r.ref_count = 0`,
    [scopeId, fileId, contents],
  )
  const bytes = freed.rows.reduce((n, c) => n + c.byte_length, 0)
  if (freed.rows.length) {
    await q.query(`INSERT INTO usage_entry (scope_id, action, operation_id, logical_delta) VALUES ($1, 'remove-versions', $2, $3)`, [
      scopeId,
      randomUUID(),
      -bytes,
    ])
    await q.query('UPDATE quota SET committed_bytes = committed_bytes - $2, updated_at = now() WHERE scope_id = $1', [scopeId, bytes])
    await q.query(
      `UPDATE placement p SET status = 'retired', preferred = false
       WHERE p.scope_id = $1 AND p.content_id = ANY($2::uuid[]) AND p.status <> 'retired'
         -- A copy elsewhere still uses these bytes.
         AND NOT EXISTS (SELECT 1 FROM file_content_ref r WHERE r.scope_id = p.scope_id AND r.content_id = p.content_id AND r.ref_count > 0)`,
      [scopeId, freed.rows.map((c) => c.id)],
    )
  }
  await q.query('DELETE FROM version_about WHERE scope_id = $1 AND version_id = ANY($2::uuid[])', [scopeId, ids])
  await noteActivity(q, scopeId, actorId, 'versions.removed', fileId, { count: ids.length })
  await emit(q, scopeId, 'version.removed', fileId, { versionIds: ids, bytes, reason: actorId ? 'owner' : 'retention' })
  return { versions: ids.length, bytes }
}

export interface RuleRow {
  keep_latest: number
  keep_days: number
  set_at: Date | string
  starts_at: Date | string
  set_by: string | null
}
export async function versionRule(q: Queryable, scopeId: string) {
  const r = await q.query<RuleRow>(
    `SELECT r.keep_latest, r.keep_days, r.set_at, r.starts_at, p.display_name AS set_by
     FROM version_rule r JOIN principal p ON p.id = r.set_by WHERE r.scope_id = $1`,
    [scopeId],
  )
  return r.rows[0] ?? null
}

/** Apply the rules owners chose, a file at a time. Run on a timer; safe to repeat. */
export async function applyVersionRules(db: Db, limit = 200) {
  const scopes = await db.query<{ scope_id: string; keep_latest: number; keep_days: number }>(
    `SELECT r.scope_id, r.keep_latest, r.keep_days FROM version_rule r JOIN storage_scope s ON s.id = r.scope_id
     WHERE r.starts_at <= now() AND s.state = 'active' ORDER BY random()`,
  )
  let removed = 0
  let left = limit
  for (const s of scopes.rows) {
    if (left <= 0) break
    const files = await db.query<{ file_id: string }>(`${JUDGED} SELECT DISTINCT file_id FROM judged WHERE removable LIMIT $5`, [
      s.scope_id,
      null,
      s.keep_latest,
      s.keep_days,
      left,
    ])
    left -= files.rows.length
    for (const f of files.rows)
      removed += await db.tx(async (q) => {
        await lockTree(q, s.scope_id)
        // The owner may have changed or ended the rule meanwhile.
        const now = await q.query<{ keep_latest: number; keep_days: number }>(
          'SELECT keep_latest, keep_days FROM version_rule WHERE scope_id = $1 AND starts_at <= now()',
          [s.scope_id],
        )
        const rule = now.rows[0]
        if (!rule) return 0
        const keep = { keepLatest: rule.keep_latest, keepDays: rule.keep_days }
        return (await removeVersions(q, s.scope_id, f.file_id, keep, null)).versions
      })
  }
  return removed
}

/**
 * Days until a trashed entry e is deleted for good, given the server's number as parameter `std`:
 * what was promised when it was trashed, or more if its workspace's plan gives more now. Null: never.
 */
export const TRASH_PLAN = `LEFT JOIN quota tq ON tq.scope_id = e.scope_id LEFT JOIN plan tp ON tp.id = tq.plan_id`
export const trashDays = (std: string) => `(CASE
  WHEN coalesce(e.trash_days, ${std}::int) = 0 OR coalesce(tp.trash_days, ${std}::int) = 0 THEN NULL
  ELSE greatest(coalesce(e.trash_days, ${std}::int), coalesce(tp.trash_days, ${std}::int)) END)`

/** Days an item trashed now stays in Trash. 0: until it is deleted by hand. */
export async function trashDaysNow(q: Queryable, config: Config, scopeId: string): Promise<number> {
  const r = await q.query<{ days: number | null }>(
    'SELECT p.trash_days AS days FROM quota q JOIN plan p ON p.id = q.plan_id WHERE q.scope_id = $1',
    [scopeId],
  )
  return r.rows[0]?.days ?? config.trashRetentionDays
}

/** Temporary files whose time is over and that nobody was given since (src/routes/lifecycle.ts deletes them). */
export const EXPIRED = `e.state = 'active' AND e.kind = 'file' AND e.expires_at <= now()
  AND EXISTS (SELECT 1 FROM storage_scope s WHERE s.id = e.scope_id AND s.kind = 'application' AND s.state = 'active')
  AND NOT EXISTS (SELECT 1 FROM file_link l WHERE l.scope_id = e.scope_id AND l.file_id = e.id
    AND l.revoked_at IS NULL AND (l.expires_at IS NULL OR l.expires_at > now()))
  AND NOT EXISTS (SELECT 1 FROM file_reference r WHERE r.app_scope_id = e.scope_id AND r.file_id = e.id)
  AND NOT EXISTS (SELECT 1 FROM file_version v WHERE v.scope_id = e.scope_id AND v.file_id = e.id AND ${inUse('v')})
  AND NOT ${heldFile('e.scope_id', 'e.id')}`
