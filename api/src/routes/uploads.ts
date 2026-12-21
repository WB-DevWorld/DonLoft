import { createHash, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { noteActivity } from '../activity.ts'
import { actorOf, parse, type Deps } from '../app.ts'
import { requireRole, type Actor } from '../auth.ts'
import type { Db, Queryable } from '../db.ts'
import { liveEntry, lockTree, requireFolder } from '../entries.ts'
import { ApiError, badRequest, conflict, notFound } from '../errors.ts'
import { once } from '../idempotency.ts'
import { mediaTypeFor } from '../media.ts'
import { cleanName } from '../names.ts'
import { commit, release, reserve } from '../quota.ts'
import { queueMedia } from '../renditions.ts'
import type { BlobStore } from '../storage.ts'
import { assertNameFree } from './items.ts'

const SHA = z.string().regex(/^[a-f0-9]{64}$/)
const Intent = z.union([
  z
    .object({ name: z.string().min(1).max(255), parentId: z.uuid().nullable(), bytes: z.number().int().min(0), sha256: SHA.optional() })
    .strict(),
  z
    .object({ fileId: z.uuid(), expectedRevision: z.number().int().min(1), bytes: z.number().int().min(0), sha256: SHA.optional() })
    .strict(),
])
const PartRef = z.object({ index: z.number().int().min(1), bytes: z.number().int().min(0), sha256: SHA }).strict()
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
}
interface PartRow {
  index: number
  byte_length: number
  sha256: Uint8Array
  receipt: string
}

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex')
const OPEN = ['created', 'uploading']
const UNRESOLVED = ['created', 'uploading', 'verifying', 'scanning']

/** Expected byte length of part n: every part is part_size except a short final one. */
export function partLength(u: Pick<UploadRow, 'declared_bytes' | 'part_size' | 'part_count'>, n: number) {
  if (n < 1 || n > u.part_count) return null
  return n < u.part_count ? u.part_size : u.declared_bytes - (u.part_count - 1) * u.part_size
}

function toUpload(u: UploadRow, parts: PartRow[]) {
  return {
    id: u.id,
    fileId: u.file_id,
    stage: u.stage,
    expiresAt: new Date(u.expires_at).toISOString(),
    partSize: u.part_size,
    partCount: u.part_count,
    parts: parts.map((p) => ({ index: p.index, bytes: p.byte_length, sha256: hex(p.sha256) })),
    ...(u.version_id ? { versionId: u.version_id } : {}),
    ...(u.reason_code ? { reasonCode: u.reason_code } : {}),
  }
}

/** Only the person who started an upload can see or continue it. */
async function loadUpload(q: Queryable, actor: Actor, scopeId: string, uploadId: string, lock = false) {
  if (!/^[0-9a-f-]{36}$/i.test(uploadId)) throw notFound()
  const r = await q.query<UploadRow>(
    `SELECT * FROM upload WHERE scope_id = $1 AND id = $2 AND actor_id = $3${lock ? ' FOR UPDATE' : ''}`,
    [scopeId, uploadId, actor.principalId],
  )
  if (!r.rows[0]) throw notFound()
  return r.rows[0]
}
async function loadParts(q: Queryable, scopeId: string, uploadId: string) {
  return (
    await q.query<PartRow>(
      `SELECT index, byte_length, sha256, receipt FROM upload_part WHERE scope_id = $1 AND upload_id = $2 ORDER BY index`,
      [scopeId, uploadId],
    )
  ).rows
}

/** End an unresolved upload: set its final stage, release the reservation, drop staged parts. */
async function finish(db: Db, store: BlobStore, u: UploadRow, stage: string, reason: string | null) {
  const parts = await db.tx(async (q) => {
    const r = await q.query(
      `UPDATE upload SET stage = $3, reason_code = $4 WHERE scope_id = $1 AND id = $2 AND stage = ANY($5::text[])`,
      [u.scope_id, u.id, stage, reason, UNRESOLVED],
    )
    if (r.rowCount === 0) return []
    await release(q, u.scope_id, u.reserved_bytes, u.id)
    await q.query(`INSERT INTO outbox (scope_id, resource_id, event_type) VALUES ($1, $2, $3)`, [
      u.scope_id,
      u.id,
      `upload.${stage}`,
    ])
    return loadParts(q, u.scope_id, u.id)
  })
  await Promise.all(parts.map((p) => store.remove(p.receipt).catch(() => {})))
}

/**
 * An upload still verifying this long after its deadline was cut off (the server stopped while
 * assembling it). Assembly of the largest file takes minutes, so an hour is safely past it.
 */
export const VERIFY_GRACE_MS = 60 * 60 * 1000

/** Expire uploads past their deadline. Run on a timer; safe to run on several servers at once. */
export async function expireUploads(db: Db, store: BlobStore, now = new Date()) {
  const due = await db.query<UploadRow>(
    `SELECT * FROM upload
      WHERE (stage = ANY($1::text[]) AND expires_at <= $2) OR (stage = 'verifying' AND expires_at <= $3)
      ORDER BY expires_at LIMIT 100`,
    [['created', 'uploading'], now, new Date(now.getTime() - VERIFY_GRACE_MS)],
  )
  for (const u of due.rows) await finish(db, store, u, 'expired', 'expired')
  return due.rows.length
}

export const uploadRoutes =
  ({ db, config, store, onMediaQueued }: Deps): FastifyPluginAsync =>
  async (app) => {
    app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: config.partSize }, (_req, body, done) =>
      done(null, body),
    )

    app.post<{ Params: { scopeId: string } }>('/scopes/:scopeId/uploads', async (req, reply) => {
      const actor = actorOf(req)
      const scopeId = req.params.scopeId
      const intent = parse(Intent, req.body)
      if (intent.bytes > config.maxUploadBytes)
        throw new ApiError(413, 'too_large', `Files can be up to ${config.maxUploadBytes} bytes.`)
      const out = await db.tx(async (q) => {
        await requireRole(q, actor, scopeId, 'editor')
        return once(q, actor, scopeId, 'startUpload', req.headers['idempotency-key'], intent, async () => {
          let fileId: string
          let fields: { name: string | null; parent: string | null; expected: number | null }
          if ('name' in intent) {
            const name = cleanName(intent.name)
            await lockTree(q, scopeId)
            const parent = await requireFolder(q, scopeId, intent.parentId)
            await assertNameFree(q, scopeId, parent, name.normalized)
            fileId = randomUUID()
            fields = { name: name.display, parent, expected: null }
          } else {
            const file = await liveEntry(q, scopeId, intent.fileId)
            if (file.kind !== 'file') throw badRequest('not_a_file', 'Only files can get new versions.')
            if (file.revision !== intent.expectedRevision)
              throw new ApiError(412, 'stale_revision', 'This file changed since you opened it.')
            fileId = file.id
            fields = { name: null, parent: null, expected: intent.expectedRevision }
          }
          const open = await q.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM upload WHERE scope_id = $1 AND stage IN ('created', 'uploading', 'verifying', 'scanning')`,
            [scopeId],
          )
          if (open.rows[0]!.n >= config.maxOpenUploads)
            throw new ApiError(429, 'too_many_uploads', 'Finish or cancel some uploads before starting more.', { 'Retry-After': '30' })
          const id = randomUUID()
          const partCount = Math.ceil(intent.bytes / config.partSize)
          await reserve(q, scopeId, intent.bytes, id)
          const r = await q.query<UploadRow>(
            `INSERT INTO upload (scope_id, id, actor_id, file_id, is_new_file, expected_revision, display_name, parent_id,
               declared_bytes, declared_sha256, part_size, part_count, reserved_bytes, stage, expires_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $9, 'created', now() + make_interval(secs => $13))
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
            ],
          )
          return { status: 201, body: toUpload(r.rows[0]!, []) }
        })
      })
      return reply.code(out.status).send(out.body)
    })

    app.get<{ Params: { scopeId: string; uploadId: string } }>('/scopes/:scopeId/uploads/:uploadId', async (req) => {
      const actor = actorOf(req)
      return db.tx(async (q) => {
        await requireRole(q, actor, req.params.scopeId, 'editor')
        const u = await loadUpload(q, actor, req.params.scopeId, req.params.uploadId)
        return toUpload(u, await loadParts(q, u.scope_id, u.id))
      })
    })

    app.delete<{ Params: { scopeId: string; uploadId: string } }>('/scopes/:scopeId/uploads/:uploadId', async (req, reply) => {
      const actor = actorOf(req)
      const u = await db.tx(async (q) => {
        await requireRole(q, actor, req.params.scopeId, 'editor')
        return loadUpload(q, actor, req.params.scopeId, req.params.uploadId)
      })
      if (u.stage === 'ready') throw conflict('upload_finished', 'This upload has already finished.')
      await finish(db, store, u, 'aborted', 'aborted')
      return reply.code(204).send()
    })

    app.put<{ Params: { scopeId: string; uploadId: string; partNumber: string } }>(
      '/scopes/:scopeId/uploads/:uploadId/parts/:partNumber',
      async (req) => {
        const actor = actorOf(req)
        const { scopeId, uploadId } = req.params
        const index = Number(req.params.partNumber)
        const claimed = req.headers['x-part-sha256']
        if (typeof claimed !== 'string' || !/^[a-f0-9]{64}$/.test(claimed))
          throw badRequest('part_digest_required', 'Send X-Part-SHA256 with the lowercase SHA-256 of this part.')
        if (!Buffer.isBuffer(req.body)) throw new ApiError(415, 'unsupported_media_type', 'Send the part as application/octet-stream.')
        const body = req.body
        const u = await db.tx(async (q) => {
          await requireRole(q, actor, scopeId, 'editor')
          return loadUpload(q, actor, scopeId, uploadId)
        })
        if (!OPEN.includes(u.stage)) throw conflict('upload_closed', 'This upload no longer accepts parts.')
        if (new Date(u.expires_at) <= new Date()) throw new ApiError(410, 'upload_expired', 'This upload has expired. Start again.')
        const expected = Number.isSafeInteger(index) ? partLength(u, index) : null
        if (expected === null) throw badRequest('invalid_part', `Parts are numbered 1 to ${u.part_count}.`)
        if (body.length !== expected) throw badRequest('part_length', `Part ${index} must be exactly ${expected} bytes.`)
        const digest = createHash('sha256').update(body).digest('hex')
        if (digest !== claimed) throw new ApiError(422, 'digest_mismatch', 'The part does not match its SHA-256.')

        // Write outside any transaction, under a key unique to these bytes, then record it.
        const receipt = `staging/${scopeId}/${uploadId}/${index}-${digest}`
        await store.put(receipt, body)
        const prior = await db.tx(async (q) => {
          const live = await loadUpload(q, actor, scopeId, uploadId, true)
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
            `SELECT index, byte_length, sha256, receipt FROM upload_part WHERE scope_id = $1 AND upload_id = $2 AND index = $3`,
            [scopeId, uploadId, index],
          )
          return r.rows[0]!
        })
        if (hex(prior.sha256) !== digest) {
          await store.remove(receipt).catch(() => {})
          throw conflict('part_conflict', `Part ${index} was already sent with different bytes.`)
        }
        return { index, bytes: body.length, sha256: digest }
      },
    )

    app.post<{ Params: { scopeId: string; uploadId: string } }>('/scopes/:scopeId/uploads/:uploadId/complete', async (req, reply) => {
      const actor = actorOf(req)
      const { scopeId, uploadId } = req.params
      const seal = parse(Seal, req.body)
      // 1. Freeze the part set and enter verification.
      const { u, parts } = await db.tx(async (q) => {
        await requireRole(q, actor, scopeId, 'editor')
        const u = await loadUpload(q, actor, scopeId, uploadId, true)
        const parts = await loadParts(q, scopeId, uploadId)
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
      if (u.stage !== 'verifying') return reply.code(u.stage === 'ready' ? 200 : 409).send(toUpload(u, parts))

      // 2. Assemble the parts into one object while hashing every byte (no transaction open).
      const contentId = randomUUID()
      const locator = `content/${scopeId}/${contentId}`
      const hash = createHash('sha256')
      let length = 0
      async function* bytes() {
        for (const p of parts) {
          for await (const chunk of await store.read(p.receipt)) {
            const b = chunk as Buffer
            hash.update(b)
            length += b.length
            yield b
          }
        }
      }
      try {
        await store.put(locator, Readable.from(bytes()))
      } catch (e) {
        req.log.error(e)
        await finish(db, store, u, 'failed', 'storage_unavailable')
        throw new ApiError(503, 'retry_later', 'Storage is not reachable right now. Start the upload again.')
      }
      const digest = hash.digest()
      const wanted = seal.sha256 ?? (u.declared_sha256 ? hex(u.declared_sha256) : null)
      if (length !== u.declared_bytes || (wanted && wanted !== digest.toString('hex'))) {
        await store.remove(locator).catch(() => {})
        await finish(db, store, u, 'rejected', 'digest_mismatch')
        throw new ApiError(422, 'digest_mismatch', 'The assembled file does not match its declared size or SHA-256.')
      }

      // 3. Commit the version, the placement and the usage together.
      const result = await db.tx(async (q) => {
        const live = await loadUpload(q, actor, scopeId, uploadId, true)
        if (live.stage !== 'verifying') return { stage: live.stage, versionId: live.version_id, reason: live.reason_code }
        await lockTree(q, scopeId)
        const reject = async (reason: string) => {
          await q.query(`UPDATE upload SET stage = 'conflict', reason_code = $3 WHERE scope_id = $1 AND id = $2`, [
            scopeId,
            uploadId,
            reason,
          ])
          await release(q, scopeId, u.reserved_bytes, u.id)
          return { stage: 'conflict', versionId: null, reason }
        }
        let name: string
        if (u.is_new_file) {
          const n = cleanName(u.display_name)
          try {
            if (u.parent_id) await requireFolder(q, scopeId, u.parent_id)
            await assertNameFree(q, scopeId, u.parent_id, n.normalized)
          } catch {
            return reject('name_or_folder_changed')
          }
          name = n.display
          await q.query(
            `INSERT INTO entry (scope_id, id, kind, parent_id, display_name, normalized_name, created_by)
             VALUES ($1, $2, 'file', $3, $4, $5, $6)`,
            [scopeId, u.file_id, u.parent_id, n.display, n.normalized, actor.principalId],
          )
        } else {
          let file
          try {
            file = await liveEntry(q, scopeId, u.file_id, true)
          } catch {
            return reject('file_unavailable')
          }
          if (file.revision !== u.expected_revision) return reject('stale_revision')
          name = file.display_name
        }
        await q.query(
          `INSERT INTO provider_account (id, adapter) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING`,
          [store.account, store.adapter],
        )
        await q.query(
          `INSERT INTO content (scope_id, id, byte_length, sha256, media_type, verified_at) VALUES ($1, $2, $3, $4, $5, now())`,
          [scopeId, contentId, length, digest, mediaTypeFor(name)],
        )
        await q.query(
          `INSERT INTO placement (scope_id, content_id, account_id, locator, status, preferred, verified_at)
           VALUES ($1, $2, $3, $4, 'verified', true, now())`,
          [scopeId, contentId, store.account, locator],
        )
        await queueMedia(q, scopeId, contentId)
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
        await q.query(
          `INSERT INTO outbox (scope_id, resource_id, event_type, payload) VALUES ($1, $2, 'version.created', $3)`,
          [scopeId, u.file_id, JSON.stringify({ versionId })],
        )
        await noteActivity(q, scopeId, actor.principalId, u.is_new_file ? 'file.uploaded' : 'file.updated', u.file_id)
        return { stage: 'ready', versionId, reason: null }
      })
      if (result.stage !== 'ready') await store.remove(locator).catch(() => {})
      else onMediaQueued?.()
      await Promise.all(parts.map((p) => store.remove(p.receipt).catch(() => {})))
      const final = await db.tx(async (q) => {
        const done = await loadUpload(q, actor, scopeId, uploadId)
        return toUpload(done, await loadParts(q, scopeId, uploadId))
      })
      return reply.code(result.stage === 'ready' ? 202 : 409).send(final)
    })
  }
