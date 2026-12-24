import { randomUUID } from 'node:crypto'
import { noteActivity } from './activity.ts'
import type { Db, Queryable } from './db.ts'
import type { Meter } from './meter.ts'
import { isSafe, type Safety } from './safety.ts'
import type { Sealer } from './sealed.ts'
import { allStores, readObject, type BlobStore } from './storage.ts'
import { openTarget, SourceError, TargetError, type OpenTarget, type Target, type TargetKeys } from './target.ts'
import { manifests } from './moving-out-manifest.ts'

/*
 * Copies a workspace into S3-compatible storage its owner controls (docs/32-moving-out.md). What is
 * copied is fixed when the job starts. Each file version is sent, read back whole and compared with
 * the SHA-256 DonLoft recorded when it was saved. The keys are deleted from the database in the same
 * step that ends or pauses the job. Nothing in DonLoft changes or is deleted.
 */

export const KINDS = ['images', 'video', 'audio', 'other'] as const
export interface Selection {
  /** Only these folders and what is in them. Null: the whole workspace. */
  folderIds: string[] | null
  kinds: (typeof KINDS)[number][] | null
  versions: 'all' | 'current'
  trash: boolean
}
/** Why a job is paused or was cancelled. */
export type JobReason = 'refused' | 'bucket' | 'blocked' | 'unreachable' | 'keys_gone' | 'asked' | 'no_access'
/** Why one version was not copied. */
export type ItemReason = 'damaged' | 'unreadable' | 'mismatch' | 'deleted' | 'being_checked' | 'file_blocked'

export interface JobRow {
  scope_id: string
  id: string
  created_by: string
  state: 'running' | 'paused' | 'done' | 'cancelled'
  reason: JobReason | null
  selection: Selection
  target: Target
  keys: Uint8Array | null
  key_id: string | null
  keys_at: Date | null
  created_at: Date
  attempts: number
  finished_at: Date | null
  report: Counts | null
}
export interface Counts {
  versions: number
  files: number
  folders: number
  bytes: number
  copied: number
  copiedBytes: number
  failed: number
  skipped: number
}

const purpose = (scopeId: string, jobId: string) => `export ${scopeId} ${jobId}`
export const sealKeys = (sealer: Sealer, scopeId: string, jobId: string, keys: TargetKeys) => sealer.seal(keys, purpose(scopeId, jobId))

/** Keys are used for at most this long before their owner is asked again. */
export const KEY_DAYS = 7
/** Waits after a target that did not answer: about a day in all. */
const RETRY_MINUTES = [1, 5, 15, 30, 60, 120, 240, 360, 720]
const LEASE_SECONDS = 60
const AT_ONCE = 3
const TRIES = 3

/**
 * Fix what a job copies: every folder and file version chosen, with the path each gets. Live names
 * are unique in their folder, so live paths are too; something in Trash carries part of its ID.
 */
export async function listItems(q: Queryable, scopeId: string, jobId: string, s: Selection) {
  await q.query(
    `WITH RECURSIVE tree AS (
       SELECT e.id, e.kind, e.parent_id, e.display_name, e.current_version_id, e.state = 'trashed' AS trashed,
         CASE WHEN e.state = 'trashed' THEN 'Trash/' || e.display_name || ' (' || left(e.id::text, 8) || ')' ELSE 'Files/' || e.display_name END AS path,
         ($3::uuid[] IS NULL OR e.id = ANY($3::uuid[])) AS chosen
       FROM entry e WHERE e.scope_id = $1 AND e.parent_id IS NULL AND e.state <> 'purged'
       UNION ALL
       SELECT e.id, e.kind, e.parent_id, e.display_name, e.current_version_id, t.trashed OR e.state = 'trashed',
         CASE WHEN e.state = 'trashed' THEN 'Trash/' || e.display_name || ' (' || left(e.id::text, 8) || ')' ELSE t.path || '/' || e.display_name END,
         t.chosen OR e.id = ANY($3::uuid[])
       FROM entry e JOIN tree t ON e.parent_id = t.id AND t.kind = 'folder' WHERE e.scope_id = $1 AND e.state <> 'purged'
     ), picked AS (SELECT * FROM tree WHERE chosen AND ($4::boolean OR NOT trashed)),
     rows AS (
       SELECT id AS ref, 'folder' AS kind, id AS entry_id, parent_id, display_name, path, trashed, false AS is_current, 0::bigint AS bytes, 'listed' AS state
       FROM picked WHERE kind = 'folder'
       UNION ALL
       SELECT v.id, 'version', p.id, p.parent_id, p.display_name,
         CASE WHEN v.id = p.current_version_id THEN p.path ELSE 'Versions/v' || v.sequence || '/' || p.path END,
         p.trashed, v.id = p.current_version_id, c.byte_length, 'pending'
       FROM picked p JOIN file_version v ON v.scope_id = $1 AND v.file_id = p.id AND v.removed_at IS NULL
       JOIN content c ON c.scope_id = $1 AND c.id = v.content_id
       WHERE p.kind = 'file' AND ($5::boolean OR v.id = p.current_version_id)
         AND ($6::text[] IS NULL OR CASE split_part(c.media_type, '/', 1) WHEN 'image' THEN 'images' WHEN 'video' THEN 'video'
           WHEN 'audio' THEN 'audio' ELSE 'other' END = ANY($6::text[]))
     )
     INSERT INTO export_item (scope_id, job_id, ref, kind, entry_id, parent_id, name, path, trashed, is_current, bytes, state)
     SELECT $1, $2, ref, kind, entry_id, parent_id, display_name,
       -- Object names hold at most 1024 bytes. The full path stays in the manifests' folder tree.
       CASE WHEN octet_length(path) > 800 THEN 'Long paths/' || ref || '/' || right(display_name, 100) ELSE path END,
       trashed, is_current, bytes, state FROM rows`,
    [scopeId, jobId, s.folderIds, s.trash, s.versions === 'all', s.kinds],
  )
}

export async function countItems(q: Queryable, scopeId: string, jobId: string): Promise<Counts> {
  const r = await q.query<Counts>(
    `SELECT count(*) FILTER (WHERE kind = 'version')::int AS versions,
       count(DISTINCT entry_id) FILTER (WHERE kind = 'version')::int AS files,
       count(*) FILTER (WHERE kind = 'folder')::int AS folders, coalesce(sum(bytes), 0)::bigint AS bytes,
       count(*) FILTER (WHERE state = 'copied')::int AS copied,
       coalesce(sum(bytes) FILTER (WHERE state = 'copied'), 0)::bigint AS "copiedBytes",
       count(*) FILTER (WHERE state = 'failed')::int AS failed, count(*) FILTER (WHERE state = 'skipped')::int AS skipped
     FROM export_item WHERE scope_id = $1 AND job_id = $2`,
    [scopeId, jobId],
  )
  return r.rows[0]!
}

interface Deps {
  db: Db
  store: BlobStore
  sealer: Sealer
  meter: Meter
  allowLocal?: boolean
  onError?: (e: unknown) => void
  /** How long one job works before the next gets its turn. */
  sliceMs?: number
}

let running: Promise<number> | null = null
/** Work on whatever is due, one job at a time in this process. Safe on several copies at once. */
export function runExports(d: Deps): Promise<number> {
  running ??= (async () => {
    // Sealed by a start of the API that is gone, or for longer than promised: ask the owner again.
    await d.db.query(
      `UPDATE export_job SET state = 'paused', reason = 'keys_gone', keys = NULL, key_id = NULL, keys_at = NULL, lease_token = NULL, lease_until = NULL
       WHERE state = 'running' AND (lease_until IS NULL OR lease_until < now())
         AND ((key_id <> $1 AND next_attempt_at < now() - interval '5 minutes') OR keys_at < now() - make_interval(days => $2))`,
      [d.sealer.id, KEY_DAYS],
    )
    let n = 0
    for (; n < 20; n++) if (!(await workOnOne(d))) break
    return n
  })().finally(() => {
    running = null
  })
  return running
}

async function workOnOne(d: Deps): Promise<boolean> {
  const { db } = d
  const token = randomUUID()
  const claimed = await db.query<JobRow>(
    `UPDATE export_job SET lease_token = $1, lease_until = now() + make_interval(secs => $2)
     WHERE (scope_id, id) = (SELECT scope_id, id FROM export_job
       WHERE state = 'running' AND key_id = $3 AND next_attempt_at <= now() AND (lease_until IS NULL OR lease_until < now())
       ORDER BY next_attempt_at LIMIT 1 FOR UPDATE SKIP LOCKED)
     RETURNING *`,
    [token, LEASE_SECONDS, d.sealer.id],
  )
  const job = claimed.rows[0]
  if (!job) return false

  // Every few seconds: keep the job, and notice when its owner cancelled it.
  const stop = new AbortController()
  const renew = setInterval(() => {
    db.query(
      `UPDATE export_job SET lease_until = now() + make_interval(secs => $4) WHERE scope_id = $1 AND id = $2 AND lease_token = $3 AND state = 'running'`,
      [job.scope_id, job.id, token, LEASE_SECONDS],
    ).then(
      (r) => r.rowCount || stop.abort(),
      (e) => d.onError?.(e),
    )
  }, 5_000)
  renew.unref()

  const mine = [job.scope_id, job.id, token]
  const MINE = `scope_id = $1 AND id = $2 AND lease_token = $3 AND state = 'running'`
  const NO_KEYS = `keys = NULL, key_id = NULL, keys_at = NULL, lease_token = NULL, lease_until = NULL`
  const pause = (reason: JobReason) => db.query(`UPDATE export_job SET state = 'paused', reason = $4, ${NO_KEYS} WHERE ${MINE}`, [...mine, reason])
  let target: OpenTarget | undefined
  try {
    if (!(await stillOwner(db, job))) {
      await db.query(`UPDATE export_job SET state = 'cancelled', reason = 'no_access', finished_at = now(), ${NO_KEYS} WHERE ${MINE}`, mine)
      return true
    }
    let keys: TargetKeys
    try {
      keys = d.sealer.open(job.keys!, purpose(job.scope_id, job.id)) as TargetKeys
    } catch {
      await pause('keys_gone')
      return true
    }
    target = openTarget(job.target, keys, { allowLocal: d.allowLocal, signal: stop.signal })
    const finished = await copyFor(d, job, target, stop.signal, Date.now() + (d.sliceMs ?? 60_000))
    if (!finished) {
      await db.query(`UPDATE export_job SET attempts = 0, next_attempt_at = now(), lease_token = NULL, lease_until = NULL WHERE ${MINE}`, mine)
      return true
    }
    const report = await countItems(db, job.scope_id, job.id)
    await manifests(db, job, report, target)
    await db.tx(async (q) => {
      const r = await q.query(
        `UPDATE export_job SET state = 'done', reason = NULL, finished_at = now(), attempts = 0, report = $4, ${NO_KEYS} WHERE ${MINE}`,
        [...mine, JSON.stringify(report)],
      )
      if (r.rowCount) await noteActivity(q, job.scope_id, job.created_by, 'export.finished', null, { copied: report.copied, failed: report.failed })
    })
  } catch (e) {
    if (stop.signal.aborted) return true
    if (e instanceof TargetError && e.problem !== 'unreachable' && e.problem !== 'mismatch') {
      await pause(e.problem)
      return true
    }
    // A problem on our side never uses up the tries: it only waits.
    const ours = !(e instanceof TargetError)
    if (ours) d.onError?.(e)
    const wait = RETRY_MINUTES[ours ? Math.min(job.attempts, 4) : job.attempts]
    if (wait === undefined) await pause('unreachable')
    else
      await db.query(
        `UPDATE export_job SET attempts = attempts + 1, next_attempt_at = now() + make_interval(mins => $4), lease_token = NULL, lease_until = NULL WHERE ${MINE}`,
        [...mine, wait],
      )
  } finally {
    clearInterval(renew)
    target?.close()
  }
  return true
}

/** Whoever started it must still own the workspace, and the workspace must still be open. */
async function stillOwner(q: Queryable, job: JobRow) {
  const r = await q.query(
    `SELECT 1 FROM scope_binding b JOIN storage_scope s ON s.id = b.scope_id JOIN principal p ON p.id = b.principal_id
     WHERE b.scope_id = $1 AND b.principal_id = $2 AND b.role = 'owner' AND b.status = 'active' AND s.state IN ('active', 'suspended', 'closing') AND p.status = 'active'`,
    [job.scope_id, job.created_by],
  )
  return r.rowCount > 0
}

interface Item {
  ref: string
  path: string
}
/** Copy until everything is done (true) or the time is up (false). */
async function copyFor(d: Deps, job: JobRow, target: OpenTarget, signal: AbortSignal, until: number) {
  while (Date.now() < until) {
    signal.throwIfAborted()
    const { rows } = await d.db.query<Item>(
      `SELECT ref, path FROM export_item WHERE scope_id = $1 AND job_id = $2 AND state = 'pending' ORDER BY ref LIMIT 30`,
      [job.scope_id, job.id],
    )
    if (!rows.length) return true
    const queue = [...rows]
    let stopped = false
    const results = await Promise.allSettled(
      Array.from({ length: AT_ONCE }, async () => {
        for (let x = queue.shift(); x && !stopped; x = queue.shift()) {
          try {
            await copyOne(d, job, target, x)
          } catch (e) {
            stopped = true
            throw e
          }
        }
      }),
    )
    const bad = results.find((r) => r.status === 'rejected')
    if (bad) throw bad.reason
  }
  return false
}

async function copyOne(d: Deps, job: JobRow, target: OpenTarget, x: Item) {
  const settle = (state: 'copied' | 'failed' | 'skipped', reason: ItemReason | null = null) =>
    d.db.query(`UPDATE export_item SET state = $4, reason = $5 WHERE scope_id = $1 AND job_id = $2 AND ref = $3`, [
      job.scope_id,
      job.id,
      x.ref,
      state,
      reason,
    ])
  const r = await d.db.query<{ account_id: string; locator: string; byte_length: number; sha256: Uint8Array; safety: Safety }>(
    `SELECT p.account_id, p.locator, c.byte_length, c.sha256, c.safety FROM file_version v
     JOIN entry e ON e.scope_id = v.scope_id AND e.id = v.file_id AND e.state <> 'purged'
     JOIN content c ON c.scope_id = v.scope_id AND c.id = v.content_id
     JOIN placement p ON p.scope_id = c.scope_id AND p.content_id = c.id AND p.preferred AND p.status = 'verified'
     WHERE v.scope_id = $1 AND v.id = $2 AND v.removed_at IS NULL`,
    [job.scope_id, x.ref],
  )
  const v = r.rows[0]
  // Deleted for good since the job started.
  if (!v) return settle('skipped', 'deleted')
  // Not safe to hand out (src/safety.ts). One still being checked goes with "Try the failed files again".
  if (v.safety === 'blocked') return settle('skipped', 'file_blocked')
  if (!isSafe(v.safety)) return settle('failed', 'being_checked')
  // Any store with a whole copy will do; none has one only when the file is lost or cut short.
  const sizes = await Promise.allSettled(allStores(d.store).map((s) => s.size(v.locator)))
  if (!sizes.some((s) => s.status === 'fulfilled' && s.value === v.byte_length)) {
    const down = sizes.find((s) => s.status === 'rejected')
    if (down) throw down.reason
    return settle('failed', 'unreadable')
  }
  for (let tried = 1; ; tried++) {
    const sent = await target.put(x.path, await readObject(d.store, v).catch((e: unknown) => {
      throw new SourceError('our copy could not be read', { cause: e })
    }))
    d.meter.add({ scopeId: job.scope_id, kind: 'export', bytes: sent.bytes })
    if (sent.bytes !== v.byte_length || !sent.sha256.equals(v.sha256)) return settle('failed', 'damaged')
    try {
      await target.verify(x.path, sent)
      return settle('copied')
    } catch (e) {
      if (!(e instanceof TargetError) || e.problem !== 'mismatch') throw e
      if (tried === TRIES) return settle('failed', 'mismatch')
    }
  }
}

/** The list behind an old report goes after 30 days; its counts stay. */
export const pruneExports = (db: Db) =>
  db.query(
    `DELETE FROM export_item i USING export_job j
     WHERE j.scope_id = i.scope_id AND j.id = i.job_id AND j.state IN ('done', 'cancelled') AND j.finished_at < now() - interval '30 days'`,
  )
