import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { ABOUT, AboutBody, saveAbout, withAbout, type About } from '../about.ts'
import { noteActivity } from '../activity.ts'
import { actorOf, parse, type Deps } from '../app.ts'
import { requireEditor, requireRole } from '../auth.ts'
import type { Queryable } from '../db.ts'
import { member, type Member } from '../departments.ts'
import { decodeCursor, encodeCursor, liveEntry, lockTree } from '../entries.ts'
import { ApiError, notFound } from '../errors.ts'
import type { TransferKind } from '../meter.ts'
import { attachment } from '../media.ts'
import { PHOTO_PROFILE, PICTURE_PROFILES } from '../renditions.ts'
import { assertSafe, withSafety, type Safety } from '../safety.ts'
import { noteOpened } from '../sensitive.ts'
import { allStores, readObject, type BlobStore, type ByteRange } from '../storage.ts'
import type { FastifyReply, FastifyRequest } from 'fastify'

export interface VersionRow {
  id: string
  file_id: string
  sequence: number
  created_at: Date | string
  restored_from: string | null
  added_by?: { id: string; name: string } | null
  byte_length: number
  sha256: Uint8Array
  media_type: string
  safety: Safety
  safety_reason: string | null
  about?: About | null
}
export const VERSION_SELECT = `SELECT v.id, v.file_id, v.sequence, v.created_at, v.restored_from, c.byte_length, c.sha256, c.media_type, c.safety, c.safety_reason,
  (SELECT json_build_object('id', a.id, 'name', coalesce(a.display_name, '')) FROM principal a WHERE a.id = v.created_by) AS added_by,
  ${ABOUT}
  FROM file_version v JOIN content c ON c.scope_id = v.scope_id AND c.id = v.content_id`

export const toRevision = (v: VersionRow) => ({
  id: v.id,
  fileId: v.file_id,
  number: v.sequence,
  bytes: v.byte_length,
  sha256: Buffer.from(v.sha256).toString('hex'),
  mediaType: v.media_type,
  createdAt: new Date(v.created_at).toISOString(),
  ...(v.added_by ? { addedBy: v.added_by } : {}),
  ...(v.restored_from ? { restoredFrom: v.restored_from } : {}),
  ...withSafety(v),
  ...withAbout(v.about),
})

const ListQuery = z.object({
  cursor: z.string().min(1).max(4096).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
})

/** Parse a single HTTP byte range. Multiple ranges are answered with the whole file. */
export function parseRange(
  header: string | undefined,
  size: number,
): ByteRange | 'unsatisfiable' | null {
  if (!header) return null
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!m || (m[1] === '' && m[2] === '')) return null
  if (m[1] === '') {
    const suffix = Number(m[2])
    if (suffix === 0 || size === 0) return 'unsatisfiable'
    return { start: Math.max(0, size - suffix), end: size - 1 }
  }
  const start = Number(m[1])
  const end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1)
  if (start >= size || end < start) return 'unsatisfiable'
  return { start, end }
}

/**
 * A version is readable only while its file and every folder above it are live, and once its bytes
 * passed the safety check. Pass `unchecked` only for what neither opens nor shares it.
 */
export async function liveVersion(
  q: Queryable,
  scopeId: string,
  itemId: string,
  versionId: string,
  /** As for liveEntry. */
  who: Member | null,
  unchecked = false,
) {
  const file = await liveEntry(q, scopeId, itemId, who)
  if (file.kind !== 'file' || !/^[0-9a-f-]{36}$/i.test(versionId)) throw notFound()
  const r = await q.query<VersionRow & { account_id: string; locator: string }>(
    `${VERSION_SELECT.replace('SELECT', 'SELECT p.account_id, p.locator,')}
     JOIN placement p ON p.scope_id = c.scope_id AND p.content_id = c.id AND p.preferred AND p.status = 'verified'
     WHERE v.scope_id = $1 AND v.file_id = $2 AND v.id = $3 AND v.removed_at IS NULL AND c.verified_at IS NOT NULL`,
    [scopeId, file.id, versionId],
  )
  if (!r.rows[0]) throw notFound()
  if (!unchecked) assertSafe(r.rows[0].safety)
  return { file, version: r.rows[0] }
}

export const versionRoutes =
  ({ db, store }: Deps): FastifyPluginAsync =>
  async (app) => {
    app.get<{ Params: { scopeId: string; itemId: string }; Querystring: Record<string, string> }>(
      '/scopes/:scopeId/items/:itemId/versions',
      async (req) => {
        const actor = actorOf(req)
        const p = parse(ListQuery, req.query)
        return db.tx(async (q) => {
          await requireRole(q, actor, req.params.scopeId, 'viewer')
          const file = await liveEntry(q, req.params.scopeId, req.params.itemId, member(actor, 'viewer'))
          if (file.kind !== 'file') throw notFound()
          const after = decodeCursor(p.cursor, z.tuple([z.number().int().min(0)]))
          const r = await q.query<VersionRow>(
            `${VERSION_SELECT} WHERE v.scope_id = $1 AND v.file_id = $2 AND v.removed_at IS NULL AND ($3::bigint IS NULL OR v.sequence < $3::bigint)
             ORDER BY v.sequence DESC LIMIT $4`,
            [file.scope_id, file.id, after?.[0] ?? null, p.limit + 1],
          )
          const rows = r.rows.slice(0, p.limit)
          const last = rows.at(-1)
          return {
            items: rows.map(toRevision),
            ...(r.rows.length > p.limit && last
              ? { nextCursor: encodeCursor([last.sequence]) }
              : {}),
          }
        })
      },
    )

    app.get<{ Params: { scopeId: string; itemId: string; versionId: string } }>(
      '/scopes/:scopeId/items/:itemId/versions/:versionId/content',
      async (req, reply) => {
        const actor = actorOf(req)
        const { file, version } = await db.tx(async (q) => {
          await requireRole(q, actor, req.params.scopeId, 'viewer')
          const found = await liveVersion(q, req.params.scopeId, req.params.itemId, req.params.versionId, member(actor, 'viewer'))
          await noteOpened(q, actor, found.file, found.version.id, 'download', req.id)
          return found
        })
        return sendVersion(req, reply, store, version, file.display_name, {
          scopeId: req.params.scopeId,
          kind: 'files',
          sensitive: !!file.sensitive,
        })
      },
    )

    // Where this version came from, whom to credit, what it shows and what is said in it. Like
    // marks, it leaves the contents alone, so the last save wins without a revision check.
    app.put<{ Params: { scopeId: string; itemId: string; versionId: string } }>(
      '/scopes/:scopeId/items/:itemId/versions/:versionId/about',
      async (req) => {
        const actor = actorOf(req)
        const body = parse(AboutBody, req.body)
        const { scopeId, itemId, versionId } = req.params
        return db.tx(async (q) => {
          await requireEditor(q, actor, scopeId)
          // The lock keeps the file from being purged in between.
          await lockTree(q, scopeId)
          const { file, version } = await liveVersion(q, scopeId, itemId, versionId, member(actor, 'editor'), true)
          await saveAbout(q, scopeId, version.id, actor.principalId, body)
          await noteActivity(q, scopeId, actor.principalId, 'version.described', file.id)
          return toRevision((await liveVersion(q, scopeId, itemId, versionId, member(actor, 'editor'), true)).version)
        })
      },
    )

    // A served size of one version. Private files never stay on the device and every read is
    // rechecked (docs/29: private, no-store). Public sizes have their own addresses (routes/media.ts).
    type SizeParams = { scopeId: string; itemId: string; versionId: string; variant: string; profile?: string }
    const readSize = async (req: FastifyRequest<{ Params: SizeParams }>, reply: FastifyReply) => {
      const actor = actorOf(req)
      const profile = req.params.profile ?? PHOTO_PROFILE
      const r = await db.tx(async (q) => {
        await requireRole(q, actor, req.params.scopeId, 'viewer')
        const { file, version } = await liveVersion(q, req.params.scopeId, req.params.itemId, req.params.versionId, member(actor, 'viewer'))
        await noteOpened(q, actor, file, version.id, 'look', req.id)
        if (!/^[a-z0-9]{1,16}$/.test(req.params.variant) || !/^[a-z0-9-]{1,32}$/.test(profile)) throw notFound()
        const found = await q.query<{
          media_type: string
          byte_length: number
          sha256: Uint8Array
          account_id: string
          locator: string
        }>(
          `SELECT r.media_type, r.byte_length, r.sha256, r.account_id, r.locator FROM rendition r
           JOIN file_version v ON v.scope_id = r.scope_id AND v.content_id = r.content_id
           WHERE v.scope_id = $1 AND v.id = $2 AND r.profile = $3 AND r.variant = $4`,
          [req.params.scopeId, version.id, profile, req.params.variant],
        )
        if (!found.rows[0]) throw notFound()
        return found.rows[0]
      })
      const size = Number(r.byte_length)
      const etag = `"${Buffer.from(r.sha256).toString('hex')}"`
      reply.header('Cache-Control', 'private, no-store')
      reply.header('ETag', etag)
      reply.header('Content-Type', r.media_type)
      reply.header('Accept-Ranges', 'bytes')
      reply.header('Content-Security-Policy', "default-src 'none'; sandbox")
      reply.header('Cross-Origin-Resource-Policy', 'same-site')
      if (req.headers['if-none-match'] === etag) return reply.code(304).send()
      // Clips and audio are played in parts.
      const range = parseRange(req.headers.range, size)
      if (range === 'unsatisfiable')
        throw new ApiError(416, 'range_not_satisfiable', 'That part of the file does not exist.', {
          'Content-Range': `bytes */${size}`,
        })
      if (range) {
        reply.code(206)
        reply.header('Content-Range', `bytes ${range.start}-${range.end}/${size}`)
      }
      const sent = range ? range.end - range.start + 1 : size
      reply.header('Content-Length', String(sent))
      req.transfer = { scopeId: req.params.scopeId, kind: 'previews', bytes: sent }
      return reply.send(await readObject(store, r, range ?? undefined))
    }
    app.get<{ Params: SizeParams }>('/scopes/:scopeId/items/:itemId/versions/:versionId/renditions/:variant', readSize)
    app.get<{ Params: SizeParams }>('/scopes/:scopeId/items/:itemId/versions/:versionId/renditions/:profile/:variant', readSize)
  }

/** `?width=` on a file's address: a ready-made picture of it about that wide, not the original. */
export const WIDTH = z.coerce.number().int().min(1).max(4096).optional()

/**
 * The smallest served size at least `width` pixels wide, else the largest. The caller has checked
 * that this person may see this version. Never falls back to the original, which can be very large.
 */
export async function smallPicture(q: Queryable, scopeId: string, versionId: string, width: number) {
  const r = await q.query<{ media_type: string; byte_length: number; account_id: string; locator: string | null; job: string | null }>(
    `SELECT r.media_type, r.byte_length, r.account_id, r.locator, j.state AS job
     FROM file_version v
     LEFT JOIN processing_job j ON j.scope_id = v.scope_id AND j.content_id = v.content_id
     LEFT JOIN rendition r ON r.scope_id = v.scope_id AND r.content_id = v.content_id AND r.profile = ANY($3::text[])
     WHERE v.scope_id = $1 AND v.id = $2
     ORDER BY (r.width >= $4) DESC NULLS LAST, CASE WHEN r.width >= $4 THEN r.width ELSE -r.width END LIMIT 1`,
    [scopeId, versionId, PICTURE_PROFILES, width],
  )
  const size = r.rows[0]
  if (size?.job === 'pending' || size?.job === 'running') throw previewPending()
  if (!size?.locator) throw noSize()
  return { ...size, locator: size.locator }
}
export const previewPending = () =>
  new ApiError(503, 'preview_pending', 'The preview is being made. Try again in a moment.', { 'Retry-After': '5' })
export const noSize = () => new ApiError(404, 'no_size', 'This file has no small picture.')

/** Send a served size to look at in a page. */
export async function sendPicture(
  req: FastifyRequest,
  reply: FastifyReply,
  store: BlobStore,
  size: { media_type: string; byte_length: number; account_id: string; locator: string },
  usage: { scopeId: string; kind: TransferKind },
) {
  reply.header('Content-Type', size.media_type)
  reply.header('Content-Disposition', 'inline')
  reply.header('Content-Security-Policy', "default-src 'none'; sandbox")
  reply.header('Cross-Origin-Resource-Policy', 'same-site')
  reply.header('Content-Length', String(size.byte_length))
  req.transfer = { ...usage, bytes: Number(size.byte_length) }
  return reply.send(await readObject(store, size))
}

/** How long a download address works: long enough to start, short enough for withdrawal. */
export const READ_ADDRESS_SECONDS = 120
export const ADDRESS_TYPE = 'application/vnd.donloft.address+json'

/**
 * Stream one verified version as a safe attachment, honouring a single byte range. With
 * ?address=1 the caller accepts a short-lived storage address instead: the answer is then
 * ADDRESS_TYPE when browsers can reach the storage, and the file itself when they cannot.
 */
export async function sendVersion(
  req: FastifyRequest,
  reply: FastifyReply,
  store: BlobStore,
  version: { byte_length: number; sha256: Uint8Array; media_type: string; account_id: string; locator: string },
  name: string,
  /**
   * Whose usage this is, and of which kind (src/meter.ts). A labelled file never gets a storage address,
   * which works for whoever holds it.
   */
  { sensitive, ...usage }: { scopeId: string; kind: TransferKind; sensitive?: boolean },
  /** To look at, for someone who may not download: never a storage address, and no name to save it under. */
  look = false,
) {
  const size = version.byte_length
  const sha = Buffer.from(version.sha256)
  const direct = allStores(store).find((s) => s.account === version.account_id)?.direct
  if (!look && !sensitive && (req.query as { address?: string }).address === '1' && direct && size > 0) {
    const a = await direct.signRead(version.locator, {
      disposition: attachment(name),
      mediaType: version.media_type,
      seconds: READ_ADDRESS_SECONDS,
    })
    // The storage does not say what was read, so an address counts as one whole download.
    req.transfer = { ...usage, bytes: size }
    return reply
      .header('Content-Type', ADDRESS_TYPE)
      .send(JSON.stringify({ url: a.url, expiresAt: a.expiresAt.toISOString(), mediaType: version.media_type }))
  }
  const range = parseRange(req.headers.range, size)
  reply.header('Accept-Ranges', 'bytes')
  reply.header('ETag', `"${sha.toString('hex')}"`)
  reply.header('Repr-Digest', `sha-256=:${sha.toString('base64')}:`)
  reply.header('Content-Type', version.media_type)
  reply.header('Content-Disposition', look ? 'inline' : attachment(name))
  if (look) reply.header('Content-Security-Policy', "default-src 'none'; sandbox").header('Cross-Origin-Resource-Policy', 'same-site')
  if (range === 'unsatisfiable')
    throw new ApiError(416, 'range_not_satisfiable', 'That part of the file does not exist.', {
      'Content-Range': `bytes */${size}`,
    })
  if (range) {
    reply.code(206)
    reply.header('Content-Range', `bytes ${range.start}-${range.end}/${size}`)
    reply.header('Content-Length', String(range.end - range.start + 1))
  } else reply.header('Content-Length', String(size))
  req.transfer = { ...usage, bytes: range ? range.end - range.start + 1 : size }
  if (size === 0) return reply.send(Buffer.alloc(0))
  return reply.send(await readObject(store, version, range ?? undefined))
}
