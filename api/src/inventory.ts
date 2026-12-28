import type { Db } from './db.ts'
import { allStores, type BlobStore, type Listed } from './storage.ts'

/*
 * Compares what is stored with what DonLoft has a record of (docs/ops/storage.md). It reports and
 * never deletes: an object without a record costs space, but a wrong guess would cost a file.
 */

/**
 * An object younger than this may belong to work that has no record yet, or whose cleaning up is
 * still due. Uploads stay open for a day by default.
 */
export const SETTLED_MS = 48 * 3600_000
const BATCH = 1000
/** Missing objects named in one report. Past this the storage as a whole needs a look. */
const MAX_MISSING = 1000

export interface Inventory {
  account: string
  objects: number
  bytes: number
  /** Settled objects no record points to. */
  leftovers: number
  leftoverBytes: number
  /** Objects without a record that are too new to call leftovers. */
  recent: number
  /** Earlier copies of a key that the provider keeps. */
  hidden: number
  hiddenBytes: number
  /** Settled writes that never ended. */
  unfinished: number
  /** Records whose object is not there (counted up to 1000), or has another size. */
  missing: number
  wrongSize: number
}
/** Called for each finding with its storage key, which holds no names. */
export type Finding = (what: 'leftover' | 'hidden' | 'unfinished' | 'missing' | 'wrong-size', key: string) => void

export async function takeInventory(db: Db, store: BlobStore, found: Finding = () => {}, now = Date.now()): Promise<Inventory[]> {
  const out: Inventory[] = []
  for (const s of allStores(store)) out.push(await inventoryOf(db, s, found, now))
  return out
}

/** The records for some keys: the bytes recorded, or null where a record has no size to compare. */
async function recorded(db: Db, account: string, keys: string[]) {
  const known = new Map<string, number | null>()
  const add = async (sql: string, params: unknown[]) => {
    for (const r of (await db.query<{ key: string; bytes: number | null }>(sql, params)).rows) known.set(r.key, r.bytes)
  }
  // Retired placements are waiting for their bytes to be removed, which may already have happened.
  await add(
    `SELECT p.locator AS key, CASE WHEN p.status = 'verified' THEN c.byte_length END AS bytes
     FROM placement p JOIN content c ON c.scope_id = p.scope_id AND c.id = p.content_id
     WHERE p.account_id = $1 AND p.locator = ANY($2::text[])`,
    [account, keys],
  )
  // A size moved to another store keeps its name in the one it left, so any store may hold it.
  await add(
    `SELECT locator AS key, CASE WHEN account_id = $1 THEN byte_length END AS bytes FROM rendition WHERE locator = ANY($2::text[])`,
    [account, keys],
  )
  // Public copies of published sizes; a withdrawn one may still wait for the sweep.
  await add(
    `SELECT locator AS key, CASE WHEN withdrawn_at IS NULL THEN byte_length END AS bytes FROM media_public
     WHERE account_id = $1 AND locator = ANY($2::text[]) AND removed_at IS NULL`,
    [account, keys],
  )
  const rest = keys.filter((k) => !known.has(k))
  if (rest.length) {
    await add(
      `SELECT object_key AS key, NULL::bigint AS bytes FROM upload
       WHERE object_key = ANY($1::text[]) AND (sweep_after IS NOT NULL OR stage IN ('created', 'uploading', 'verifying', 'scanning'))`,
      [rest],
    )
    const staged = rest.map((k) => /^staging\/([0-9a-f-]{36})\/([0-9a-f-]{36})\//.exec(k)).filter((m) => m !== null)
    if (staged.length)
      await add(
        `SELECT k.key, NULL::bigint AS bytes FROM unnest($1::text[], $2::uuid[], $3::uuid[]) AS k (key, scope_id, id)
         JOIN upload u ON u.scope_id = k.scope_id AND u.id = k.id
         WHERE u.stage IN ('created', 'uploading', 'verifying', 'scanning')`,
        [staged.map((m) => m.input), staged.map((m) => m[1]), staged.map((m) => m[2])],
      )
  }
  return known
}

/** One store by itself, without the others beside it. */
export async function inventoryOf(db: Db, store: BlobStore, found: Finding, now = Date.now()): Promise<Inventory> {
  const r: Inventory = {
    account: store.account,
    objects: 0,
    bytes: 0,
    leftovers: 0,
    leftoverBytes: 0,
    recent: 0,
    hidden: 0,
    hiddenBytes: 0,
    unfinished: 0,
    missing: 0,
    wrongSize: 0,
  }
  const settled = (x: Listed) => now - x.modified.getTime() > SETTLED_MS
  let present = 0
  const compare = async (batch: Listed[]) => {
    const known = await recorded(db, store.account, batch.map((x) => x.key))
    for (const x of batch) {
      const bytes = known.get(x.key)
      if (bytes === undefined) {
        if (!settled(x)) r.recent++
        // Asked again: it may have been deleted since it was listed.
        else if ((await store.size(x.key)) !== null) {
          r.leftovers++
          r.leftoverBytes += x.bytes
          found('leftover', x.key)
        }
      } else if (bytes !== null) {
        present++
        if (bytes !== x.bytes) {
          r.wrongSize++
          found('wrong-size', x.key)
        }
      }
    }
  }
  let batch: Listed[] = []
  for await (const x of store.list()) {
    if (x.kind === 'hidden') {
      r.hidden++
      r.hiddenBytes += x.bytes
      found('hidden', x.key)
    } else if (x.kind === 'unfinished') {
      if (settled(x)) {
        r.unfinished++
        found('unfinished', x.key)
      }
    } else {
      r.objects++
      r.bytes += x.bytes
      if (batch.push(x) === BATCH) {
        await compare(batch)
        batch = []
      }
    }
  }
  if (batch.length) await compare(batch)
  await findMissing(db, store, r, found, present)
  return r
}

const EXPECTED = `(
  SELECT p.scope_id, p.id, p.locator FROM placement p WHERE p.account_id = $1 AND p.status = 'verified'
  UNION ALL
  SELECT s.scope_id, s.id, s.locator FROM rendition s WHERE s.account_id = $1
  UNION ALL
  SELECT m.scope_id, m.name, m.locator FROM media_public m WHERE m.account_id = $1 AND m.withdrawn_at IS NULL) x`

/** Asks the storage about single records only when the list held fewer of them than there are. */
async function findMissing(db: Db, store: BlobStore, r: Inventory, found: Finding, present: number) {
  const n = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${EXPECTED}`, [store.account])).rows[0]!.n
  if (n <= present) return
  const zero = '00000000-0000-0000-0000-000000000000'
  let after = [zero, zero]
  for (;;) {
    const { rows } = await db.query<{ scope_id: string; id: string; locator: string }>(
      `SELECT x.scope_id, x.id, x.locator FROM ${EXPECTED} WHERE (x.scope_id, x.id) > ($2::uuid, $3::uuid)
       ORDER BY x.scope_id, x.id LIMIT $4`,
      [store.account, ...after, BATCH],
    )
    for (const x of rows) {
      if ((await store.size(x.locator)) !== null) continue
      // Deleted while this ran: then the record is gone too.
      const still = await db.query(`SELECT 1 FROM ${EXPECTED} WHERE x.scope_id = $2 AND x.id = $3`, [store.account, x.scope_id, x.id])
      if (!still.rowCount) continue
      r.missing++
      found('missing', x.locator)
      if (r.missing === MAX_MISSING) return
    }
    if (rows.length < BATCH) return
    after = [rows.at(-1)!.scope_id, rows.at(-1)!.id]
  }
}

/** The daily run: keeps the counts for /metrics. */
export async function recordInventory(db: Db, store: BlobStore) {
  const all = await takeInventory(db, store)
  for (const { account, ...counts } of all)
    await db.query(
      `INSERT INTO storage_report (account_id, at, counts) VALUES ($1, now(), $2)
       ON CONFLICT (account_id) DO UPDATE SET at = now(), counts = $2`,
      [account, JSON.stringify(counts)],
    )
  return all
}
