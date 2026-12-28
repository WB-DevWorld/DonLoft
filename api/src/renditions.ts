import { createHash, randomUUID } from 'node:crypto'
import sharp, { type Metadata } from 'sharp'
import type { Db, Queryable } from './db.ts'
import { DocumentsAway, OFFICE_TYPES, PDF, type Documents } from './documents.ts'
import { withdraw, withdrawalKeysFor } from './media-addresses.ts'
import { makeAudio, makeClip, makePage, makerFor, MAX_AUDIO_BYTES, MAX_DOCUMENT_BYTES, MAX_VIDEO_BYTES, Unmakeable, withSource, type Made } from './makers.ts'
import { accountsOf, allStores, readObject, type BlobStore } from './storage.ts'
import { chooseStore } from './store-rules.ts'

/**
 * Served sizes ("renditions"), made once per content by the media worker (docs/29-media.md).
 * Photos become WebP at fixed widths with location and camera data removed. Other kinds are
 * skipped for now and keep their original as the only copy.
 */

/** Photo widths, smallest first. A phone list uses 360, a phone screen 720, a laptop 1080 or 1600. */
export const PHOTO_WIDTHS = [360, 720, 1080, 1600] as const

/** Types sharp's standard build decodes. HEIC (iPhone) and SVG are deliberately absent. */
export const PHOTO_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
  'image/tiff',
])

/** Largest original read into memory to make sizes; bigger photos keep only their original. */
export const MAX_SOURCE_BYTES = 64 * 1024 * 1024
/** Largest decoded image: 100 megapixels, well under sharp's 268-megapixel default. */
const MAX_PIXELS = 100_000_000
const MAX_ATTEMPTS = 3
/** Recorded with each size, so a change of tool or settings can be found and rebuilt. */
export const PHOTO_PROCESSOR = `sharp ${sharp.versions.sharp ?? 'unknown'}; webp q78 e4; source type kept; v2`
export const PHOTO_PROFILE = 'photo'
/**
 * What stands for a file in a list: a photo's own sizes, the first page of a document, one frame of
 * a video. A file has at most one of these.
 */
export const PICTURE_PROFILES = [PHOTO_PROFILE, 'page', 'poster']

// One image at a time: staging shares its server with other apps.
sharp.concurrency(1)
sharp.cache(false)

export interface MadeRendition {
  variant: string
  mediaType: string
  width: number
  height: number
  body: Buffer
}

/** Thrown for input that will never make sizes (too big, not decodable); the job is skipped. */
export class Unrenderable extends Error {}

/** Make the photo ladder. Never enlarges: a 500 px photo gets one 500 px size named w360. */
export async function makePhotoRenditions(input: Buffer): Promise<MadeRendition[]> {
  const open = () =>
    sharp(input, {
      limitInputPixels: MAX_PIXELS,
      failOn: 'error',
      autoOrient: true,
      animated: false,
    })
  let meta: Metadata
  try {
    meta = await sharp(input, { limitInputPixels: MAX_PIXELS, failOn: 'error' }).metadata()
  } catch (e) {
    throw new Unrenderable(`Not a readable image: ${(e as Error).message}`)
  }
  if (!meta.width || !meta.height) throw new Unrenderable('Image has no size')
  // Sizes carry no metadata of the original (place, camera, names), except whether a person or an
  // AI made the picture: search engines require that mark to stay (IPTC DigitalSourceType).
  const source = digitalSourceType(meta.xmp)
  // autoOrient swaps the axes of photos taken sideways.
  const turned = (meta.orientation ?? 1) >= 5
  const fullWidth = turned ? meta.height : meta.width
  const out: MadeRendition[] = []
  for (const w of PHOTO_WIDTHS) {
    const smaller = PHOTO_WIDTHS.filter((x) => x < w)
    // Skip a size when a smaller one already holds the whole photo.
    if (smaller.length && fullWidth <= smaller.at(-1)!) break
    const sized = open().resize({ width: w, withoutEnlargement: true })
    const { data, info } = await (source ? sized.withXmp(sourceXmp(source)) : sized)
      .webp({ quality: 78, effort: 4 })
      .timeout({ seconds: 30 })
      .toBuffer({ resolveWithObject: true })
    out.push({
      variant: `w${w}`,
      mediaType: 'image/webp',
      width: info.width,
      height: info.height,
      body: data,
    })
  }
  return out
}

// The attribute (either quote), the element, or the element with rdf:resource.
const SOURCE_TYPE =
  /DigitalSourceType(?:\s*=\s*["']|\s*>\s*|\s+rdf:resource\s*=\s*["'])(https?:\/\/cv\.iptc\.org\/newscodes\/digitalsourcetype\/[a-zA-Z]{1,60})\s*["'<]/

/** The IPTC digital source type in a picture's XMP, such as trainedAlgorithmicMedia, if any. */
export function digitalSourceType(xmp: Buffer | undefined): string | null {
  return xmp ? (SOURCE_TYPE.exec(xmp.toString('utf8'))?.[1] ?? null) : null
}

/** XMP that says only how the picture was made. */
export const sourceXmp = (type: string) =>
  `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">` +
  `<rdf:Description rdf:about="" xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/" Iptc4xmpExt:DigitalSourceType="${type}"/>` +
  `</rdf:RDF></x:xmpmeta>`

/** Queue sizes for new content, inside the commit's transaction. */
export async function queueMedia(q: Queryable, scopeId: string, contentId: string) {
  await q.query(
    `INSERT INTO processing_job (scope_id, content_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
    [scopeId, contentId],
  )
}

let running: Promise<number> | null = null

/**
 * Work through due media jobs, one at a time. Every copy of the API runs this and each job goes to
 * one of them; within one process calls share a single run.
 */
export function processMediaJobs(db: Db, store: BlobStore, limit = 100, documents: Documents | null = null): Promise<number> {
  running ??= runJobs(db, store, limit, documents).finally(() => {
    running = null
  })
  return running
}

interface ClaimedJob {
  scope_id: string
  content_id: string
  attempts: number
}

/**
 * Lease the oldest due job. Only one at a time: jobs waiting in a batch would use up their lease
 * before they start, and another copy would then make the same sizes.
 */
export async function claimMediaJob(db: Db): Promise<ClaimedJob | undefined> {
  // A photo that stopped the server on every try is given up, so it cannot do it for ever.
  await db.query(
    `UPDATE processing_job SET state = 'failed', reason = 'interrupted', lease_until = NULL, updated_at = now()
     WHERE state = 'running' AND lease_until < now() AND attempts >= $1`,
    [MAX_ATTEMPTS],
  )
  const r = await db.query<ClaimedJob>(
    `UPDATE processing_job j SET state = 'running', attempts = attempts + 1, lease_until = now() + interval '5 minutes', updated_at = now()
     FROM (SELECT scope_id, content_id FROM processing_job
           WHERE (state = 'pending' AND next_attempt_at <= now()) OR (state = 'running' AND lease_until < now())
           ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) due
     WHERE j.scope_id = due.scope_id AND j.content_id = due.content_id
     RETURNING j.scope_id, j.content_id, j.attempts`,
  )
  return r.rows[0]
}

/** Record how a try ended. False when its lease ran out and another copy took the job over. */
export async function finishMediaJob(db: Db, job: ClaimedJob, state: string, reason: string | null) {
  const r = await db.query(
    `UPDATE processing_job SET state = $4, reason = $5, lease_until = NULL, updated_at = now(),
       next_attempt_at = now() + attempts * interval '1 minute'
     WHERE scope_id = $1 AND content_id = $2 AND attempts = $3 AND state = 'running'`,
    [job.scope_id, job.content_id, job.attempts, state, reason],
  )
  return r.rowCount === 1
}

/** Why a document waits: nothing here opens it, or the service that does was away. */
const WAITS_FOR_SERVICE = ['unsupported', 'documents_away']

/**
 * Documents that came before the document service, or while it was away, get their picture now. A
 * few at a time, so a new file never waits behind a thousand old ones for long.
 */
export async function queueDocuments(db: Db, documents: Documents, limit = 50) {
  if (!(await documents.up())) return 0
  const r = await db.query(
    `UPDATE processing_job j SET state = 'pending', attempts = 0, reason = NULL, next_attempt_at = now(), updated_at = now()
     FROM (SELECT p.scope_id, p.content_id FROM processing_job p JOIN content c ON c.scope_id = p.scope_id AND c.id = p.content_id
           WHERE p.state = 'skipped' AND p.reason = ANY($1::text[]) AND c.media_type = ANY($2::text[])
           ORDER BY p.created_at DESC LIMIT $3 FOR UPDATE OF p SKIP LOCKED) old
     WHERE j.scope_id = old.scope_id AND j.content_id = old.content_id`,
    [WAITS_FOR_SERVICE, [...OFFICE_TYPES, PDF], limit],
  )
  return r.rowCount
}

async function runJobs(db: Db, store: BlobStore, limit: number, documents: Documents | null) {
  let n = 0
  for (; n < limit; n++) {
    const job = await claimMediaJob(db)
    if (!job) break
    // Clips can take minutes: keep the lease while the work goes on.
    const keep = setInterval(() => {
      void db
        .query(
          `UPDATE processing_job SET lease_until = now() + interval '5 minutes' WHERE scope_id = $1 AND content_id = $2 AND attempts = $3 AND state = 'running'`,
          [job.scope_id, job.content_id, job.attempts],
        )
        .catch(() => {})
    }, 60_000)
    try {
      const made = await renderOne(db, store, job.scope_id, job.content_id, documents)
      await finishMediaJob(db, job, made ? 'done' : 'skipped', made ? null : 'unsupported')
    } catch (e) {
      const state =
        e instanceof Unrenderable || e instanceof Unmakeable || e instanceof DocumentsAway ? 'skipped' : job.attempts >= MAX_ATTEMPTS ? 'failed' : 'pending'
      // queueDocuments() takes it up again once the service is back.
      await finishMediaJob(db, job, state, e instanceof DocumentsAway ? 'documents_away' : (e as Error).message.slice(0, 200))
    } finally {
      clearInterval(keep)
    }
  }
  return n
}

async function renderOne(
  db: Db,
  store: BlobStore,
  scopeId: string,
  contentId: string,
  documents: Documents | null,
): Promise<boolean> {
  const r = await db.query<{ media_type: string; byte_length: number; account_id: string; locator: string }>(
    `SELECT c.media_type, c.byte_length, p.account_id, p.locator FROM content c
     JOIN placement p ON p.scope_id = c.scope_id AND p.content_id = c.id AND p.preferred AND p.status = 'verified'
     WHERE c.scope_id = $1 AND c.id = $2`,
    [scopeId, contentId],
  )
  const c = r.rows[0]
  if (!c) return false
  if (!PHOTO_TYPES.has(c.media_type)) return renderOther(db, store, scopeId, contentId, c, documents)
  if (c.byte_length > MAX_SOURCE_BYTES)
    throw new Unrenderable('Original is too large to make sizes from')
  const chunks: Buffer[] = []
  for await (const part of await readObject(store, c)) chunks.push(Buffer.from(part as Uint8Array))
  const made = await makePhotoRenditions(Buffer.concat(chunks))
  const to = await chooseStore(db, store, { what: 'previews', scopeId })
  await db.query(
    `INSERT INTO provider_account (id, adapter) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING`,
    [to.account, to.adapter],
  )
  for (const m of made) {
    // A random name: a served name never reveals the content's fingerprint.
    const locator = `renditions/${scopeId}/${randomUUID()}.webp`
    await to.put(locator, m.body)
    const ins = await db.query(
      `INSERT INTO rendition (scope_id, content_id, profile, processor, variant, media_type, width, height, byte_length, sha256, account_id, locator)
       VALUES ($1, $2, '${PHOTO_PROFILE}', $3, $4, $5, $6, $7, $8, $9, $10, $11) ON CONFLICT (scope_id, content_id, profile, variant) DO NOTHING`,
      [
        scopeId,
        contentId,
        PHOTO_PROCESSOR,
        m.variant,
        m.mediaType,
        m.width,
        m.height,
        m.body.length,
        createHash('sha256').update(m.body).digest(),
        to.account,
        locator,
      ],
    )
    if (ins.rowCount === 0) await to.remove(locator)
  }
  await countMade(db, scopeId, made.map((m) => ({ profile: PHOTO_PROFILE, durationMs: null, bytes: m.body.length })))
  return true
}

/** Remove sizes whose content no longer has a live copy (purged files). Safe to repeat. */
export async function removeOrphanRenditions(db: Db, store: BlobStore) {
  const r = await db.query<{ scope_id: string; id: string; account_id: string; locator: string }>(
    `SELECT r.scope_id, r.id, r.account_id, r.locator FROM rendition r
     WHERE r.account_id = ANY($1::text[]) AND NOT EXISTS (
       SELECT 1 FROM placement p WHERE p.scope_id = r.scope_id AND p.content_id = r.content_id AND p.status <> 'retired')
     LIMIT 500`,
    [accountsOf(store)],
  )
  for (const x of r.rows) {
    // A size moved to another store keeps its name, and for a time its old copy, in the one it left.
    for (const s of allStores(store)) await s.remove(x.locator)
    // The edge may hold it in its cache: tell it to refuse the address from now on.
    await withdraw(db, withdrawalKeysFor([x.locator]))
    // Moved to another store since it was read: the next sweep removes it from there.
    await db.query(`DELETE FROM rendition WHERE scope_id = $1 AND id = $2 AND account_id = $3`, [x.scope_id, x.id, x.account_id])
  }
  return r.rows.length
}

export interface MediaVariant {
  name: string
  mediaType: string
  width: number
  height: number
  bytes: number
  url: string
}
export interface MediaBlock {
  /** ready: sizes exist; pending: being made; none: this kind has no sizes; failed: could not be made. */
  state: 'ready' | 'pending' | 'none' | 'failed'
  width?: number
  height?: number
  variants?: MediaVariant[]
  /** Ready for an img srcset attribute; URLs are relative to the API origin. */
  srcset?: string
  /** Sizes of other profiles: clips, audio, page previews, and sizes apps registered. */
  others?: (Omit<MediaVariant, 'width' | 'height'> & { profile: string; width?: number; height?: number; durationMs?: number })[]
}

/**
 * Load the media block for each file row with a current version, keyed by entry ID. One query
 * for the whole page, so a list answer never costs a request per photo.
 */
export async function mediaFor(
  q: Queryable,
  scopeId: string,
  rows: {
    id: string
    kind: string
    current_version_id: string | null
    content_id?: string | null
    media_type?: string | null
    safety?: string | null
  }[],
): Promise<Map<string, MediaBlock>> {
  const files = rows.filter((e) => e.kind === 'file' && e.current_version_id && e.content_id)
  const out = new Map<string, MediaBlock>()
  if (!files.length) return out
  const ids = files.map((f) => f.content_id!)
  const [rends, jobs] = await Promise.all([
    q.query<{
      content_id: string
      profile: string
      duration_ms: number | null
      variant: string
      media_type: string
      width: number | null
      height: number | null
      byte_length: number
    }>(
      `SELECT content_id, profile, duration_ms, variant, media_type, width, height, byte_length FROM rendition
       WHERE scope_id = $1 AND content_id = ANY($2::uuid[]) ORDER BY profile, width`,
      [scopeId, ids],
    ),
    q.query<{ content_id: string; state: string }>(
      `SELECT content_id, state FROM processing_job WHERE scope_id = $1 AND content_id = ANY($2::uuid[])`,
      [scopeId, ids],
    ),
  ])
  for (const f of files) {
    const base = `/v1/scopes/${scopeId}/items/${f.id}/versions/${f.current_version_id}/renditions`
    const mine = rends.rows.filter((r) => r.content_id === f.content_id)
    const others = mine
      .filter((r) => r.profile !== PHOTO_PROFILE)
      .map((r) => ({
        profile: r.profile,
        name: r.variant,
        mediaType: r.media_type,
        // Audio has no picture.
        ...(r.width != null ? { width: r.width, height: r.height! } : {}),
        bytes: Number(r.byte_length),
        ...(r.duration_ms != null ? { durationMs: r.duration_ms } : {}),
        url: `${base}/${r.profile}/${r.variant}`,
      }))
    const extra = others.length ? { others } : {}
    const variants = mine
      .filter((r) => r.profile === PHOTO_PROFILE)
      .map((r) => ({
        name: r.variant,
        mediaType: r.media_type,
        width: r.width!,
        height: r.height!,
        bytes: r.byte_length,
        url: `${base}/${r.variant}`,
      }))
    const job = jobs.rows.find((j) => j.content_id === f.content_id)?.state
    // Sizes are written one by one: while the job still runs, the set may be incomplete.
    const busy = job === 'pending' || job === 'running' || f.safety === 'pending'
    if (variants.length && !busy && f.safety !== 'blocked') {
      const largest = variants.at(-1)!
      out.set(f.id, {
        state: 'ready',
        width: largest.width,
        height: largest.height,
        variants,
        srcset: variants.map((v) => `${v.url} ${v.width}w`).join(', '),
        ...extra,
      })
      continue
    }
    const state = busy
      ? 'pending' : job === 'failed' ? 'failed' : 'none'
    out.set(f.id, { state, ...extra })
  }
  return out
}

/** Clips, audio and page previews, by DonLoft's own makers (src/makers.ts). */
/** Count what the makers made, for usage per workspace and app (migration 0046). */
async function countMade(db: Db, scopeId: string, made: { profile: string; durationMs: number | null; bytes: number }[]) {
  const by = new Map<string, { jobs: number; ms: number; bytes: number }>()
  for (const m of made) {
    const x = by.get(m.profile) ?? { jobs: 1, ms: 0, bytes: 0 }
    x.ms += m.durationMs ?? 0
    x.bytes += m.bytes
    by.set(m.profile, x)
  }
  for (const [profile, x] of by)
    await db.query(
      `INSERT INTO usage_processing (scope_id, day, profile, jobs, output_ms, bytes) VALUES ($1, current_date, $2, $3, $4, $5)
       ON CONFLICT (scope_id, day, profile) DO UPDATE SET jobs = usage_processing.jobs + EXCLUDED.jobs,
         output_ms = usage_processing.output_ms + EXCLUDED.output_ms, bytes = usage_processing.bytes + EXCLUDED.bytes`,
      [scopeId, profile, x.jobs, x.ms, x.bytes],
    )
}

async function renderOther(
  db: Db,
  store: BlobStore,
  scopeId: string,
  contentId: string,
  c: { media_type: string; byte_length: number; account_id: string; locator: string },
  documents: Documents | null,
): Promise<boolean> {
  const kind = makerFor(c.media_type, documents)
  if (!kind) return false
  const limit = kind === 'clip' ? MAX_VIDEO_BYTES : kind === 'audio' ? MAX_AUDIO_BYTES : MAX_DOCUMENT_BYTES
  if (c.byte_length > limit) throw new Unmakeable('Original is too large to make sizes from')
  const make: typeof makePage = kind === 'clip' ? makeClip : kind === 'audio' ? makeAudio : makePage
  const made: Made[] = await withSource(await readObject(store, c), (file, dir) => make(c.media_type, file, dir, documents))
  const to = await chooseStore(db, store, { what: 'previews', scopeId })
  await db.query(`INSERT INTO provider_account (id, adapter) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING`, [to.account, to.adapter])
  for (const m of made) {
    const locator = `renditions/${scopeId}/${randomUUID()}.${m.ext}`
    await to.put(locator, m.body)
    const ins = await db.query(
      `INSERT INTO rendition (scope_id, content_id, profile, processor, variant, media_type, width, height, byte_length, sha256, account_id, locator, duration_ms)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) ON CONFLICT (scope_id, content_id, profile, variant) DO NOTHING`,
      [scopeId, contentId, m.profile, m.processor, m.variant, m.mediaType, m.width, m.height, m.body.length, createHash('sha256').update(m.body).digest(), to.account, locator, m.durationMs],
    )
    if (ins.rowCount === 0) await to.remove(locator)
  }
  await countMade(db, scopeId, made.map((m) => ({ profile: m.profile, durationMs: m.durationMs, bytes: m.body.length })))
  return made.length > 0
}
