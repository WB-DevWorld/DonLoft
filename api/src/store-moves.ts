import { copyFile, copySize, KEEP_OLD_DAYS, Mismatch, type Copied } from './copy-storage.ts'
import type { Db } from './db.ts'
import { scrub } from './observe.ts'
import { activeStores, allStores, type BlobStore } from './storage.ts'
import { WANTED } from './store-rules.ts'

/*
 * Brings stored files in line with the storage rules (src/store-rules.ts): moves them between
 * stores and keeps second copies, a slice at a time, while an operator has it switched on. IDs,
 * names in storage and links stay the same, because only the recorded store changes. Every copy is
 * read back and compared before anything is read from it (src/copy-storage.ts).
 *
 * Files in stores used before (`older`) are not moved here: `storage-cli.js copy` does that.
 */

/** Give way after this long; the job comes back within the minute. */
const SLICE_MS = 45_000
/** With nothing left to do, look again after this long. New files and Trash change what belongs where. */
const LOOK_AGAIN = '15 minutes'
const STOP_AFTER = 3
/** Finding these reads every record, so one search serves a whole slice. */
const BATCH = 500
/** Files copied at once. Each may hold 64 MiB in memory while it is sent. */
const AT_ONCE = 4

const lists = (store: BlobStore) => [activeStores(store).map((s) => s.account), (store.older ?? []).map((s) => s.account)]

// $2: stores used before.
// Nothing is written over a damaged copy, so its storage is out until an operator has decided.
const free = (account: string) => `NOT EXISTS (SELECT 1 FROM placement p JOIN storage_damage d ON d.scope_id = p.scope_id AND d.placement_id = p.id
  WHERE p.scope_id = x.scope_id AND p.content_id = x.id AND p.account_id = ${account} AND p.status = 'verified' AND d.found <> 'missing')`
const TO_MOVE = `x.account_id <> x.target AND x.account_id <> ALL($2::text[]) AND ${free('x.target')}`
const TO_COPY = `x.second IS NOT NULL AND x.second <> x.target AND NOT EXISTS (SELECT 1 FROM placement p
  WHERE p.scope_id = x.scope_id AND p.content_id = x.id AND p.account_id = x.second AND p.status = 'verified' AND p.retire_after IS NULL) AND ${free('x.second')}`

export interface MovePlan {
  move: { files: number; bytes: number }
  copy: { files: number; bytes: number }
  previews: { files: number; bytes: number }
}

/** What following the rules would still move and copy. */
export async function planMoves(db: Db, store: BlobStore): Promise<MovePlan> {
  const r = await db.query<Record<'m' | 'mb' | 'c' | 'cb' | 'p' | 'pb', number>>(
    `${WANTED}, n AS (SELECT (${TO_MOVE}) AS move, (${TO_COPY}) AS copy, x.byte_length FROM files x)
     SELECT count(*) FILTER (WHERE move)::int AS m, coalesce(sum(byte_length) FILTER (WHERE move), 0)::bigint AS mb,
       count(*) FILTER (WHERE copy)::int AS c, coalesce(sum(byte_length) FILTER (WHERE copy), 0)::bigint AS cb,
       (SELECT count(*)::int FROM previews x WHERE ${TO_MOVE}) AS p,
       (SELECT coalesce(sum(x.byte_length), 0)::bigint FROM previews x WHERE ${TO_MOVE}) AS pb
     FROM n`,
    lists(store),
  )
  const n = r.rows[0]!
  return { move: { files: n.m, bytes: n.mb }, copy: { files: n.c, bytes: n.cb }, previews: { files: n.p, bytes: n.pb } }
}

type Due = Copied & { target: string; second: string | null; move: boolean }

export interface MoveReport {
  moved: number
  copied: number
  previews: number
  problems: number
  /** Nothing was left to do, apart from what waits for another try. */
  finished: boolean
}

export async function followRules(db: Db, store: BlobStore, opts: { sliceMs?: number; atOnce?: number } = {}): Promise<MoveReport> {
  const report: MoveReport = { moved: 0, copied: 0, previews: 0, problems: 0, finished: false }
  await retireOldCopies(db, store)
  const until = Date.now() + (opts.sliceMs ?? SLICE_MS)
  const setting = async () =>
    (
      await db.query<{ moving: boolean; revision: number; due: boolean }>(
        `SELECT moving, revision, next_look_at <= now() AS due FROM storage_setting`,
      )
    ).rows[0]!
  const start = await setting()
  if (!start.moving || !start.due) return report
  const stores = activeStores(store)
  for (const s of stores)
    await db.query(`INSERT INTO provider_account (id, adapter) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING`, [s.account, s.adapter])
  await db.query(
    `DELETE FROM storage_problem p WHERE NOT EXISTS (SELECT 1 FROM placement x WHERE x.scope_id = p.scope_id AND x.content_id = p.id AND x.preferred)
       AND NOT EXISTS (SELECT 1 FROM rendition x WHERE x.scope_id = p.scope_id AND x.id = p.id)`,
  )
  const WAITS = `EXISTS (SELECT 1 FROM storage_problem w WHERE w.scope_id = x.scope_id AND w.id = x.id AND w.next_attempt_at > now())`
  let failures = 0
  const to = (account: string) => stores.find((s) => s.account === account)!
  const handle = async (x: Due, kind: 'files' | 'previews') => {
    try {
      if (kind === 'previews') {
        if (await copySize(db, store, to(x.target), x, { left: 'retire' })) report.previews++
      } else if (x.move) {
        const left = x.second === x.account_id ? 'second' : 'retire'
        if (await copyFile(db, store, to(x.target), x, { as: 'main', left })) report.moved++
      } else if (await copyFile(db, store, to(x.second!), x, { as: 'second' })) report.copied++
      await db.query(`DELETE FROM storage_problem WHERE scope_id = $1 AND id = $2`, [x.scope_id, x.id])
      failures = 0
    } catch (e) {
      report.problems++
      failures = e instanceof Mismatch ? 0 : failures + 1
      // Reading a damaged file again and again costs money: ten minutes, doubling up to a day.
      await db.query(
        `INSERT INTO storage_problem AS p (scope_id, id, reason, next_attempt_at) VALUES ($1, $2, $3, now() + interval '10 minutes')
         ON CONFLICT (scope_id, id) DO UPDATE SET reason = EXCLUDED.reason, attempts = p.attempts + 1,
           next_attempt_at = now() + least(interval '1 day', interval '10 minutes' * power(2, least(p.attempts, 10)))`,
        [x.scope_id, x.id, scrub(String((e as Error).message)).slice(0, 200)],
      )
    }
  }
  for (const kind of ['files', 'previews'] as const) {
    for (;;) {
      const { rows } = await db.query<Due>(
        kind === 'files'
          ? `${WANTED} SELECT x.scope_id, x.id, x.account_id, x.locator, x.byte_length, x.sha256, x.target, x.second, ${TO_MOVE} AS move
             FROM files x WHERE (${TO_MOVE} OR ${TO_COPY}) AND NOT ${WAITS} LIMIT ${BATCH}`
          : `${WANTED} SELECT x.scope_id, x.id, x.account_id, x.locator, x.byte_length, x.sha256, x.target, NULL AS second, true AS move
             FROM previews x WHERE ${TO_MOVE} AND NOT ${WAITS} LIMIT ${BATCH}`,
        lists(store),
      )
      if (!rows.length) break
      let stopped = false
      const work = async () => {
        while (rows.length && !stopped) {
          // Changed rules or a switch-off count from the next file on.
          const now = await setting()
          stopped ||= Date.now() >= until || !now.moving || now.revision !== start.revision || failures >= STOP_AFTER
          const x = stopped ? undefined : rows.shift()
          if (x) await handle(x, kind)
        }
      }
      await Promise.all(Array.from({ length: opts.atOnce ?? AT_ONCE }, work))
      if (stopped || failures >= STOP_AFTER) return report
    }
  }
  // Second copies no rule asks for any more. Asked for again before the time is up, they stay.
  await db.query(
    `${WANTED} UPDATE placement p SET retire_after = now() + interval '${KEEP_OLD_DAYS} days' FROM files x
     WHERE x.scope_id = p.scope_id AND x.id = p.content_id AND p.purpose = 'replica' AND p.status = 'verified' AND NOT p.preferred
       AND p.retire_after IS NULL AND p.account_id = ANY($1::text[]) AND p.account_id <> ALL($2::text[]) AND x.second IS DISTINCT FROM p.account_id`,
    lists(store),
  )
  report.finished = true
  await db.query(`UPDATE storage_setting SET next_look_at = now() + interval '${LOOK_AGAIN}' WHERE revision = $1`, [start.revision])
  return report
}

/**
 * Remove copies left behind by a move once their time is up, and only while the store a file is
 * read from now answers that it has it. Otherwise the old copy stays another day. When either copy did
 * not read back as what was saved (src/reread.ts), both stay until a person has looked.
 */
export async function retireOldCopies(db: Db, store: BlobStore) {
  const stores = allStores(store)
  const has = async (account: string, locator: string, bytes: number) => {
    const s = stores.find((x) => x.account === account)
    return !!s && (await s.size(locator).catch(() => null)) === bytes
  }
  const files = await db.query<{ scope_id: string; id: string; account_id: string; locator: string; byte_length: number }>(
    `SELECT o.scope_id, o.id, p.account_id, p.locator, c.byte_length FROM placement o
     JOIN placement p ON p.scope_id = o.scope_id AND p.content_id = o.content_id AND p.preferred AND p.status = 'verified'
     JOIN content c ON c.scope_id = o.scope_id AND c.id = o.content_id
     WHERE o.retire_after <= now() AND o.status = 'verified' AND NOT o.preferred
       AND NOT EXISTS (SELECT 1 FROM storage_damage d WHERE d.scope_id = o.scope_id AND d.placement_id IN (o.id, p.id)) ORDER BY o.retire_after LIMIT 200`,
  )
  for (const x of files.rows) {
    const ok = await has(x.account_id, x.locator, x.byte_length)
    // Retired copies are removed by the sweep that also removes deleted files.
    await db.query(
      ok
        ? `UPDATE placement SET status = 'retired' WHERE scope_id = $1 AND id = $2 AND NOT preferred AND retire_after <= now()`
        : `UPDATE placement SET retire_after = now() + interval '1 day' WHERE scope_id = $1 AND id = $2 AND NOT preferred AND retire_after <= now()`,
      [x.scope_id, x.id],
    )
  }
  const previews = await db.query<{ old: string; locator: string; account_id: string | null; byte_length: number }>(
    `SELECT o.account_id AS old, o.locator, r.account_id, r.byte_length FROM preview_old_copy o LEFT JOIN rendition r ON r.locator = o.locator
     WHERE o.retire_after <= now() ORDER BY o.retire_after LIMIT 200`,
  )
  for (const x of previews.rows) {
    const key = [x.old, x.locator]
    const from = stores.find((s) => s.account === x.old)
    if (x.account_id !== x.old && (!from || (x.account_id && !(await has(x.account_id, x.locator, x.byte_length))))) {
      await db.query(`UPDATE preview_old_copy SET retire_after = now() + interval '1 day' WHERE account_id = $1 AND locator = $2`, key)
      continue
    }
    if (x.account_id !== x.old) await from!.remove(x.locator)
    await db.query(`DELETE FROM preview_old_copy WHERE account_id = $1 AND locator = $2`, key)
  }
}
