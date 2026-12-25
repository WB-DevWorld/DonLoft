import { digestOf } from './copy-storage.ts'
import type { Db } from './db.ts'
import { activeStores, allStores, type BlobStore } from './storage.ts'
import { tryStore } from './store-health.ts'

/*
 * Reads some of the stored files again every day and compares them with the SHA-256 recorded when
 * they were saved (docs/ops/storage.md). Second copies and copies a move left behind count too. It
 * reports and never deletes or repairs: a damaged copy may still be the best one there is.
 *
 * Copies that are gone or have another size are left to the daily report (src/inventory.ts), which
 * looks at every object. Previews are not read: they can be made again.
 */

/** Each copy is read again within about this many days, however much is stored. */
const ROUND_DAYS = 90
/** Not more often than this, because providers may charge for downloads. */
const REST_DAYS = 30
/** At least this much a day, if that much is due. */
const MIN_BYTES = 2 * 1024 ** 3
const MIN_FILES = 500
const RUN_MS = 2 * 3600_000
const BATCH = 100
const STOP_AFTER = 3
/** A download that brings nothing for this long has failed. */
const QUIET_MS = 60_000

type Found = 'contents' | 'unreadable' | 'unproven'
interface Copy {
  scope_id: string
  id: string
  content_id: string
  locator: string
  byte_length: number
  sha256: Uint8Array
  digest_basis: 'whole' | 'parts'
  found: Found | null
}
export interface Reread {
  account: string
  copies: number
  bytes: number
  /** Found for the first time in this run. */
  damaged: number
  unproven: number
  /** Why the run ended early for this storage. */
  stopped?: string
}

/** Known findings are looked at weekly, so a repaired copy is noticed. New files have their own share, so a busy week does not keep older ones waiting. */
const PASSES = [
  `d.found IS NOT NULL AND p.checked_at < now() - interval '7 days'`,
  `d.found IS NULL AND p.checked_at IS NULL AND p.verified_at < now() - interval '1 day'`,
  `d.found IS NULL AND p.checked_at < now() - interval '${REST_DAYS} days'`,
]

export interface RereadOptions {
  minFiles?: number
  minBytes?: number
  runMs?: number
  quietMs?: number
}

/** null: as it was saved. absent: gone or of another size. */
async function look(s: BlobStore, x: Copy, quietMs: number): Promise<Found | 'absent' | null> {
  if ((await s.size(x.locator)) !== x.byte_length) return 'absent'
  const body = await s.read(x.locator)
  const quiet = setTimeout(() => body.destroy(new Error('The storage stopped sending')), quietMs)
  async function* arriving() {
    for await (const chunk of body) {
      quiet.refresh()
      yield chunk
    }
  }
  try {
    const d = await digestOf(arriving())
    if (d.bytes === x.byte_length && d.sha256.equals(x.sha256)) return null
    return x.digest_basis === 'whole' ? 'contents' : 'unproven'
  } finally {
    clearTimeout(quiet)
  }
}

/** Read again before saying anything: what went wrong on the way is not damage. */
async function lookTwice(s: BlobStore, x: Copy, quietMs: number) {
  const once = () => look(s, x, quietMs).catch(() => 'failed' as const)
  return (await once()) && once()
}

async function record(db: Db, x: Copy, found: Found | 'absent' | null) {
  await db.tx(async (q) => {
    // Deleted meanwhile: then there is nothing to say about it.
    const r = await q.query(`UPDATE placement SET checked_at = now() WHERE scope_id = $1 AND id = $2 AND status = 'verified'`, [x.scope_id, x.id])
    if (!r.rowCount || found === 'absent') return
    if (found) {
      await q.query(
        `INSERT INTO storage_damage (scope_id, placement_id, found) VALUES ($1, $2, $3)
         ON CONFLICT (scope_id, placement_id) DO UPDATE SET found = EXCLUDED.found`,
        [x.scope_id, x.id, found],
      )
      return
    }
    await q.query(`DELETE FROM storage_damage WHERE scope_id = $1 AND placement_id = $2`, [x.scope_id, x.id])
    // DonLoft has now worked out the SHA-256 of the whole file itself.
    if (x.digest_basis === 'parts')
      await q.query(`UPDATE content SET digest_basis = 'whole' WHERE scope_id = $1 AND id = $2`, [x.scope_id, x.content_id])
  })
}

export async function rereadFiles(db: Db, store: BlobStore, opts: RereadOptions = {}): Promise<Reread[]> {
  const active = activeStores(store)
  // Side by side, so a slow storage does not use up the others' time.
  return Promise.all(allStores(store).map((s) => rereadStore(db, s, active.includes(s), opts)))
}

async function rereadStore(db: Db, s: BlobStore, writes: boolean, opts: RereadOptions): Promise<Reread> {
  const report: Reread = { account: s.account, copies: 0, bytes: 0, damaged: 0, unproven: 0 }
  const until = Date.now() + (opts.runMs ?? RUN_MS)
  const quietMs = opts.quietMs ?? QUIET_MS
  const all = (
    await db.query<{ n: number; bytes: number }>(
      `SELECT count(*)::int AS n, coalesce(sum(c.byte_length), 0)::bigint AS bytes FROM placement p
       JOIN content c ON c.scope_id = p.scope_id AND c.id = p.content_id WHERE p.account_id = $1 AND p.status = 'verified'`,
      [s.account],
    )
  ).rows[0]!
  const maxFiles = Math.max(opts.minFiles ?? MIN_FILES, Math.ceil(all.n / ROUND_DAYS))
  const maxBytes = Math.max(opts.minBytes ?? MIN_BYTES, Math.ceil(all.bytes / ROUND_DAYS))
  let failures = 0
  for (const due of PASSES) {
    let files = 0
    let bytes = 0
    for (;;) {
      const { rows } = await db.query<Copy>(
        `SELECT p.scope_id, p.id, p.content_id, p.locator, c.byte_length, c.sha256, c.digest_basis, d.found
         FROM placement p JOIN content c ON c.scope_id = p.scope_id AND c.id = p.content_id
         LEFT JOIN storage_damage d ON d.scope_id = p.scope_id AND d.placement_id = p.id
         WHERE p.account_id = $1 AND p.status = 'verified' AND ${due}
         ORDER BY p.checked_at NULLS FIRST, p.verified_at LIMIT ${BATCH}`,
        [s.account],
      )
      for (const x of rows) {
        // Checked before each file, so one larger than the day's share is still read.
        if (files >= maxFiles || bytes >= maxBytes) break
        if (Date.now() >= until) return { ...report, stopped: 'time is up' }
        const read = await lookTwice(s, x, quietMs)
        // Is it this file, or the storage?
        if (read === 'failed' && !(await tryStore(s, writes).then(() => true, () => false)))
          return { ...report, stopped: 'the storage does not work' }
        const found = read === 'failed' ? 'unreadable' : read
        failures = read === 'failed' ? failures + 1 : 0
        await record(db, x, found)
        files++
        // Left to the daily report, and nothing was read.
        if (found === 'absent') continue
        bytes += x.byte_length
        report.copies++
        report.bytes += x.byte_length
        if (found && found !== x.found) report[found === 'unproven' ? 'unproven' : 'damaged']++
        if (failures >= STOP_AFTER) return { ...report, stopped: 'reading kept failing' }
      }
      if (rows.length < BATCH || files >= maxFiles || bytes >= maxBytes) break
    }
  }
  return report
}

/** For each storage: what the readings say now. */
export const READINGS = `SELECT p.account_id, max(p.checked_at) AS at,
    count(*) FILTER (WHERE p.checked_at > now() - interval '${ROUND_DAYS} days')::int AS copies,
    count(*) FILTER (WHERE d.found IN ('contents', 'unreadable'))::int AS damaged,
    count(*) FILTER (WHERE d.found = 'unproven')::int AS unproven
  FROM placement p LEFT JOIN storage_damage d ON d.scope_id = p.scope_id AND d.placement_id = p.id
  WHERE p.status = 'verified' GROUP BY p.account_id`
export interface Reading {
  account_id: string
  at: Date | null
  copies: number
  damaged: number
  unproven: number
}

/** Each finding, and whether another copy of the file was read well or not looked at yet. Keys hold no names. */
export async function damagedCopies(db: Db) {
  return (
    await db.query<{ account_id: string; locator: string; found: Found; others: string[] }>(
      `SELECT p.account_id, p.locator, d.found, ARRAY(SELECT o.account_id FROM placement o
           WHERE o.scope_id = p.scope_id AND o.content_id = p.content_id AND o.id <> p.id AND o.status = 'verified'
             AND NOT EXISTS (SELECT 1 FROM storage_damage e WHERE e.scope_id = o.scope_id AND e.placement_id = o.id) ORDER BY 1) AS others
       FROM storage_damage d JOIN placement p ON p.scope_id = d.scope_id AND p.id = d.placement_id
       WHERE p.status = 'verified' ORDER BY d.first_found_at, p.locator`,
    )
  ).rows
}
