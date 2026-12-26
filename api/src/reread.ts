import { digestOf } from './copy-storage.ts'
import type { Db } from './db.ts'
import { lockTree } from './entries.ts'
import { activeStores, allStores, type BlobStore } from './storage.ts'
import { tryStore } from './store-health.ts'

/*
 * Reads some of the stored files again every day and compares them with the SHA-256 recorded when
 * they were saved (docs/ops/storage.md). Second copies and copies a move left behind count too. It
 * never deletes or overwrites: a damaged copy may still be the best one there is. When it is the copy
 * people get and another one reads well, that one is served from then on, which is written down
 * (storage_repair). The damaged one stays until an operator asks for it to go (removeDamaged).
 *
 * Copies that are gone or have another size are counted by the daily report (src/inventory.ts), which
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

export type Found = 'contents' | 'unreadable' | 'unproven' | 'missing' | 'size'
/** Nothing was read. */
const absent = (found: Found | null) => found === 'missing' || found === 'size'
interface Copy {
  scope_id: string
  id: string
  account_id: string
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
  /** Files for which another copy took over in this run. */
  repaired: number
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

/** null: as it was saved. */
async function look(s: BlobStore, x: Copy, quietMs: number): Promise<Found | null> {
  const size = await s.size(x.locator)
  if (size !== x.byte_length) return size === null ? 'missing' : 'size'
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

/** Read again before saying anything: what went wrong on the way is not damage. down: it is the storage, not this copy. */
async function judge(s: BlobStore, x: Copy, writes: boolean, quietMs: number): Promise<Found | 'down' | null> {
  const once = () => look(s, x, quietMs).catch(() => 'failed' as const)
  const found = (await once()) && (await once())
  if (found !== 'failed') return found
  return tryStore(s, writes).then(() => 'unreadable' as const, () => 'down' as const)
}

async function record(db: Db, x: Copy, found: Found | null) {
  await db.tx(async (q) => {
    // Deleted meanwhile: then there is nothing to say about it.
    const r = await q.query(`UPDATE placement SET checked_at = now() WHERE scope_id = $1 AND id = $2 AND status = 'verified'`, [x.scope_id, x.id])
    if (!r.rowCount) return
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

const COPY = `SELECT p.scope_id, p.id, p.account_id, p.content_id, p.locator, c.byte_length, c.sha256, c.digest_basis, d.found
  FROM placement p JOIN content c ON c.scope_id = p.scope_id AND c.id = p.content_id
  LEFT JOIN storage_damage d ON d.scope_id = p.scope_id AND d.placement_id = p.id`

/**
 * If `bad` is the copy people get, serve another one that reads well, if there is one. Only the record
 * of which copy is read changes; no bytes do. Another copy that matches also proves a SHA-256 that only
 * the uploader had worked out, and with it the damage.
 */
async function serveGood(db: Db, store: BlobStore, bad: Copy, found: Found, quietMs: number): Promise<boolean> {
  const { rows } = await db.query<Copy>(
    `${COPY} WHERE p.scope_id = $1 AND p.content_id = $2 AND p.id <> $3 AND p.status = 'verified' AND d.found IS NULL
       AND EXISTS (SELECT 1 FROM placement b WHERE b.scope_id = p.scope_id AND b.id = $3 AND b.preferred AND b.status = 'verified')
     ORDER BY array_position($4::text[], p.account_id), p.id`,
    [bad.scope_id, bad.content_id, bad.id, allStores(store).map((s) => s.account)],
  )
  for (const good of rows) {
    const s = allStores(store).find((s) => s.account === good.account_id)
    if (!s) continue
    // Read now, whatever an earlier reading said.
    const state = await judge(s, good, activeStores(store).includes(s), quietMs)
    if (state) {
      if (state !== 'down') await record(db, good, state)
      continue
    }
    return db.tx(async (q) => {
      await lockTree(q, bad.scope_id)
      const off = await q.query(
        `UPDATE placement SET preferred = false, purpose = 'replica', retire_after = NULL WHERE scope_id = $1 AND id = $2 AND preferred AND status = 'verified'`,
        [bad.scope_id, bad.id],
      )
      if (!off.rowCount) return false
      const on = await q.query(
        `UPDATE placement SET preferred = true, purpose = 'primary', retire_after = NULL, checked_at = now() WHERE scope_id = $1 AND id = $2 AND status = 'verified'`,
        [good.scope_id, good.id],
      )
      if (!on.rowCount) throw new Error('the good copy went meanwhile')
      if (bad.digest_basis === 'parts') {
        await q.query(`UPDATE content SET digest_basis = 'whole' WHERE scope_id = $1 AND id = $2`, [bad.scope_id, bad.content_id])
        await q.query(`UPDATE storage_damage SET found = 'contents' WHERE scope_id = $1 AND placement_id = $2 AND found = 'unproven'`, [bad.scope_id, bad.id])
      }
      await q.query(
        `INSERT INTO storage_repair (scope_id, content_id, placement_id, found, from_account, to_account) VALUES ($1, $2, $3, $4, $5, $6)`,
        [bad.scope_id, bad.content_id, bad.id, found === 'unproven' ? 'contents' : found, bad.account_id, good.account_id],
      )
      return true
    })
  }
  return false
}

export async function rereadFiles(db: Db, store: BlobStore, opts: RereadOptions = {}): Promise<Reread[]> {
  const active = activeStores(store)
  // Side by side, so a slow storage does not use up the others' time.
  return Promise.all(allStores(store).map((s) => rereadStore(db, store, s, active.includes(s), opts)))
}

async function rereadStore(db: Db, store: BlobStore, s: BlobStore, writes: boolean, opts: RereadOptions): Promise<Reread> {
  const report: Reread = { account: s.account, copies: 0, bytes: 0, damaged: 0, unproven: 0, repaired: 0 }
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
        `${COPY} WHERE p.account_id = $1 AND p.status = 'verified' AND ${due}
         ORDER BY p.checked_at NULLS FIRST, p.verified_at LIMIT ${BATCH}`,
        [s.account],
      )
      for (const x of rows) {
        // Checked before each file, so one larger than the day's share is still read.
        if (files >= maxFiles || bytes >= maxBytes) break
        if (Date.now() >= until) return { ...report, stopped: 'time is up' }
        const found = await judge(s, x, writes, quietMs)
        if (found === 'down') return { ...report, stopped: 'the storage does not work' }
        failures = found === 'unreadable' ? failures + 1 : 0
        await record(db, x, found)
        if (found && (await serveGood(db, store, x, found, quietMs))) report.repaired++
        files++
        if (absent(found)) continue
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

/**
 * Each finding: whether it is the copy people get, and which other copies were not found damaged. Keys
 * hold no names.
 */
export async function damagedCopies(db: Db, limit = 1000) {
  return (
    await db.query<{
      scope_id: string
      id: string
      account_id: string
      locator: string
      byte_length: number
      found: Found
      first_found_at: Date
      remove_asked_at: Date | null
      preferred: boolean
      repaired_at: Date | null
      others: string[]
    }>(
      `SELECT p.scope_id, p.id, p.account_id, p.locator, c.byte_length, d.found, d.first_found_at, d.remove_asked_at, p.preferred,
         (SELECT max(r.repaired_at) FROM storage_repair r WHERE r.scope_id = p.scope_id AND r.placement_id = p.id) AS repaired_at,
         ARRAY(SELECT o.account_id FROM placement o
           WHERE o.scope_id = p.scope_id AND o.content_id = p.content_id AND o.id <> p.id AND o.status = 'verified'
             AND NOT EXISTS (SELECT 1 FROM storage_damage e WHERE e.scope_id = o.scope_id AND e.placement_id = o.id) ORDER BY o.preferred DESC, 1) AS others
       FROM storage_damage d JOIN placement p ON p.scope_id = d.scope_id AND p.id = d.placement_id
       JOIN content c ON c.scope_id = p.scope_id AND c.id = p.content_id
       WHERE p.status = 'verified' ORDER BY d.first_found_at, p.locator LIMIT $1`,
      [limit],
    )
  ).rows
}

/**
 * Deletes the damaged copies an operator asked to have deleted. The copy people get is read from
 * beginning to end first. If that one is no good either, nothing goes and the request ends.
 */
export async function removeDamaged(db: Db, store: BlobStore, opts: { quietMs?: number } = {}) {
  const report = { removed: 0, kept: 0 }
  const quietMs = opts.quietMs ?? QUIET_MS
  const { rows } = await db.query<Copy & { served: string }>(
    `SELECT x.*, s.id AS served FROM (${COPY} WHERE d.remove_asked_at IS NOT NULL AND p.status = 'verified' AND NOT p.preferred ORDER BY d.remove_asked_at LIMIT 20) x
     JOIN placement s ON s.scope_id = x.scope_id AND s.content_id = x.content_id AND s.preferred AND s.status = 'verified'`,
  )
  for (const x of rows) {
    const good = (await db.query<Copy>(`${COPY} WHERE p.scope_id = $1 AND p.id = $2`, [x.scope_id, x.served])).rows[0]
    const s = good && allStores(store).find((s) => s.account === good.account_id)
    if (!s) continue
    const found = await judge(s, good, activeStores(store).includes(s), quietMs)
    // Asked again in a minute.
    if (found === 'down') continue
    await record(db, good, found)
    if (found) {
      await db.query(`UPDATE storage_damage SET remove_asked_at = NULL WHERE scope_id = $1 AND placement_id = $2`, [x.scope_id, x.id])
      await serveGood(db, store, good, found, quietMs)
      report.kept++
      continue
    }
    const gone = await db.tx(async (q) => {
      await lockTree(q, x.scope_id)
      // The sweep that also removes deleted files takes the bytes.
      const r = await q.query(
        `UPDATE placement p SET status = 'retired' WHERE p.scope_id = $1 AND p.id = $2 AND p.status = 'verified' AND NOT p.preferred
           AND EXISTS (SELECT 1 FROM storage_damage d WHERE d.scope_id = p.scope_id AND d.placement_id = p.id AND d.remove_asked_at IS NOT NULL)
           AND EXISTS (SELECT 1 FROM placement s WHERE s.scope_id = p.scope_id AND s.id = $3 AND s.preferred AND s.status = 'verified'
             AND NOT EXISTS (SELECT 1 FROM storage_damage d WHERE d.scope_id = s.scope_id AND d.placement_id = s.id))`,
        [x.scope_id, x.id, x.served],
      )
      if (r.rowCount) await q.query(`UPDATE storage_repair SET removed_at = now() WHERE scope_id = $1 AND placement_id = $2 AND removed_at IS NULL`, [x.scope_id, x.id])
      return !!r.rowCount
    })
    if (gone) report.removed++
  }
  return report
}
