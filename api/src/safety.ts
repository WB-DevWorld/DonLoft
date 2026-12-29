import type { Config } from './config.ts'
import type { Db, Queryable } from './db.ts'
import { ApiError, conflict } from './errors.ts'
import { emit } from './events.ts'
import { mediaSafety } from './media-addresses.ts'
import { queueMedia } from './renditions.ts'
import { queueWords } from './text-index.ts'
import { listDate, ScannerDown, Unreadable, type Scanner, type Verdict } from './scanner.ts'
import { storeOf, type BlobStore } from './storage.ts'

/**
 * Whether stored bytes may be opened (migration 0034, docs/33-file-safety.md). With a virus scanner
 * set up, new content waits for it, and nothing can be opened, shared or published until it passes.
 * A scanner that is down keeps new files waiting; it never lets them through.
 */
export type Safety = 'unscanned' | 'pending' | 'clean' | 'skipped' | 'blocked'

/** SQL: whether the content under this alias may be opened. */
export const safeSql = (content: string) => `${content}.safety NOT IN ('pending', 'blocked')`
export const isSafe = (s: Safety) => s !== 'pending' && s !== 'blocked'

/** Refuse to open or share content that is waiting or blocked. */
export function assertSafe(s: Safety) {
  if (s === 'pending') throw new ApiError(409, 'being_checked', 'This file is being checked for viruses. Try again in a moment.', { 'Retry-After': '5' })
  if (s === 'blocked') throw conflict('file_blocked', 'This file did not pass the safety check, so it cannot be opened or shared.')
}

/** What an API answer says about it. */
export const withSafety = (c: { safety?: Safety | null; safety_reason?: string | null }) =>
  c.safety ? { safety: c.safety, ...(c.safety_reason && c.safety !== 'clean' ? { safetyReason: c.safety_reason } : {}) } : {}

export type ScanSettings = Pick<Config, 'scanner' | 'scanMaxBytes'>
const startsAs = (config: ScanSettings, bytes: number): { safety: Safety; reason?: string } =>
  !config.scanner
    ? { safety: 'unscanned' }
    : bytes === 0
      ? { safety: 'clean' }
      : bytes > config.scanMaxBytes
        ? { safety: 'skipped', reason: 'too_large' }
        : { safety: 'pending' }

/** Record new content, and queue what comes next: the scanner, or served sizes when there is nothing to wait for. */
export async function saveContent(
  q: Queryable,
  config: ScanSettings,
  c: { scopeId: string; id: string; bytes: number; sha256: Buffer; mediaType: string; basis?: 'whole' | 'parts' },
): Promise<Safety> {
  const { safety, reason } = startsAs(config, c.bytes)
  await q.query(
    `INSERT INTO content (scope_id, id, byte_length, sha256, media_type, verified_at, digest_basis, safety, safety_reason)
     VALUES ($1, $2, $3, $4, $5, now(), $6, $7, $8)`,
    [c.scopeId, c.id, c.bytes, c.sha256, c.mediaType, c.basis ?? 'whole', safety, reason ?? null],
  )
  if (safety === 'pending') await q.query(`INSERT INTO scan_job (scope_id, content_id) VALUES ($1, $2)`, [c.scopeId, c.id])
  else {
    await queueMedia(q, c.scopeId, c.id)
    await queueWords(q, c.scopeId, c.id)
  }
  return safety
}

/** Times a scan may break on one file before DonLoft stops trying. */
export const MAX_ATTEMPTS = 5
/** Files under clamd's scan limit by this factor that still reach it open into far too much (src/filetype.ts). */
const RATIO = 200

type Outcome = Verdict | { result: 'failed' }
interface Judged {
  safety: Safety
  reason?: string
  detail?: string
}

/** What a scan's outcome makes of content in this state. */
function judge(was: Safety, o: Outcome, bytes: number, scanMaxBytes: number): Judged | null {
  if (o.result === 'clean') return { safety: 'clean' }
  if (o.result === 'found') return { safety: 'blocked', reason: 'malware', detail: o.name }
  if (o.result === 'failed') {
    // Nobody could use a new file yet. One that was in use already stays usable.
    if (was === 'pending') return { safety: 'blocked', reason: 'check_failed' }
    return was === 'unscanned' ? { safety: 'skipped', reason: 'check_failed' } : null
  }
  const nested = /MaxRecursion/.test(o.name)
  if (nested || (/Max(ScanSize|FileSize)/.test(o.name) && bytes * RATIO < scanMaxBytes))
    return { safety: 'blocked', reason: 'archive_bomb', detail: o.name }
  return { safety: 'skipped', reason: 'too_complex', detail: o.name }
}

/** Set the state of content, and tell connected apps about every version it changes something for. */
export async function setSafety(
  q: Queryable,
  scopeId: string,
  contentId: string,
  /** The new state, or null to leave it as it is. */
  decide: (was: Safety, bytes: number) => Judged | null,
  checkedBy: string | null,
) {
  await q.query(`DELETE FROM scan_job WHERE scope_id = $1 AND content_id = $2`, [scopeId, contentId])
  const r = await q.query<{ safety: Safety; byte_length: number }>(
    `SELECT safety, byte_length FROM content WHERE scope_id = $1 AND id = $2 FOR NO KEY UPDATE`,
    [scopeId, contentId],
  )
  const was = r.rows[0]?.safety
  const now = was && decide(was, r.rows[0]!.byte_length)
  if (!was || !now) return null
  await q.query(
    `UPDATE content SET safety = $3, safety_reason = $4, safety_detail = $5, checked_by = $6, checked_at = now() WHERE scope_id = $1 AND id = $2`,
    [scopeId, contentId, now.safety, now.reason ?? null, now.detail?.slice(0, 300) ?? null, checkedBy?.slice(0, 200) ?? null],
  )
  const opened = !isSafe(was) && isSafe(now.safety)
  const closed = was !== 'blocked' && now.safety === 'blocked'
  if (opened) {
    await queueMedia(q, scopeId, contentId)
    await queueWords(q, scopeId, contentId)
  }
  if (closed) {
    await mediaSafety(q, scopeId, contentId, true)
    await q.query('DELETE FROM content_text WHERE scope_id = $1 AND content_id = $2', [scopeId, contentId])
  } else if (was === 'blocked' && now.safety !== 'blocked') await mediaSafety(q, scopeId, contentId, false)
  if (opened || closed) {
    const versions = await q.query<{ id: string; file_id: string }>(
      `SELECT v.id, v.file_id FROM file_version v JOIN entry e ON e.scope_id = v.scope_id AND e.id = v.file_id AND e.state <> 'purged'
       WHERE v.scope_id = $1 AND v.content_id = $2 AND v.removed_at IS NULL ORDER BY v.file_id, v.sequence`,
      [scopeId, contentId],
    )
    for (const v of versions.rows)
      await emit(q, scopeId, opened ? 'version.available' : 'version.blocked', v.file_id, {
        versionId: v.id,
        safety: now.safety,
        ...(now.reason ? { reason: now.reason } : {}),
      })
  }
  return now.safety
}

interface ScanJob {
  scope_id: string
  content_id: string
  attempts: number
  byte_length: number
  account_id: string | null
  locator: string | null
}
const LEASE_MS = 120_000

/** Lease the next file to scan: one somebody waits for before one that is only being caught up on. */
async function claimScan(db: Db): Promise<ScanJob | undefined> {
  const r = await db.query<ScanJob>(
    `UPDATE scan_job j SET attempts = attempts + 1, lease_until = now() + $1::float8 * interval '1 millisecond'
     FROM (SELECT scope_id, content_id FROM scan_job
           WHERE next_attempt_at <= now() AND (lease_until IS NULL OR lease_until < now())
           ORDER BY priority, created_at LIMIT 1 FOR UPDATE SKIP LOCKED) due
     JOIN content c ON c.scope_id = due.scope_id AND c.id = due.content_id
     LEFT JOIN placement p ON p.scope_id = c.scope_id AND p.content_id = c.id AND p.preferred AND p.status = 'verified'
     WHERE j.scope_id = due.scope_id AND j.content_id = due.content_id
     RETURNING j.scope_id, j.content_id, j.attempts, c.byte_length, p.account_id, p.locator`,
    [LEASE_MS],
  )
  return r.rows[0]
}

export interface ScanRun {
  checked: number
  blocked: number
  /** Why the round stopped early, when the scanner could not be reached. */
  down?: string
}

let running: Promise<ScanRun> | null = null
/** Scan what is due, one file at a time. Calls within one process share a single run. */
export function processScanJobs(db: Db, store: BlobStore, scanner: Scanner, config: ScanSettings, limit = 100): Promise<ScanRun> {
  running ??= runScans(db, store, scanner, config, limit).finally(() => {
    running = null
  })
  return running
}

async function runScans(db: Db, store: BlobStore, scanner: Scanner, config: ScanSettings, limit: number): Promise<ScanRun> {
  const run: ScanRun = { checked: 0, blocked: 0 }
  let version: string | undefined
  while (run.checked < limit) {
    const job = await claimScan(db)
    if (!job) break
    const mine = [job.scope_id, job.content_id, job.attempts]
    /** Try again later. `counts` is false when what went wrong says nothing about this file. */
    const later = (seconds: number, counts: boolean) =>
      db.query(
        `UPDATE scan_job SET lease_until = NULL, attempts = attempts - $5::int, next_attempt_at = now() + make_interval(secs => $4)
         WHERE scope_id = $1 AND content_id = $2 AND attempts = $3`,
        [...mine, seconds, counts ? 0 : 1],
      )
    if (!job.locator) {
      // Deleted for good meanwhile.
      await db.query(`DELETE FROM scan_job WHERE scope_id = $1 AND content_id = $2`, [job.scope_id, job.content_id])
      continue
    }
    // Large files take minutes: the lease follows, and another copy takes over if this one stops.
    const renew = setInterval(() => {
      db.query(
        `UPDATE scan_job SET lease_until = now() + $4::float8 * interval '1 millisecond' WHERE scope_id = $1 AND content_id = $2 AND attempts = $3`,
        [...mine, LEASE_MS],
      ).catch(() => {})
    }, LEASE_MS / 3)
    renew.unref()
    let outcome: Outcome
    try {
      // One that stopped the server on every earlier try is not tried again.
      if (job.attempts > MAX_ATTEMPTS) outcome = { result: 'failed' }
      else {
        version ??= await scanner.version()
        const body = await storeOf(store, job.account_id!)
          .read(job.locator)
          .catch((e) => {
            throw new Unreadable((e as Error).message)
          })
        outcome = await scanner.scan(body)
      }
    } catch (e) {
      if (e instanceof ScannerDown) {
        await later(15, false)
        run.down = e.message
        break
      }
      if (e instanceof Unreadable) {
        await later(300, false)
        continue
      }
      if (job.attempts < MAX_ATTEMPTS) {
        await later(job.attempts * 60, true)
        continue
      }
      outcome = { result: 'failed' }
    } finally {
      clearInterval(renew)
    }
    const now = await db.tx(async (q) => {
      // Another copy may have taken this file over and answered already.
      const held = await q.query(`SELECT 1 FROM scan_job WHERE scope_id = $1 AND content_id = $2 AND attempts = $3 FOR UPDATE`, mine)
      if (!held.rowCount) return null
      return setSafety(q, job.scope_id, job.content_id, (was, bytes) => judge(was, outcome, bytes, config.scanMaxBytes), version ?? null)
    })
    run.checked++
    if (now === 'blocked') run.blocked++
  }
  return run
}

/** Files that arrived before the scanner, a few at a time and after every new one. They stay usable meanwhile. */
export async function queueUnscanned(db: Db, config: ScanSettings, limit = 200) {
  await db.query(
    `UPDATE content SET safety = 'skipped', safety_reason = 'too_large' WHERE safety = 'unscanned' AND byte_length > $1`,
    [config.scanMaxBytes],
  )
  await db.query(`UPDATE content SET safety = 'clean' WHERE safety = 'unscanned' AND byte_length = 0`)
  const r = await db.query(
    `INSERT INTO scan_job (scope_id, content_id, priority)
     SELECT c.scope_id, c.id, 1 FROM content c
     WHERE c.safety = 'unscanned' AND (SELECT count(*) FROM scan_job WHERE priority = 1) < $1
       AND NOT EXISTS (SELECT 1 FROM scan_job j WHERE j.scope_id = c.scope_id AND j.content_id = c.id)
       AND EXISTS (SELECT 1 FROM placement p WHERE p.scope_id = c.scope_id AND p.content_id = c.id AND p.preferred AND p.status = 'verified')
     ORDER BY c.created_at LIMIT $1 ON CONFLICT DO NOTHING`,
    [limit],
  )
  return r.rowCount
}

/** The scanner was taken away: files still waiting for it become usable, as any other file is without one. */
export async function releaseWaiting(db: Db, limit = 200) {
  const r = await db.query<{ scope_id: string; id: string }>(`SELECT scope_id, content_id AS id FROM scan_job ORDER BY created_at LIMIT $1`, [limit])
  for (const c of r.rows)
    await db.tx((q) => setSafety(q, c.scope_id, c.id, (was) => (was === 'pending' ? { safety: 'unscanned' } : null), null))
  return r.rows.length
}

/** Fails when the scanner is away or works from an old virus list, so the Operations page shows it. */
export async function checkScanner(scanner: Scanner, now = new Date()) {
  const version = await scanner.version()
  const date = listDate(version)
  if (date && now.getTime() - date.getTime() > 7 * 86400_000)
    throw new Error(`The virus list is ${Math.floor((now.getTime() - date.getTime()) / 86400_000)} days old`)
  return version
}
