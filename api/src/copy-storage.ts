import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import type { Db, Queryable } from './db.ts'
import { lockTree } from './entries.ts'
import { activeStores, allStores, type BlobStore } from './storage.ts'

/*
 * Copies files kept in the stores used before (the server's disk) into the current one and moves
 * reads over, file by file, while the API keeps running (docs/ops/storage.md). Every copy is read
 * back from the new store and must match the size and SHA-256 DonLoft recorded when the file was
 * saved; until then reads stay on the old copy. Repeating it continues where it stopped, and two
 * runs at once only waste work.
 *
 * Old copies of files stay where they are, as a second placement, so deleting the file for good
 * still removes both. A photo size has one row and keeps its name in both stores;
 * removeOrphanRenditions clears that name from every store.
 */

export interface Copied {
  scope_id: string
  id: string
  account_id: string
  locator: string
  byte_length: number
  sha256: Uint8Array
}
export interface CopyReport {
  files: number
  sizes: number
  bytes: number
  /** One line for each object that could not be copied. */
  problems: string[]
  /** The storage kept failing, so the run ended early. */
  stopped: boolean
  /** What is still read from an older store after this run. */
  left: { files: number; sizes: number; openUploads: number }
}

/** A stored object is not what DonLoft recorded; trying again will not help. */
export class Mismatch extends Error {}
const KEPT = 'a damaged copy is there, which stays until an operator decides'

const STOP_AFTER = 3

export async function digestOf(source: AsyncIterable<unknown>) {
  const hash = createHash('sha256')
  let bytes = 0
  for await (const chunk of source) {
    hash.update(chunk as Buffer)
    bytes += (chunk as Buffer).length
  }
  return { bytes, sha256: hash.digest() }
}

/**
 * Put one object into another store under the same name, then read the copy back and compare it with
 * the record. Any store that has it whole can be the source, so a store that is gone can be left too.
 * `spoiled` is called instead of writing over other bytes that are there already.
 */
async function copyObject(store: BlobStore, to: BlobStore, x: Copied, spoiled?: (bytes: number) => Promise<never>) {
  const matches = async (s: BlobStore) => {
    const d = await digestOf(await s.read(x.locator))
    return d.bytes === x.byte_length && d.sha256.equals(x.sha256)
  }
  // It may be there already: a second copy, or what an earlier run left.
  const there = await to.size(x.locator)
  if (there === x.byte_length && (await matches(to))) return
  if (there !== null) await spoiled?.(there)
  const others = allStores(store).filter((s) => s !== to && s.account !== to.account)
  let problem: unknown
  for (const from of others.sort((a, b) => Number(b.account === x.account_id) - Number(a.account === x.account_id))) {
    const own = from.account === x.account_id
    try {
      const size = await from.size(x.locator)
      if (size !== x.byte_length) {
        if (own)
          problem = new Mismatch(
            size === null
              ? 'missing from the old storage'
              : `damaged in the old storage: ${size} bytes instead of ${x.byte_length}`,
          )
        continue
      }
      await to.put(x.locator, await from.read(x.locator))
      if (await matches(to)) return
      const whole = await matches(from)
      if (own || !problem)
        problem = new Mismatch(whole ? 'the copy does not match; run this again' : 'damaged in the old storage: its SHA-256 differs')
      if (whole) break
    } catch (e) {
      // Not answering may pass, so it outweighs a copy that is missing elsewhere.
      problem = e
    }
  }
  throw problem ?? new Mismatch('no storage that is set up has it')
}

const preferredAccount = async (q: Queryable, x: Copied) =>
  (
    await q.query<{ account_id: string }>(
      `SELECT account_id FROM placement WHERE scope_id = $1 AND content_id = $2 AND preferred AND status = 'verified'`,
      [x.scope_id, x.id],
    )
  ).rows[0]?.account_id

/**
 * How long the copy a file left behind stays. A database restored from a backup made before the move
 * looks for the file there, so this is longer than the oldest backup: 90 days in the copy away from
 * the server (docs/ops/production.md), and a week for its clearing up to run.
 */
export const KEEP_OLD_DAYS = 97

export interface CopyAs {
  /** main: read the file from there from now on. second: keep it there as well. */
  as: 'main' | 'second'
  /** With main, what becomes of the copy left behind. */
  left?: 'keep' | 'second' | 'retire'
}

/** True when this run placed the file; false when it was deleted, or moved by another run, meanwhile. */
export async function copyFile(db: Db, store: BlobStore, to: BlobStore, x: Copied, { as, left = 'keep' }: CopyAs = { as: 'main' }) {
  const copy = [x.scope_id, x.id, to.account, x.locator]
  const COPY = 'scope_id = $1 AND content_id = $2 AND account_id = $3 AND locator = $4'
  // Recorded before the bytes are sent, so whatever happens next, deleting the file finds them.
  const placed = await db.tx(async (q) => {
    await lockTree(q, x.scope_id)
    if ((await preferredAccount(q, x)) !== x.account_id) return null
    await q.query(
      `INSERT INTO placement (scope_id, content_id, account_id, locator, status) VALUES ($1, $2, $3, $4, 'pending')
       ON CONFLICT (account_id, locator, generation) DO NOTHING`,
      [x.scope_id, x.id, to.account, x.locator],
    )
    return (await q.query<{ id: string; status: string }>(`SELECT id, status FROM placement WHERE ${COPY}`, copy)).rows[0] ?? null
  })
  if (!placed) return false
  // A finished copy that is no longer what was saved is evidence, and perhaps the best one left.
  const spoiled = async (bytes: number): Promise<never> => {
    await db.query(
      `INSERT INTO storage_damage (scope_id, placement_id, found)
       SELECT $1, $2, CASE WHEN byte_length <> $4 THEN 'size' WHEN digest_basis = 'whole' THEN 'contents' ELSE 'unproven' END
       FROM content WHERE scope_id = $1 AND id = $3 ON CONFLICT DO NOTHING`,
      [x.scope_id, placed.id, x.id, bytes],
    )
    throw new Mismatch(KEPT)
  }
  try {
    await copyObject(store, to, x, placed.status === 'verified' ? spoiled : undefined)
  } catch (e) {
    if (e instanceof Mismatch) {
      // Retired first: if this stops here, the API's own sweep removes the bytes.
      const r = await db.query(`UPDATE placement SET status = 'retired' WHERE ${COPY} AND status = 'pending'`, copy)
      if (r.rowCount) {
        await to.remove(x.locator)
        await db.query(`DELETE FROM placement WHERE ${COPY} AND status = 'retired'`, copy)
      }
    }
    throw e
  }
  const now = await db.tx(async (q) => {
    await lockTree(q, x.scope_id)
    const account = await preferredAccount(q, x)
    if (account !== x.account_id) return account ? 'moved' : 'deleted'
    if (as === 'main')
      await q.query(
        `UPDATE placement SET preferred = false, purpose = CASE WHEN $3 = 'second' THEN 'replica' ELSE purpose END,
           retire_after = CASE WHEN $3 = 'retire' THEN now() + $4 * interval '1 day' END
         WHERE scope_id = $1 AND content_id = $2 AND preferred`,
        [x.scope_id, x.id, left, KEEP_OLD_DAYS],
      )
    const r = await q.query<{ id: string }>(
      `UPDATE placement SET status = 'verified', preferred = $5, purpose = $6, retire_after = NULL, verified_at = now(), checked_at = now()
       WHERE ${COPY} AND status <> 'retired' RETURNING id`,
      [...copy, as === 'main', as === 'main' ? 'primary' : 'replica'],
    )
    if (!r.rowCount) throw new Error('another run is copying this file; run this again')
    // It was read back just now, so an earlier finding about it no longer holds.
    await q.query(`DELETE FROM storage_damage WHERE scope_id = $1 AND placement_id = $2`, [x.scope_id, r.rows[0]!.id])
    return 'copied'
  })
  // The sweep may have run before these bytes arrived.
  if (now === 'deleted') await to.remove(x.locator)
  return now === 'copied'
}

export async function copySize(db: Db, store: BlobStore, to: BlobStore, x: Copied, { left = 'keep' }: Partial<CopyAs> = {}) {
  await copyObject(store, to, x)
  const moved = await db.tx(async (q) => {
    const r = await q.query(`UPDATE rendition SET account_id = $3 WHERE scope_id = $1 AND id = $2 AND account_id = $4`, [
      x.scope_id,
      x.id,
      to.account,
      x.account_id,
    ])
    if (!r.rowCount) return false
    await q.query(`DELETE FROM preview_old_copy WHERE account_id = $1 AND locator = $2`, [to.account, x.locator])
    if (left === 'retire')
      await q.query(
        `INSERT INTO preview_old_copy (account_id, locator, retire_after) VALUES ($1, $2, now() + $3 * interval '1 day')
         ON CONFLICT (account_id, locator) DO UPDATE SET retire_after = EXCLUDED.retire_after`,
        [x.account_id, x.locator, KEEP_OLD_DAYS],
      )
    return true
  })
  if (moved) return true
  const still = await db.query(`SELECT 1 FROM rendition WHERE scope_id = $1 AND id = $2`, [x.scope_id, x.id])
  if (!still.rowCount) await to.remove(x.locator)
  return false
}

const FILES = `SELECT p.scope_id, p.content_id AS id, p.account_id, p.locator, c.byte_length, c.sha256
  FROM placement p JOIN content c ON c.scope_id = p.scope_id AND c.id = p.content_id
  WHERE p.preferred AND p.status = 'verified'`
const SIZES = `SELECT p.scope_id, p.id, p.account_id, p.locator, p.byte_length, p.sha256 FROM rendition p WHERE true`

export async function copyToCurrent(
  db: Db,
  store: BlobStore,
  opts: { log?: (line: string) => void; page?: number } = {},
): Promise<CopyReport> {
  const log = opts.log ?? (() => {})
  const page = opts.page ?? 200
  const older = (store.older ?? []).map((s) => s.account)
  const report: CopyReport = {
    files: 0,
    sizes: 0,
    bytes: 0,
    problems: [],
    stopped: false,
    left: { files: 0, sizes: 0, openUploads: 0 },
  }
  await db.query(`INSERT INTO provider_account (id, adapter) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING`, [
    store.account,
    store.adapter,
  ])
  let failures = 0
  for (const [kind, select, id, copy] of [
    ['files', FILES, 'p.content_id', copyFile],
    ['sizes', SIZES, 'p.id', copySize],
  ] as const) {
    let after = ['00000000-0000-0000-0000-000000000000', '00000000-0000-0000-0000-000000000000']
    while (!report.stopped) {
      const { rows } = await db.query<Copied>(
        `${select} AND p.account_id = ANY($1::text[]) AND (p.scope_id, ${id}) > ($2::uuid, $3::uuid)
         ORDER BY p.scope_id, ${id} LIMIT $4`,
        [older, ...after, page],
      )
      for (const x of rows) {
        try {
          if (await copy(db, store, store, x)) {
            report[kind]++
            report.bytes += x.byte_length
          }
          failures = 0
        } catch (e) {
          const line = `${x.locator}: ${(e as Error).message}`
          report.problems.push(line)
          log(`FAIL ${line}`)
          failures = e instanceof Mismatch ? 0 : failures + 1
          report.stopped = failures >= STOP_AFTER
          if (report.stopped) break
        }
      }
      if (rows.length < page) break
      const last = rows.at(-1)!
      after = [last.scope_id, last.id]
      log(`     ${report.files} files and ${report.sizes} photo sizes copied so far`)
    }
  }
  const left = await db.query<{ files: number; sizes: number; uploads: number }>(
    `SELECT (SELECT count(*) FROM placement WHERE preferred AND status = 'verified' AND account_id <> ALL($1::text[]))::int AS files,
       (SELECT count(*) FROM rendition WHERE account_id <> ALL($1::text[]))::int AS sizes,
       (SELECT count(*) FROM upload WHERE account_id <> ALL($1::text[])
          AND stage IN ('created', 'uploading', 'verifying', 'scanning'))::int AS uploads`,
    [activeStores(store).map((s) => s.account)],
  )
  const l = left.rows[0]!
  report.left = { files: l.files, sizes: l.sizes, openUploads: l.uploads }
  return report
}
