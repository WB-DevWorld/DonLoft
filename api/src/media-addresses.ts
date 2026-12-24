import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import type { Queryable } from './db.ts'
import { allStores, readObject, type BlobStore } from './storage.ts'

/**
 * Media addresses (docs/29-media.md). The same rules as the media edge (deploy/media-edge/sign.mjs):
 *
 *   signed  {base}/s/{scope}/{name}.{ext}?e={unix}&k={kid}&s={sig}   storage renditions/{scope}/{name}.{ext}
 *   public  {base}/p/{name}.{ext}                                     storage public/{name}.{ext}
 *
 * key(kid) = HMAC-SHA256(master, "donloft-media-key\n" + kid)
 * sig      = base64url(HMAC-SHA256(key(kid), path + "\n" + e))
 *
 * Until the edge is switched on, {base} is the API's own /v1/media, served by routes/media.ts.
 */

/** How long DonLoft's own signed addresses work: long enough to load a page, short for withdrawal. */
export const SIGNED_SECONDS = 300
/** The longest any signed address may work, including those an app makes with its own key. */
export const MAX_SIGNED_SECONDS = 3600
/** How long a device may keep a public size (Matlao M-059). Longer needs an owner decision. */
export const PUBLIC_DEVICE_SECONDS = 86400
/** Withdrawals older than this are covered by the edge cache and link limits, and are pruned. */
const WITHDRAWAL_KEEP = '2 days'

export const MEDIA_EXT: Record<string, string> = {
  webp: 'image/webp',
  jpg: 'image/jpeg',
  mp4: 'video/mp4',
  m4a: 'audio/mp4',
}
export const EXT_OF: Record<string, string> = Object.fromEntries(
  Object.entries(MEDIA_EXT).map(([e, t]) => [t, e]),
)

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
export const SIGNED_PATH = new RegExp(`^/s/(${UUID})/(${UUID})\\.(webp|jpg|mp4|m4a)$`)
export const PUBLIC_PATH = new RegExp(`^/p/(${UUID})\\.(webp|jpg|mp4|m4a)$`)
export const KID = /^[a-z0-9.-]{1,64}$/
const DONLOFT_KID = 'donloft.1'

export const keyFor = (master: Buffer, kid: string) =>
  createHmac('sha256', master).update(`donloft-media-key\n${kid}`).digest()

export const signPath = (master: Buffer, kid: string, path: string, e: number | string) =>
  createHmac('sha256', keyFor(master, kid)).update(`${path}\n${e}`).digest('base64url')

let cached: Buffer | null = null

/** The master secret: DONLOFT_MEDIA_SIGNING_SECRET, else one kept in the database. */
export async function mediaSecret(q: Queryable, env = process.env): Promise<Buffer> {
  const fromEnv = env.DONLOFT_MEDIA_SIGNING_SECRET
  if (fromEnv) {
    if (fromEnv.length < 32) throw new Error('DONLOFT_MEDIA_SIGNING_SECRET must be at least 32 characters')
    return Buffer.from(fromEnv, 'utf8')
  }
  if (cached) return cached
  await q.query(`INSERT INTO media_secret (id, secret) VALUES (1, $1) ON CONFLICT (id) DO NOTHING`, [
    // Text, so the edge can hold the same value as a Worker secret.
    Buffer.from(randomBytes(32).toString('base64url'), 'utf8'),
  ])
  const r = await q.query<{ secret: Buffer }>(`SELECT secret FROM media_secret WHERE id = 1`)
  cached = Buffer.from(r.rows[0]!.secret)
  return cached
}
/** For tests that reset the database. */
export const forgetMediaSecret = () => {
  cached = null
}

/** Where media addresses point: the edge when switched on, else the API's own media routes. */
export function mediaBase(env = process.env, apiOrigin = '') {
  return (env.DONLOFT_MEDIA_BASE || `${apiOrigin}/v1/media`).replace(/\/+$/, '')
}

/**
 * Whether a content may be given media addresses: not while the virus check is still running, and
 * never once it is blocked (docs/33-file-safety.md).
 */
export async function mediaAllowed(q: Queryable, scopeId: string, contentId: string): Promise<boolean> {
  const r = await q.query(`SELECT 1 FROM content c WHERE c.scope_id = $1 AND c.id = $2 AND c.safety NOT IN ('pending', 'blocked')`, [
    scopeId,
    contentId,
  ])
  return (r.rowCount ?? 0) > 0
}

/**
 * A content was blocked by the safety check: every address of its sizes stops, here and on the edge,
 * and public sizes of the files that hold it end. When it is let through again, signed addresses
 * work again; public sizes come back only when the owner publishes again.
 */
export async function mediaSafety(q: Queryable, scopeId: string, contentId: string, blocked: boolean) {
  const r = await q.query<{ locator: string }>(`SELECT locator FROM rendition WHERE scope_id = $1 AND content_id = $2`, [scopeId, contentId])
  const keys = withdrawalKeysFor(r.rows.map((x) => x.locator))
  if (!blocked) {
    await q.query(`DELETE FROM media_withdrawal WHERE key = ANY($1::text[])`, [keys])
    return
  }
  await withdraw(q, keys)
  const files = await q.query<{ file_id: string }>(`SELECT DISTINCT file_id FROM file_version WHERE scope_id = $1 AND content_id = $2`, [scopeId, contentId])
  await withdrawMedia(q, scopeId, files.rows.map((f) => f.file_id))
}

/** A signed address for one stored size. */
export async function signedAddress(
  q: Queryable,
  base: string,
  locator: string,
  seconds = SIGNED_SECONDS,
  now = Date.now(),
) {
  const m = /^renditions\/(.+)$/.exec(locator)
  if (!m) throw new Error(`Not a size: ${locator}`)
  const path = `/s/${m[1]}`
  const e = Math.floor(now / 1000) + seconds
  const master = await mediaSecret(q)
  await q.query(`INSERT INTO media_key (kid) VALUES ($1) ON CONFLICT DO NOTHING`, [DONLOFT_KID])
  const s = signPath(master, DONLOFT_KID, path, e)
  return { url: `${base}${path}?e=${e}&k=${DONLOFT_KID}&s=${s}`, expiresAt: new Date(e * 1000) }
}

export type CheckResult = { ok: true; scopeId: string; name: string; ext: string; kid: string } | { ok: false }

/** Check a signed address the way the edge does: signature, expiry, key, withdrawal. */
export async function checkSigned(
  q: Queryable,
  path: string,
  query: { e?: string; k?: string; s?: string },
  now = Date.now(),
): Promise<CheckResult> {
  const m = SIGNED_PATH.exec(path)
  const { e, k, s } = query
  if (!m || !e || !k || !s || !/^\d{1,12}$/.test(e) || !KID.test(k)) return { ok: false }
  const [, scopeId, name, ext] = m as unknown as [string, string, string, string]
  const left = Number(e) - Math.floor(now / 1000)
  if (left < 0 || left > MAX_SIGNED_SECONDS) return { ok: false }
  // An app's key signs only inside its own workspace.
  const app = /^app\.([0-9a-f-]{36})\.\d+$/.exec(k)
  if (k.startsWith('app.') && (!app || app[1] !== scopeId)) return { ok: false }
  const want = Buffer.from(signPath(await mediaSecret(q), k, path, e))
  const got = Buffer.from(s)
  if (want.length !== got.length || !timingSafeEqual(want, got)) return { ok: false }
  const known = await q.query(`SELECT 1 FROM media_key WHERE kid = $1 AND revoked_at IS NULL`, [k])
  if (!known.rowCount) return { ok: false }
  const gone = await q.query(`SELECT 1 FROM media_withdrawal WHERE key = ANY($1::text[])`, [
    [`w:${scopeId}/${name}`, `w:${scopeId}`, `kr:${k}`],
  ])
  if (gone.rowCount) return { ok: false }
  return { ok: true, scopeId, name, ext, kid: k }
}

/** Ask the edge to refuse these addresses from now on. */
export async function withdraw(q: Queryable, keys: string[]) {
  if (!keys.length) return
  await q.query(
    `INSERT INTO media_withdrawal (key) SELECT unnest($1::text[]) ON CONFLICT (key) DO NOTHING`,
    [keys],
  )
}

/** Signed-address withdrawal keys for stored sizes, from their locators. */
export const withdrawalKeysFor = (locators: string[]) =>
  locators.flatMap((l) => {
    const m = /^renditions\/([0-9a-f-]{36})\/([0-9a-f-]{36})\.[a-z0-9]+$/.exec(l)
    return m ? [`w:${m[1]}/${m[2]}`] : []
  })

/** Drop withdrawals that nothing can still use: links last an hour, the edge caches a day. */
export async function pruneWithdrawals(q: Queryable) {
  const r = await q.query(
    `DELETE FROM media_withdrawal WHERE key LIKE 'w:%' AND synced_at IS NOT NULL AND created_at < now() - interval '${WITHDRAWAL_KEEP}'`,
  )
  return r.rowCount ?? 0
}

/** Make or find the app's signing key. Only the app itself receives it. */
export async function appKey(q: Queryable, appScope: string) {
  const live = await q.query<{ kid: string }>(
    `SELECT kid FROM media_key WHERE app_scope = $1 AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1`,
    [appScope],
  )
  let kid = live.rows[0]?.kid
  if (!kid) {
    const n = await q.query<{ n: string }>(`SELECT count(*) AS n FROM media_key WHERE app_scope = $1`, [appScope])
    kid = `app.${appScope}.${Number(n.rows[0]!.n) + 1}`
    await q.query(`INSERT INTO media_key (kid, app_scope) VALUES ($1, $2)`, [kid, appScope])
  }
  return { kid, key: keyFor(await mediaSecret(q), kid).toString('base64url') }
}

/** End an app's key. Addresses it signed stop working at once, at the API and on the edge. */
export async function revokeAppKey(q: Queryable, appScope: string, kid: string) {
  const r = await q.query(
    `UPDATE media_key SET revoked_at = now() WHERE kid = $1 AND app_scope = $2 AND revoked_at IS NULL`,
    [kid, appScope],
  )
  if (r.rowCount) await withdraw(q, [`kr:${kid}`])
  return (r.rowCount ?? 0) > 0
}

/**
 * Give a published version's sizes public addresses: copies under public/, fresh names. Called in
 * the publishing transaction; replaces the file's earlier public sizes.
 */
export async function publishMedia(q: Queryable, store: BlobStore, scopeId: string, fileId: string, versionId: string) {
  await withdrawMedia(q, scopeId, [fileId])
  const r = await q.query<{
    id: string
    content_id: string
    variant: string
    media_type: string
    byte_length: number
    sha256: Buffer
    account_id: string
    locator: string
  }>(
    `SELECT r.id, r.content_id, r.variant, r.media_type, r.byte_length, r.sha256, r.account_id, r.locator FROM rendition r
     JOIN file_version v ON v.scope_id = r.scope_id AND v.content_id = r.content_id
     WHERE v.scope_id = $1 AND v.id = $2 AND r.profile = 'photo' ORDER BY r.width`,
    [scopeId, versionId],
  )
  if (!r.rows[0] || !(await mediaAllowed(q, scopeId, r.rows[0].content_id))) return 0
  for (const x of r.rows) {
    const ext = EXT_OF[x.media_type]
    if (!ext) continue
    const name = randomUUID()
    const locator = `public/${name}.${ext}`
    const chunks: Buffer[] = []
    for await (const part of await readObject(store, x)) chunks.push(Buffer.from(part as Uint8Array))
    await store.put(locator, Buffer.concat(chunks))
    await q.query(
      `INSERT INTO media_public (name, scope_id, file_id, rendition_id, variant, media_type, ext, byte_length, sha256, account_id, locator)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [name, scopeId, fileId, x.id, x.variant, x.media_type, ext, x.byte_length, x.sha256, store.account, locator],
    )
  }
  return r.rows.length
}

/**
 * End these files' public sizes, inside the caller's transaction. The edge is told to refuse them
 * at once; the sweep deletes the copies (removeWithdrawnPublic).
 */
export async function withdrawMedia(q: Queryable, scopeId: string, fileIds: string[]) {
  if (!fileIds.length) return 0
  const r = await q.query<{ name: string }>(
    `UPDATE media_public SET withdrawn_at = now() WHERE scope_id = $1 AND file_id = ANY($2::uuid[]) AND withdrawn_at IS NULL
     RETURNING name`,
    [scopeId, fileIds],
  )
  await withdraw(q, r.rows.map((x) => `w:p/${x.name}`))
  return r.rows.length
}

/** Delete the stored copies of withdrawn public sizes. Safe to repeat. */
export async function removeWithdrawnPublic(db: Queryable, store: BlobStore) {
  const r = await db.query<{ name: string; account_id: string; locator: string }>(
    `SELECT name, account_id, locator FROM media_public WHERE withdrawn_at IS NOT NULL AND removed_at IS NULL LIMIT 500`,
  )
  for (const x of r.rows) {
    // A copy moved to another store may still sit in the one it left.
    for (const s of allStores(store)) await s.remove(x.locator)
    await db.query(`UPDATE media_public SET removed_at = now() WHERE name = $1`, [x.name])
  }
  return r.rows.length
}

export interface PublicSize {
  /** The size's name, as in the media block's variants (w360...). */
  name: string
  mediaType: string
  url: string
}

/** The live public sizes of these files, for a publication's answer and public page. */
export async function publicSizes(q: Queryable, base: string, scopeId: string, fileIds: string[]) {
  const out = new Map<string, PublicSize[]>()
  if (!fileIds.length) return out
  const r = await q.query<{ file_id: string; name: string; variant: string; media_type: string; ext: string }>(
    `SELECT p.file_id, p.name, p.variant, p.media_type, p.ext FROM media_public p
     JOIN rendition r ON r.scope_id = p.scope_id AND r.id = p.rendition_id
     WHERE p.scope_id = $1 AND p.file_id = ANY($2::uuid[]) AND p.withdrawn_at IS NULL ORDER BY r.width`,
    [scopeId, fileIds],
  )
  for (const x of r.rows) {
    const list = out.get(x.file_id) ?? []
    list.push({ name: x.variant, mediaType: x.media_type, url: `${base}/p/${x.name}.${x.ext}` })
    out.set(x.file_id, list)
  }
  return out
}

/**
 * Staff blocked (or unblocked) a file or a whole workspace (docs/32-moderation.md). Blocking ends
 * the public sizes and puts every size of the file, or the whole workspace, on the withdrawal list,
 * so copies the edge holds stop at once. Lifting takes the size entries off again; public sizes
 * stay ended until the owner publishes again.
 */
export async function mediaTakedown(q: Queryable, scopeId: string, kind: string, targetId: string, lifted = false) {
  if (kind !== 'file' && kind !== 'workspace') return
  const keys =
    kind === 'workspace'
      ? [`w:${scopeId}`]
      : withdrawalKeysFor(
          (
            await q.query<{ locator: string }>(
              `SELECT r.locator FROM rendition r JOIN content c ON c.scope_id = r.scope_id AND c.id = r.content_id
               WHERE r.scope_id = $1 AND (r.content_id IN (SELECT content_id FROM file_version WHERE scope_id = $1 AND file_id = $2)
                 OR (c.byte_length > 0 AND c.sha256 IN (SELECT c2.sha256 FROM file_version v2 JOIN content c2 ON c2.scope_id = v2.scope_id AND c2.id = v2.content_id
                                                        WHERE v2.scope_id = $1 AND v2.file_id = $2)))`,
              [scopeId, targetId],
            )
          ).rows.map((r) => r.locator),
        )
  if (lifted) {
    await q.query(`DELETE FROM media_withdrawal WHERE key = ANY($1::text[])`, [keys])
    return
  }
  await withdraw(q, keys)
  const files =
    kind === 'workspace'
      ? (await q.query<{ file_id: string }>(`SELECT DISTINCT file_id FROM media_public WHERE scope_id = $1 AND withdrawn_at IS NULL`, [scopeId])).rows.map((r) => r.file_id)
      : [targetId]
  await withdrawMedia(q, scopeId, files)
}
