import { createHash, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { noteActivity } from '../activity.ts'
import { actorOf, parse, type Deps } from '../app.ts'
import { requireEditor, type Actor } from '../auth.ts'
import type { Db, Queryable } from '../db.ts'
import { member } from '../departments.ts'
import { liveEntry, lockTree, requireFolder, type EntryRow } from '../entries.ts'
import { ApiError, badRequest, conflict, notFound } from '../errors.ts'
import { emit, type EventType } from '../events.ts'
import { dropName, dropped, openDrop, requireAccepted, type Drop } from '../drops.ts'
import { inspect, inspectSent, REFUSED, type Looked } from '../filetype.ts'
import { mediaTypeFor } from '../media.ts'
import { once } from '../idempotency.ts'
import { clientIp, enforce, RateLimiter } from '../ratelimit.ts'
import type { Safety } from '../safety.ts'
import { cleanName } from '../names.ts'
import { commit, release, reserve } from '../quota.ts'
import { saveContent } from '../safety.ts'
import { SIGNED_WRITE_SECONDS } from '../s3.ts'
import { openGrant, reached, reachedFolder } from '../shares.ts'
import { storeOf, type BlobStore } from '../storage.ts'
import { chooseStore } from '../store-rules.ts'
import { checkUploadSize } from '../usage.ts'
import { assertNameFree } from './items.ts'

const SHA = z.string().regex(/^[a-f0-9]{64}$/)
const Intent = z.union([
  z
    .object({ name: z.string().min(1).max(255), parentId: z.uuid().nullable(), bytes: z.number().int().min(0), sha256: SHA.optional(), keepHours: z.number().int().min(1).max(8760).optional() })
    .strict(),
  z
    .object({ fileId: z.uuid(), expectedRevision: z.number().int().min(1), bytes: z.number().int().min(0), sha256: SHA.optional() })
    .strict(),
])
const PartRef = z.object({ index: z.number().int().min(1), bytes: z.number().int().min(0), sha256: SHA }).strict()
const PartClaim = z.object({ sha256: SHA }).strict()
const Seal = z.object({ parts: z.array(PartRef), sha256: SHA.optional() }).strict()

export interface UploadRow {
  scope_id: string
  id: string
  actor_id: string
  file_id: string
  is_new_file: boolean
  expected_revision: number | null
  display_name: string | null
  parent_id: string | null
  declared_bytes: number
  declared_sha256: Uint8Array | null
  part_size: number
  part_count: number
  reserved_bytes: number
  stage: string
  version_id: string | null
  reason_code: string | null
  expires_at: Date | string
  /** The store this upload writes to; null for uploads begun before migration 0012. */
  account_id: string | null
  /** The final object, when parts go straight into it. Null: staged parts, assembled by the API. */
  object_key: string | null
  provider_upload_id: string | null
  /** For a temporary file of an app: how long it stays once stored. */
  keep_hours: number | null
  /** The file request it was sent to. Its sender has no account, so actor_id is the request's owner. */
  request_id: string | null
}
interface PartRow {
  index: number
  byte_length: number
  sha256: Uint8Array
  receipt: string
  stored: boolean
}

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex')
const OPEN = ['created', 'uploading']
const UNRESOLVED = ['created', 'uploading', 'verifying', 'scanning']

/** Expected byte length of part n: every part is part_size except a short final one. */
export function partLength(u: Pick<UploadRow, 'declared_bytes' | 'part_size' | 'part_count'>, n: number) {
  if (n < 1 || n > u.part_count) return null
  return n < u.part_count ? u.part_size : u.declared_bytes - (u.part_count - 1) * u.part_size
}

const storeFor = (store: BlobStore, u: UploadRow) => (u.account_id ? storeOf(store, u.account_id) : store)

function toUpload(u: UploadRow, all: PartRow[], store: BlobStore) {
  const parts = all.filter((p) => p.stored)
  // Parts may go straight to storage; ask for an address per part (…/parts/{n}/address).
  const direct = OPEN.includes(u.stage) && u.object_key && storeFor(store, u).direct
  return {
    id: u.id,
    fileId: u.file_id,
    stage: u.stage,
    expiresAt: new Date(u.expires_at).toISOString(),
    partSize: u.part_size,
    partCount: u.part_count,
    parts: parts.map((p) => ({ index: p.index, bytes: p.byte_length, sha256: hex(p.sha256) })),
    ...(direct ? { direct: true } : {}),
    ...(u.version_id ? { versionId: u.version_id } : {}),
    ...(u.reason_code ? { reasonCode: u.reason_code } : {}),
  }
}

/**
 * Only the person who started an upload can see or continue it. What is sent to a file request is
 * reached through that request alone, by whoever was given the upload's ID, and never the other way.
 */
async function loadUpload(q: Queryable, { actor, scopeId, request }: Place, uploadId: string, lock = false) {
  if (!/^[0-9a-f-]{36}$/i.test(uploadId)) throw notFound()
  const r = await q.query<UploadRow>(
    `SELECT * FROM upload WHERE scope_id = $1 AND id = $2 AND actor_id = $3 AND request_id IS NOT DISTINCT FROM $4::uuid${lock ? ' FOR UPDATE' : ''}`,
    [scopeId, uploadId, actor.principalId, request?.id ?? null],
  )
  if (!r.rows[0]) throw notFound()
  return r.rows[0]
}
async function loadParts(q: Queryable, scopeId: string, uploadId: string) {
  return (
    await q.query<PartRow>(
      `SELECT index, byte_length, sha256, receipt, stored FROM upload_part WHERE scope_id = $1 AND upload_id = $2 ORDER BY index`,
      [scopeId, uploadId],
    )
  ).rows
}

/** Signed writes outlive an ended upload by this much, so its object is removed once more after. */
const SWEEP_SECONDS = SIGNED_WRITE_SECONDS + 5 * 60

/** Remove everything an ended upload left in storage. Safe to repeat. */
async function discard(store: BlobStore, u: UploadRow, parts: PartRow[]) {
  const s = storeFor(store, u)
  if (u.object_key) {
    if (u.provider_upload_id) await s.multipart?.abort(u.object_key, u.provider_upload_id)
    await s.remove(u.object_key)
  }
  await Promise.all(parts.filter((p) => p.receipt).map((p) => s.remove(p.receipt)))
}

/** End an unresolved upload: set its final stage, release the reservation, drop its bytes. */
async function finish(db: Db, store: BlobStore, u: UploadRow, stage: string, reason: string | null) {
  const ended = await db.tx(async (q) => {
    const r = await q.query<UploadRow>(
      `UPDATE upload SET stage = $3, reason_code = $4,
         sweep_after = CASE WHEN object_key IS NULL THEN NULL ELSE now() + make_interval(secs => $6) END
       WHERE scope_id = $1 AND id = $2 AND stage = ANY($5::text[]) RETURNING *`,
      [u.scope_id, u.id, stage, reason, UNRESOLVED, SWEEP_SECONDS],
    )
    if (!r.rows[0]) return null
    await release(q, u.scope_id, u.reserved_bytes, u.id)
    await emit(q, u.scope_id, `upload.${stage}` as EventType, u.id)
    return { row: r.rows[0], parts: await loadParts(q, u.scope_id, u.id) }
  })
  if (ended) await discard(store, ended.row, ended.parts).catch(() => {})
}

/** Clean ended uploads again once every address signed for them has expired. */
async function sweepEnded(db: Db, store: BlobStore, now: Date) {
  const due = await db.query<UploadRow>(
    `SELECT * FROM upload WHERE sweep_after <= $1 ORDER BY sweep_after LIMIT 100`,
    [now],
  )
  for (const u of due.rows) {
    const done = await discard(store, u, []).then(
      () => true,
      () => false,
    )
    // When the storage does not answer, try again in an hour.
    await db.query(
      `UPDATE upload SET sweep_after = CASE WHEN $3::boolean THEN NULL ELSE now() + interval '1 hour' END
       WHERE scope_id = $1 AND id = $2`,
      [u.scope_id, u.id, done],
    )
  }
}

/**
 * An upload still verifying this long after its deadline was cut off (the server stopped while
 * assembling it). Assembly of the largest file takes minutes, so an hour is safely past it.
 */
export const VERIFY_GRACE_MS = 60 * 60 * 1000

/**
 * Expire uploads past their deadline, and what was on its way to a file request that has closed, so
 * the owner gets the space back. Run on a timer; safe to run on several servers at once.
 */
export async function expireUploads(db: Db, store: BlobStore, now = new Date()) {
  const due = await db.query<UploadRow>(
    `SELECT * FROM upload
      WHERE (stage = ANY($1::text[]) AND expires_at <= $2) OR (stage = 'verifying' AND expires_at <= $3)
         OR (stage = ANY($1::text[]) AND request_id IS NOT NULL AND NOT EXISTS (
               SELECT 1 FROM file_request r WHERE r.scope_id = upload.scope_id AND r.id = upload.request_id
                 AND r.token IS NOT NULL AND r.expires_at > $2))
      ORDER BY expires_at LIMIT 100`,
    [['created', 'uploading'], now, new Date(now.getTime() - VERIFY_GRACE_MS)],
  )
  for (const u of due.rows) await finish(db, store, u, 'expired', 'expired')
  await sweepEnded(db, store, now)
  return due.rows.length
}

/**
 * Fix one part's SHA-256 before its bytes are sent. A part keeps the first digest it was claimed
 * with, so whatever arrives under its number can only be those bytes.
 */
async function claimPart(q: Queryable, to: Place, uploadId: string, index: number, digest: string) {
  const { scopeId } = to
  const u = await loadUpload(q, to, uploadId, true)
  if (!OPEN.includes(u.stage)) throw conflict('upload_closed', 'This upload no longer accepts parts.')
  if (new Date(u.expires_at) <= new Date()) throw new ApiError(410, 'upload_expired', 'This upload has expired. Start again.')
  const bytes = Number.isSafeInteger(index) ? partLength(u, index) : null
  if (bytes === null) throw badRequest('invalid_part', `Parts are numbered 1 to ${u.part_count}.`)
  await q.query(
    `INSERT INTO upload_part (scope_id, upload_id, index, byte_length, sha256, receipt, stored)
     VALUES ($1, $2, $3, $4, $5, '', false) ON CONFLICT DO NOTHING`,
    [scopeId, uploadId, index, bytes, Buffer.from(digest, 'hex')],
  )
  const p = await q.query<PartRow>(`SELECT sha256 FROM upload_part WHERE scope_id = $1 AND upload_id = $2 AND index = $3`, [
    scopeId,
    uploadId,
    index,
  ])
  if (hex(p.rows[0]!.sha256) !== digest) throw conflict('part_conflict', `Part ${index} was already sent with different bytes.`)
  await q.query(`UPDATE upload SET stage = 'uploading' WHERE scope_id = $1 AND id = $2 AND stage = 'created'`, [scopeId, uploadId])
  return { u, bytes }
}

/** The provider's multipart upload for this one, started with its first part. Null: one plain object. */
async function providerUpload(db: Db, store: BlobStore, u: UploadRow): Promise<string | null> {
  if (u.part_count === 1) return null
  if (u.provider_upload_id) return u.provider_upload_id
  const multipart = storeFor(store, u).multipart!
  const id = await multipart.begin(u.object_key!)
  const r = await db.query(
    `UPDATE upload SET provider_upload_id = $3 WHERE scope_id = $1 AND id = $2 AND provider_upload_id IS NULL AND stage = ANY($4::text[])`,
    [u.scope_id, u.id, id, OPEN],
  )
  if (r.rowCount === 1) return id
  // Another part started it first, or the upload just ended.
  await multipart.abort(u.object_key!, id).catch(() => {})
  const now = await db.query<UploadRow>(`SELECT * FROM upload WHERE scope_id = $1 AND id = $2`, [u.scope_id, u.id])
  if (!now.rows[0]?.provider_upload_id || !OPEN.includes(now.rows[0].stage))
    throw conflict('upload_closed', 'This upload no longer accepts parts.')
  return now.rows[0].provider_upload_id
}

/** Ask the storage which claimed parts have arrived; browsers do not report them. */
async function confirmParts(db: Db, store: BlobStore, u: UploadRow) {
  if (!u.object_key || !OPEN.includes(u.stage)) return
  const waiting = (await loadParts(db, u.scope_id, u.id)).filter((p) => !p.stored)
  if (!waiting.length) return
  const s = storeFor(store, u)
  const seen = new Map<number, number | null>()
  if (u.part_count === 1) seen.set(1, await s.size(u.object_key))
  else if (u.provider_upload_id)
    for (const p of await s.multipart!.parts(u.object_key, u.provider_upload_id)) seen.set(p.index, p.bytes)
  const arrived = waiting.filter((p) => seen.get(p.index) === p.byte_length).map((p) => p.index)
  if (arrived.length)
    await db.query(`UPDATE upload_part SET stored = true WHERE scope_id = $1 AND upload_id = $2 AND index = ANY($3::int[])`, [
      u.scope_id,
      u.id,
      arrived,
    ])
}
const unreachable = () => new ApiError(503, 'retry_later', 'Storage is not reachable right now. Try again in a moment.')

/**
 * Turn the parts into the final object inside the storage. Nothing is read back: every part was
 * checked against its SHA-256 on arrival. Safe to repeat after an answer was lost.
 */
async function assembleInPlace(store: BlobStore, u: UploadRow, parts: PartRow[]) {
  const s = storeFor(store, u)
  const key = u.object_key!
  if (u.part_count > 1) {
    try {
      const there = await s.multipart!.parts(key, u.provider_upload_id!)
      const wanted = parts.map((p) => there.find((t) => t.index === p.index && t.bytes === p.byte_length))
      if (wanted.some((t) => !t)) throw new Error('A stored part is missing')
      await s.multipart!.complete(key, u.provider_upload_id!, wanted as NonNullable<(typeof wanted)[number]>[])
    } catch (e) {
      if ((await s.size(key)) !== u.declared_bytes) throw e
    }
  }
  return (await s.size(key)) ?? 0
}

/** Where an upload goes: a workspace the person may change, something shared with them for editing, or a file request. */
interface Place {
  scopeId: string
  /** Whose upload it is. For a file request, the person who asked. */
  actor: Actor
  /** The checked folder to put a new file in. */
  folder(q: Queryable, parentId: string | null): Promise<string | null>
  /** The checked file to give a new version. */
  file(q: Queryable, fileId: string, lock?: boolean): Promise<EntryRow>
  /** Check again, holding the access, that it still allows this. Call with the tree locked. */
  still?(q: Queryable): Promise<unknown>
  /** Set when somebody without an account sends this to a file request. */
  request?: Drop
}
type OpenPlace = (q: Queryable, req: FastifyRequest) => Promise<Place>
const param = (req: FastifyRequest, name: string) => (req.params as Record<string, string>)[name]!

/** A workspace, for its editors. */
const inWorkspace: OpenPlace = async (q, req) => {
  const actor = actorOf(req)
  const scopeId = param(req, 'scopeId')
  await requireEditor(q, actor, scopeId)
  return {
    scopeId,
    actor,
    folder: (q, id) => requireFolder(q, scopeId, id, member(actor, 'editor')),
    file: (q, id, lock) => liveEntry(q, scopeId, id, member(actor, 'editor'), lock),
  }
}
/** What was shared with the person for editing. The files belong to the workspace that shared it. */
const inShare: OpenPlace = async (q, req) => {
  const actor = actorOf(req)
  const accessId = param(req, 'accessId')
  const g = await openGrant(q, actor, accessId, 'editor')
  return {
    scopeId: g.scope_id,
    actor,
    folder: (q, id) => reachedFolder(q, g, id),
    file: (q, id, lock) => reached(q, g, id, lock),
    still: (q) => openGrant(q, actor, accessId, 'editor', true),
  }
}
/** An open file request, for anyone with its link. New files only, and only into its folder. */
const inRequest: OpenPlace = async (q, req) => {
  const token = param(req, 'token')
  const request = await openDrop(q, token)
  return {
    scopeId: request.scope_id,
    actor: { principalId: request.created_by } as Actor,
    request,
    folder: async () => request.folder_id,
    file: async () => {
      throw notFound()
    },
    still: async (q) => {
      const now = await openDrop(q, token, true)
      // The owner may have pointed the request at another folder meanwhile.
      if (now.folder_id !== request.folder_id) throw notFound()
    },
  }
}

export const uploadRoutes =
  (deps: Deps): FastifyPluginAsync =>
  async (app) => {
    app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: deps.config.partSize }, (_req, body, done) =>
      done(null, body),
    )
    await app.register(uploadsTo(deps, inWorkspace), { prefix: '/scopes/:scopeId/uploads' })
    await app.register(uploadsTo(deps, inShare), { prefix: '/shared/:accessId/uploads' })
    await app.register(
      async (open) => {
        // Senders have no account, so each address gets few new files a minute.
        const starts = new RateLimiter(deps.db, 'drop-upload', 60, 60_000)
        open.addHook('onRequest', async (req) => {
          if (req.method === 'POST' && !param(req, 'uploadId')) await enforce(starts, clientIp(req, deps.config.clientIpHeader))
        })
        await open.register(uploadsTo(deps, inRequest))
      },
      { prefix: '/links/drop/:token/uploads' },
    )
  }

const uploadsTo =
  ({ db, config, store, onContentSaved }: Deps, place: OpenPlace): FastifyPluginAsync =>
  async (app) => {
    type Params = { scopeId?: string; accessId?: string; token?: string; uploadId: string; partNumber: string }
    type Req = FastifyRequest<{ Params: Params }>
    /** The caller's own upload, in a place they may still change. */
    const mine = async (q: Queryable, req: Req, lock = false) => {
      const to = await place(q, req)
      return { to, u: await loadUpload(q, to, req.params.uploadId, lock) }
    }
    app.post<{ Params: Params }>('/', async (req, reply) => {
      const intent = parse(Intent, req.body)
      if (intent.bytes > config.maxUploadBytes)
        throw new ApiError(413, 'too_large', `Files can be up to ${config.maxUploadBytes} bytes.`)
      const out = await db.tx(async (q) => {
        const to = await place(q, req)
        const { scopeId, actor } = to
        if (to.request) {
          if (!('name' in intent) || intent.parentId || intent.keepHours) throw badRequest('new_files_only', 'A file request takes new files only.')
          if (!intent.bytes) throw badRequest('empty', 'Choose a file that is not empty.')
          requireAccepted(cleanName(intent.name).display)
        }
        return once(q, actor, scopeId, to.request ? `drop:${to.request.id}` : 'startUpload', req.headers['idempotency-key'], intent, async () => {
          await checkUploadSize(q, config, scopeId, intent.bytes)
          let fileId: string
          let fields: { name: string | null; parent: string | null; expected: number | null }
          let name: string
          if ('name' in intent) {
            const n = cleanName(intent.name)
            if (intent.keepHours && !(await q.query(`SELECT 1 FROM storage_scope WHERE id = $1 AND kind = 'application'`, [scopeId])).rowCount)
              throw badRequest('temporary_apps_only', 'Only a connected app’s own storage can hold temporary files.')
            await lockTree(q, scopeId)
            const parent = await to.folder(q, intent.parentId)
            // Two senders may use one name; the file gets a number when it is saved.
            if (!to.request) await assertNameFree(q, scopeId, parent, n.normalized)
            fileId = randomUUID()
            name = n.display
            fields = { name, parent, expected: null }
          } else {
            const file = await to.file(q, intent.fileId)
            if (file.kind !== 'file') throw badRequest('not_a_file', 'Only files can get new versions.')
            if (file.revision !== intent.expectedRevision)
              throw new ApiError(412, 'stale_revision', 'This file changed since you opened it.')
            fileId = file.id
            name = file.display_name
            fields = { name: null, parent: null, expected: intent.expectedRevision }
          }
          const open = await q.query<{ n: number }>(
            // Counted apart, so senders cannot keep the owner from uploading.
            `SELECT count(*)::int AS n FROM upload WHERE scope_id = $1 AND request_id IS NOT DISTINCT FROM $2::uuid
               AND stage IN ('created', 'uploading', 'verifying', 'scanning')`,
            [scopeId, to.request?.id ?? null],
          )
          if (open.rows[0]!.n >= config.maxOpenUploads)
            throw new ApiError(429, 'too_many_uploads', 'Finish or cancel some uploads before starting more.', { 'Retry-After': '30' })
          const id = randomUUID()
          const partCount = Math.ceil(intent.bytes / config.partSize)
          const kept = await chooseStore(q, store, { what: 'files', scopeId, mediaType: mediaTypeFor(name), bytes: intent.bytes })
          // Parts go straight into the final object when the provider can assemble them.
          const inPlace = kept.multipart && partCount > 0 && (partCount === 1 || config.partSize >= kept.multipart.minPartBytes)
          await reserve(q, scopeId, intent.bytes, id)
          const r = await q.query<UploadRow>(
            `INSERT INTO upload (scope_id, id, actor_id, file_id, is_new_file, expected_revision, display_name, parent_id,
               declared_bytes, declared_sha256, part_size, part_count, reserved_bytes, stage, expires_at,
               account_id, object_key, keep_hours, request_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $9, 'created', now() + make_interval(secs => $13), $14, $15, $16, $17)
             RETURNING *`,
            [
              scopeId,
              id,
              actor.principalId,
              fileId,
              'name' in intent,
              fields.expected,
              fields.name,
              fields.parent,
              intent.bytes,
              intent.sha256 ? Buffer.from(intent.sha256, 'hex') : null,
              config.partSize,
              partCount,
              config.uploadTtlSeconds,
              kept.account,
              inPlace ? `content/${scopeId}/${randomUUID()}` : null,
              'name' in intent ? (intent.keepHours ?? null) : null,
              to.request?.id ?? null,
            ],
          )
          return { status: 201, body: toUpload(r.rows[0]!, [], store) }
        })
      })
      return reply.code(out.status).send(out.body)
    })

    app.get<{ Params: Params }>('/:uploadId', async (req) => {
      const { u } = await db.tx((q) => mine(q, req))
      await confirmParts(db, store, u).catch((e) => {
        req.log.error(e)
        throw unreachable()
      })
      return toUpload(u, await loadParts(db, u.scope_id, u.id), store)
    })

    app.delete<{ Params: Params }>('/:uploadId', async (req, reply) => {
      const { u } = await db.tx((q) => mine(q, req))
      if (u.stage === 'ready') throw conflict('upload_finished', 'This upload has already finished.')
      await finish(db, store, u, 'aborted', 'aborted')
      return reply.code(204).send()
    })

    // An address the browser sends one part to, skipping this server. The storage accepts only
    // the exact bytes named here, and the address lapses after SIGNED_WRITE_SECONDS.
    app.post<{ Params: Params }>(
      '/:uploadId/parts/:partNumber/address',
      async (req) => {
          const { uploadId } = req.params
        const index = Number(req.params.partNumber)
        const { sha256 } = parse(PartClaim, req.body)
        const { u, bytes } = await db.tx(async (q) => {
          const { u, to } = await mine(q, req)
          if (!u.object_key || !storeFor(store, u).direct)
            throw conflict('direct_unavailable', 'Send this part to the server instead.')
          return claimPart(q, to, uploadId, index, sha256)
        })
        const providerId = await providerUpload(db, store, u).catch((e) => {
          if (e instanceof ApiError) throw e
          req.log.error(e)
          throw unreachable()
        })
        const a = await storeFor(store, u).direct!.signWrite(u.object_key!, providerId ? { uploadId: providerId, index } : null, { bytes, sha256 })
        return { url: a.url, headers: a.headers, expiresAt: a.expiresAt.toISOString() }
      },
    )

    app.put<{ Params: Params }>(
      '/:uploadId/parts/:partNumber',
      async (req) => {
          const { uploadId } = req.params
        const index = Number(req.params.partNumber)
        const claimed = req.headers['x-part-sha256']
        if (typeof claimed !== 'string' || !/^[a-f0-9]{64}$/.test(claimed))
          throw badRequest('part_digest_required', 'Send X-Part-SHA256 with the lowercase SHA-256 of this part.')
        if (!Buffer.isBuffer(req.body)) throw new ApiError(415, 'unsupported_media_type', 'Send the part as application/octet-stream.')
        const body = req.body
        const { u, to } = await db.tx((q) => mine(q, req))
        const scopeId = u.scope_id
        if (!OPEN.includes(u.stage)) throw conflict('upload_closed', 'This upload no longer accepts parts.')
        if (new Date(u.expires_at) <= new Date()) throw new ApiError(410, 'upload_expired', 'This upload has expired. Start again.')
        const expected = Number.isSafeInteger(index) ? partLength(u, index) : null
        if (expected === null) throw badRequest('invalid_part', `Parts are numbered 1 to ${u.part_count}.`)
        if (body.length !== expected) throw badRequest('part_length', `Part ${index} must be exactly ${expected} bytes.`)
        const digest = createHash('sha256').update(body).digest('hex')
        if (digest !== claimed) throw new ApiError(422, 'digest_mismatch', 'The part does not match its SHA-256.')

        if (u.object_key) {
          await db.tx((q) => claimPart(q, to, uploadId, index, digest))
          const providerId = await providerUpload(db, store, u)
          try {
            const s = storeFor(store, u)
            if (providerId) await s.multipart!.putPart(u.object_key, providerId, index, body)
            else await s.put(u.object_key, body)
          } catch (e) {
            req.log.error(e)
            throw unreachable()
          }
          await db.query(`UPDATE upload_part SET stored = true WHERE scope_id = $1 AND upload_id = $2 AND index = $3`, [
            scopeId,
            uploadId,
            index,
          ])
          return { index, bytes: body.length, sha256: digest }
        }

        // Write outside any transaction, under a key unique to these bytes, then record it.
        const receipt = `staging/${scopeId}/${uploadId}/${index}-${digest}`
        await storeFor(store, u).put(receipt, body)
        const prior = await db.tx(async (q) => {
          const live = await loadUpload(q, to, uploadId, true)
          if (!OPEN.includes(live.stage)) throw conflict('upload_closed', 'This upload no longer accepts parts.')
          await q.query(
            `INSERT INTO upload_part (scope_id, upload_id, index, byte_length, sha256, receipt)
             VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`,
            [scopeId, uploadId, index, body.length, Buffer.from(digest, 'hex'), receipt],
          )
          await q.query(`UPDATE upload SET stage = 'uploading' WHERE scope_id = $1 AND id = $2 AND stage = 'created'`, [
            scopeId,
            uploadId,
          ])
          const r = await q.query<PartRow>(
            `SELECT index, byte_length, sha256, receipt, stored FROM upload_part WHERE scope_id = $1 AND upload_id = $2 AND index = $3`,
            [scopeId, uploadId, index],
          )
          return r.rows[0]!
        })
        if (hex(prior.sha256) !== digest) {
          await storeFor(store, u).remove(receipt).catch(() => {})
          throw conflict('part_conflict', `Part ${index} was already sent with different bytes.`)
        }
        return { index, bytes: body.length, sha256: digest }
      },
    )

    app.post<{ Params: Params }>('/:uploadId/complete', async (req, reply) => {
      const { uploadId } = req.params
      const seal = parse(Seal, req.body)
      const { u: begun, to } = await db.tx((q) => mine(q, req))
      const { scopeId, actor } = to
      await confirmParts(db, store, begun).catch((e) => {
        req.log.error(e)
        throw unreachable()
      })
      // 1. Freeze the part set and enter verification.
      const { u, parts } = await db.tx(async (q) => {
        const { u } = await mine(q, req, true)
        const parts = (await loadParts(q, scopeId, uploadId)).filter((p) => p.stored)
        if (!OPEN.includes(u.stage)) return { u, parts }
        if (new Date(u.expires_at) <= new Date()) throw new ApiError(410, 'upload_expired', 'This upload has expired. Start again.')
        const listed = seal.parts.map((p) => `${p.index}:${p.bytes}:${p.sha256}`).join(',')
        const stored = parts.map((p) => `${p.index}:${p.byte_length}:${hex(p.sha256)}`).join(',')
        if (parts.length !== u.part_count || listed !== stored)
          throw conflict('parts_incomplete', 'Send every part, then list them all in order to finish.')
        if (seal.sha256 && u.declared_sha256 && seal.sha256 !== hex(u.declared_sha256))
          throw new ApiError(422, 'digest_mismatch', 'The file SHA-256 does not match the one given at the start.')
        await q.query(`UPDATE upload SET stage = 'verifying' WHERE scope_id = $1 AND id = $2`, [scopeId, uploadId])
        return { u: { ...u, stage: 'verifying' }, parts }
      })
      if (u.stage !== 'verifying') return reply.code(u.stage === 'ready' ? 200 : 409).send(toUpload(u, parts, store))

      // 2. Assemble the parts into one object (no transaction open). In place, the storage joins
      // them; otherwise the staged parts are copied into the object while every byte is hashed.
      const contentId = randomUUID()
      const s = storeFor(store, u)
      const locator = u.object_key ?? `content/${scopeId}/${contentId}`
      const wanted = seal.sha256 ?? (u.declared_sha256 ? hex(u.declared_sha256) : null)
      const hash = createHash('sha256')
      let length = 0
      async function* bytes(keys: string[]) {
        for (const key of keys) {
          for await (const chunk of await s.read(key)) {
            const b = chunk as Buffer
            hash.update(b)
            length += b.length
            yield b
          }
        }
      }
      let digest: Buffer
      let basis: 'whole' | 'parts' = 'whole'
      try {
        if (!u.object_key) {
          await s.put(locator, Readable.from(bytes(parts.map((p) => p.receipt))))
          digest = hash.digest()
        } else {
          const size = await assembleInPlace(store, u, parts)
          if (u.part_count === 1) digest = Buffer.from(parts[0]!.sha256)
          else if (wanted) {
            digest = Buffer.from(wanted, 'hex')
            basis = 'parts'
          } else {
            // The uploader gave no SHA-256 for the whole file: read it once to compute it.
            for await (const _ of bytes([locator]));
            digest = hash.digest()
          }
          length = size
        }
      } catch (e) {
        // A repeated request can find the staged parts gone because the first one just finished.
        if (!u.object_key) await s.remove(locator).catch(() => {})
        const now = await db.query<UploadRow>(`SELECT * FROM upload WHERE scope_id = $1 AND id = $2`, [scopeId, uploadId])
        if (now.rows[0]?.stage === 'ready') return reply.code(200).send(toUpload(now.rows[0], parts, store))
        req.log.error(e)
        await finish(db, store, u, 'failed', 'storage_unavailable')
        throw new ApiError(503, 'retry_later', 'Storage is not reachable right now. Start the upload again.')
      }
      if (length !== u.declared_bytes || (wanted && wanted !== digest.toString('hex'))) {
        // An object written in place is shared by every request finishing this upload, so only
        // finish() may remove it, and it does so only when the upload has not become a file.
        if (!u.object_key) await s.remove(locator).catch(() => {})
        await finish(db, store, u, 'rejected', 'digest_mismatch')
        throw new ApiError(422, 'digest_mismatch', 'The assembled file does not match its declared size or SHA-256.')
      }
      let looked: Looked
      try {
        const known = u.is_new_file
          ? u.display_name
          : (await db.query<{ display_name: string }>(`SELECT display_name FROM entry WHERE scope_id = $1 AND id = $2`, [scopeId, u.file_id])).rows[0]
              ?.display_name
        looked = await (to.request ? inspectSent : inspect)(s, locator, length, known ?? '')
      } catch (e) {
        if (!u.object_key) await s.remove(locator).catch(() => {})
        req.log.error(e)
        await finish(db, store, u, 'failed', 'storage_unavailable')
        throw new ApiError(503, 'retry_later', 'Storage is not reachable right now. Start the upload again.')
      }
      if (looked.refused) {
        if (!u.object_key) await s.remove(locator).catch(() => {})
        await finish(db, store, u, 'rejected', looked.refused)
        throw new ApiError(422, looked.refused, REFUSED[looked.refused])
      }

      // 3. Commit the version, the placement and the usage together.
      const result = await db.tx(async (q) => {
        const live = await loadUpload(q, to, uploadId, true)
        if (live.stage !== 'verifying') return { stage: live.stage, versionId: live.version_id, reason: live.reason_code, committed: false }
        await lockTree(q, scopeId)
        const reject = async (reason: string) => {
          await q.query(`UPDATE upload SET stage = 'conflict', reason_code = $3,
               sweep_after = CASE WHEN object_key IS NULL THEN NULL ELSE now() + make_interval(secs => $4) END
             WHERE scope_id = $1 AND id = $2`, [scopeId, uploadId, reason, SWEEP_SECONDS])
          await release(q, scopeId, u.reserved_bytes, u.id)
          return { stage: 'conflict', versionId: null, reason, committed: false }
        }
        // Assembling a large file takes minutes, in which what was shared can be withdrawn.
        try {
          await to.still?.(q)
        } catch {
          return reject('access_ended')
        }
        if (u.is_new_file) {
          let n = cleanName(u.display_name)
          try {
            // Not for what was shared: there the folder is always named.
            await to.folder(q, u.parent_id)
            if (to.request) n = await dropName(q, scopeId, u.parent_id!, n.display)
            await assertNameFree(q, scopeId, u.parent_id, n.normalized)
          } catch {
            return reject('name_or_folder_changed')
          }
          await q.query(
            `INSERT INTO entry (scope_id, id, kind, parent_id, display_name, normalized_name, created_by, expires_at)
             VALUES ($1, $2, 'file', $3, $4, $5, $6, now() + make_interval(hours => $7::int))`,
            [scopeId, u.file_id, u.parent_id, n.display, n.normalized, actor.principalId, u.keep_hours],
          )
        } else {
          let file
          try {
            file = await to.file(q, u.file_id, true)
          } catch {
            return reject('file_unavailable')
          }
          if (file.revision !== u.expected_revision) return reject('stale_revision')
        }
        await q.query(
          `INSERT INTO provider_account (id, adapter) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING`,
          [s.account, s.adapter],
        )
        const safety: Safety = await saveContent(q, config, { scopeId, id: contentId, bytes: length, sha256: digest, mediaType: looked.mediaType, basis })
        await q.query(
          `INSERT INTO placement (scope_id, content_id, account_id, locator, status, preferred, verified_at)
           VALUES ($1, $2, $3, $4, 'verified', true, now())`,
          [scopeId, contentId, s.account, locator],
        )
        const v = await q.query<{ id: string }>(
          `INSERT INTO file_version (scope_id, file_id, sequence, content_id, created_by)
           VALUES ($1, $2, (SELECT coalesce(max(sequence), 0) + 1 FROM file_version WHERE scope_id = $1 AND file_id = $2), $3, $4)
           RETURNING id`,
          [scopeId, u.file_id, contentId, actor.principalId],
        )
        const versionId = v.rows[0]!.id
        await q.query(
          `UPDATE entry SET current_version_id = $3, revision = revision + $4, modified_at = now()
           WHERE scope_id = $1 AND id = $2`,
          [scopeId, u.file_id, versionId, u.is_new_file ? 0 : 1],
        )
        await commit(q, scopeId, u.file_id, contentId, length, u.reserved_bytes, u.id)
        await q.query(`UPDATE upload SET stage = 'ready', version_id = $3 WHERE scope_id = $1 AND id = $2`, [
          scopeId,
          uploadId,
          versionId,
        ])
        if (to.request) await dropped(q, config, to.request, { fileId: u.file_id, versionId, safety })
        else {
          await emit(q, scopeId, 'version.created', u.file_id, { versionId, newFile: u.is_new_file, safety })
          await noteActivity(q, scopeId, actor.principalId, u.is_new_file ? 'file.uploaded' : 'file.updated', u.file_id)
        }
        return { stage: 'ready', versionId, reason: null, committed: true }
      })
      // Another request finished this upload first: a copy assembled here is spare. An object
      // written in place is the same one for both, so it stays once the upload is a file.
      if (!result.committed && (result.stage !== 'ready' || !u.object_key)) await s.remove(locator).catch(() => {})
      if (result.committed) onContentSaved?.()
      await Promise.all(parts.filter((p) => p.receipt).map((p) => s.remove(p.receipt).catch(() => {})))
      const final = await db.tx(async (q) => {
        const done = await loadUpload(q, to, uploadId)
        return toUpload(done, await loadParts(q, scopeId, uploadId), store)
      })
      return reply.code(result.stage === 'ready' ? 202 : 409).send(final)
    })
  }
