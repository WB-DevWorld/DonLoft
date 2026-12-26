import { createHash, randomUUID } from 'node:crypto'
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify'
import sharp from 'sharp'
import { z } from 'zod'
import { actorOf, parse, type Deps } from '../app.ts'
import { requireRole, type Actor } from '../auth.ts'
import type { Queryable } from '../db.ts'
import { member } from '../departments.ts'
import { LABEL } from '../entries.ts'
import { ApiError, badRequest, conflict, forbidden, notFound } from '../errors.ts'
import {
  appKey,
  checkSigned,
  EXT_OF,
  MEDIA_EXT,
  mediaAllowed,
  mediaBase,
  PUBLIC_DEVICE_SECONDS,
  PUBLIC_PATH,
  revokeAppKey,
  signedAddress,
  withdraw,
  withdrawalKeysFor,
} from '../media-addresses.ts'
import type { TransferKind } from '../meter.ts'
import { allStores, readObject } from '../storage.ts'
import { safeSql } from '../safety.ts'
import { publicTraffic } from '../traffic.ts'
import { refuseSensitive } from '../sensitive.ts'
import { NOT_TAKEN_DOWN, refuseIfTakenDown } from '../takedown.ts'
import { liveVersion, parseRange } from './versions.ts'

/** Largest size an app may register. Sizes are for showing, not for keeping originals. */
export const MAX_APP_SIZE_BYTES = 32 * 1024 * 1024

const ProfileBody = z
  .object({
    kind: z.enum(['photo', 'clip', 'audio', 'document', 'poster']),
    description: z.string().max(200).default(''),
  })
  .strict()
const SizeQuery = z
  .object({
    width: z.coerce.number().int().min(1).max(16384),
    height: z.coerce.number().int().min(1).max(16384),
    durationMs: z.coerce.number().int().min(0).max(24 * 3600 * 1000).optional(),
  })
  .strict()

/** Which stored types fit each kind of profile. */
const KIND_TYPES: Record<string, string[]> = {
  photo: ['image/webp', 'image/jpeg'],
  poster: ['image/webp', 'image/jpeg'],
  document: ['image/webp', 'image/jpeg'],
  clip: ['video/mp4'],
  audio: ['audio/mp4'],
}

/** The connected app's own workspace, or a refusal for people. */
async function appScopeOf(q: Queryable, actor: Actor) {
  if (!actor.app) throw forbidden('Only a connected app can do this.')
  const r = await q.query<{ scope_id: string }>(`SELECT scope_id FROM connected_app WHERE principal_id = $1 AND state = 'on'`, [
    actor.principalId,
  ])
  if (!r.rows[0]) throw forbidden('This app is switched off.')
  return r.rows[0].scope_id
}

/** Send one stored size, honouring a single byte range. */
async function sendSize(
  req: FastifyRequest,
  reply: FastifyReply,
  stored: { account_id: string; locator: string; byte_length: number; sha256: Uint8Array; media_type: string },
  store: Deps['store'],
  usage: { scopeId: string; kind: TransferKind } | null,
) {
  const size = Number(stored.byte_length)
  const etag = `"${Buffer.from(stored.sha256).toString('hex')}"`
  reply.header('ETag', etag)
  reply.header('Content-Type', stored.media_type)
  reply.header('Accept-Ranges', 'bytes')
  reply.header('Content-Security-Policy', "default-src 'none'; sandbox")
  // Apps and public pages on other sites show these sizes.
  reply.header('Cross-Origin-Resource-Policy', 'cross-origin')
  if (req.headers['if-none-match'] === etag) return reply.code(304).send()
  const range = parseRange(req.headers.range, size)
  if (range === 'unsatisfiable')
    throw new ApiError(416, 'range_not_satisfiable', 'That part of the file does not exist.', {
      'Content-Range': `bytes */${size}`,
    })
  if (range) {
    reply.code(206)
    reply.header('Content-Range', `bytes ${range.start}-${range.end}/${size}`)
    reply.header('Content-Length', String(range.end - range.start + 1))
  } else reply.header('Content-Length', String(size))
  if (usage) req.transfer = { ...usage, bytes: range ? range.end - range.start + 1 : size }
  if (req.method === 'HEAD') return reply.send()
  return reply.send(await readObject(store, stored, range ?? undefined))
}

/** Every address answers the same "not here", so nobody can tell withdrawn from never existed. */
/** The part of a size's address that is signed, after the media base. */
const sizePath = (locator: string) => `/s/${locator.slice('renditions/'.length)}`
const gone = () => new ApiError(404, 'not_found', 'This item is not available.')

const ROW = 'r.id, r.profile, r.variant, r.media_type, r.width, r.height, r.byte_length, r.duration_ms, r.sha256, r.account_id, r.locator'
interface SizeRow {
  id: string
  profile: string
  variant: string
  media_type: string
  width: number | null
  height: number | null
  byte_length: number
  duration_ms: number | null
  sha256: Uint8Array
  account_id: string
  locator: string
}

export const mediaRoutes =
  ({ db, store, config }: Deps): FastifyPluginAsync =>
  async (app) => {
    const base = () => mediaBase()

    // Short signed addresses for every size of one version: one request per file, not per size.
    app.get<{ Params: { scopeId: string; itemId: string; versionId: string } }>(
      '/scopes/:scopeId/items/:itemId/versions/:versionId/media-links',
      async (req) => {
        const actor = actorOf(req)
        return db.tx(async (q) => {
          const { scopeId, itemId, versionId } = req.params
          await requireRole(q, actor, scopeId, 'viewer')
          const { file, version } = await liveVersion(q, scopeId, itemId, versionId, member(actor, 'viewer'))
          refuseSensitive(file)
          const v = await q.query<{ content_id: string }>(`SELECT content_id FROM file_version WHERE scope_id = $1 AND id = $2`, [
            scopeId,
            version.id,
          ])
          const contentId = v.rows[0]!.content_id
          // Signed addresses leave the workspace: a blocked file gets none.
          await refuseIfTakenDown(q, scopeId, version.id)
          if (!(await mediaAllowed(q, scopeId, contentId)))
            throw conflict('not_checked', 'This file is still being checked. Try again in a moment.')
          const r = await q.query<SizeRow>(
            `SELECT ${ROW} FROM rendition r WHERE r.scope_id = $1 AND r.content_id = $2 ORDER BY r.profile, r.width`,
            [scopeId, contentId],
          )
          let expiresAt: Date | null = null
          const sizes = []
          for (const x of r.rows) {
            const a = await signedAddress(q, base(), x.locator)
            expiresAt = a.expiresAt
            sizes.push({
              profile: x.profile,
              name: x.variant,
              mediaType: x.media_type,
              ...(x.width != null ? { width: x.width, height: x.height } : {}),
              bytes: Number(x.byte_length),
              ...(x.duration_ms != null ? { durationMs: x.duration_ms } : {}),
              url: a.url,
              path: sizePath(x.locator),
            })
          }
          return { sizes, ...(expiresAt ? { expiresAt: expiresAt.toISOString() } : {}) }
        })
      },
    )

    // A signed address, checked as the edge checks it. Used until the edge is switched on.
    app.route<{ Params: { scopeId: string; file: string }; Querystring: { e?: string; k?: string; s?: string } }>({
      method: ['GET', 'HEAD'],
      url: '/media/s/:scopeId/:file',
      handler: async (req, reply) => {
        const path = `/s/${req.params.scopeId}/${req.params.file}`
        const found = await db.tx(async (q) => {
          const ok = await checkSigned(q, path, req.query)
          if (!ok.ok) return null
          // Stricter than the edge: the file must still be live in its workspace.
          const r = await q.query<SizeRow>(
            `SELECT ${ROW} FROM rendition r JOIN storage_scope s ON s.id = r.scope_id AND s.state = 'active'
             WHERE r.scope_id = $1 AND r.locator = $2
               AND EXISTS (SELECT 1 FROM file_version v JOIN entry e ON e.scope_id = v.scope_id AND e.id = v.file_id
                           JOIN content c ON c.scope_id = v.scope_id AND c.id = v.content_id
                           WHERE v.scope_id = r.scope_id AND v.content_id = r.content_id AND v.removed_at IS NULL AND e.state = 'active' AND ${safeSql('c')} AND ${NOT_TAKEN_DOWN} AND ${LABEL} IS NULL)`,
            [ok.scopeId, `renditions${path.slice(2)}`],
          )
          return r.rows[0] ?? null
        })
        if (!found) throw gone()
        reply.header('Cache-Control', 'private, no-store')
        return sendSize(req, reply, found, store, { scopeId: req.params.scopeId, kind: 'media' })
      },
    })

    // A published size. Anyone may read it; a device keeps it a day.
    app.route<{ Params: { file: string } }>({
      method: ['GET', 'HEAD'],
      url: '/media/p/:file',
      handler: async (req, reply) => {
        const m = PUBLIC_PATH.exec(`/p/${req.params.file}`)
        if (!m) throw gone()
        const r = await db.query<{
          scope_id: string
          account_id: string
          locator: string
          byte_length: number
          sha256: Uint8Array
          media_type: string
          ext: string
        }>(
          `SELECT p.scope_id, p.account_id, p.locator, p.byte_length, p.sha256, p.media_type, p.ext FROM media_public p
           JOIN storage_scope s ON s.id = p.scope_id AND s.state = 'active'
           JOIN rendition r ON r.scope_id = p.scope_id AND r.id = p.rendition_id
           JOIN file_version v ON v.scope_id = r.scope_id AND v.content_id = r.content_id AND v.file_id = p.file_id AND v.removed_at IS NULL
           JOIN content c ON c.scope_id = v.scope_id AND c.id = v.content_id
           JOIN entry e ON e.scope_id = p.scope_id AND e.id = p.file_id
           WHERE p.name = $1 AND p.withdrawn_at IS NULL AND ${safeSql('c')} AND ${NOT_TAKEN_DOWN} AND ${LABEL} IS NULL
           LIMIT 1`,
          [m[1]],
        )
        const p = r.rows[0]
        if (!p || p.ext !== m[2]) throw gone()
        // Public sizes count toward the workspace's daily public ceiling, like its pages and links.
        await publicTraffic(db, config, p.scope_id)
        reply.header('Cache-Control', `public, max-age=${PUBLIC_DEVICE_SECONDS}`)
        return sendSize(req, reply, p, store, { scopeId: p.scope_id, kind: 'media' })
      },
    })

    app.get('/media-profiles', async (req) => {
      actorOf(req)
      const r = await db.query<{ name: string; kind: string; owner_scope: string | null; description: string }>(
        `SELECT name, kind, owner_scope, description FROM media_profile ORDER BY name`,
      )
      return {
        items: r.rows.map((p) => ({
          name: p.name,
          kind: p.kind,
          owner: p.owner_scope ? 'app' : 'donloft',
          ...(p.owner_scope ? { appScopeId: p.owner_scope } : {}),
          description: p.description,
        })),
      }
    })

    // A connected app declares a size recipe it makes itself. Names are first come, first served.
    app.put<{ Params: { name: string } }>('/media-profiles/:name', async (req, reply) => {
      const actor = actorOf(req)
      const body = parse(ProfileBody, req.body)
      if (!/^[a-z0-9-]{1,32}$/.test(req.params.name)) throw badRequest('invalid_name', 'Use 1 to 32 lowercase letters, digits or dashes.')
      return db.tx(async (q) => {
        const appScope = await appScopeOf(q, actor)
        const had = await q.query<{ owner_scope: string | null; kind: string }>(
          `SELECT owner_scope, kind FROM media_profile WHERE name = $1 FOR UPDATE`,
          [req.params.name],
        )
        const was = had.rows[0]
        if (was && was.owner_scope !== appScope) throw conflict('name_taken', 'Another app or DonLoft uses this profile name.')
        if (was && was.kind !== body.kind) throw conflict('kind_fixed', 'A profile keeps the kind it was made with.')
        await q.query(
          `INSERT INTO media_profile (name, kind, owner_scope, description) VALUES ($1, $2, $3, $4)
           ON CONFLICT (name) DO UPDATE SET description = EXCLUDED.description`,
          [req.params.name, body.kind, appScope, body.description],
        )
        reply.code(was ? 200 : 201)
        return { name: req.params.name, kind: body.kind, owner: 'app', appScopeId: appScope, description: body.description }
      })
    })

    for (const type of Object.values(MEDIA_EXT))
      app.addContentTypeParser(type, { parseAs: 'buffer', bodyLimit: MAX_APP_SIZE_BYTES }, (_req, body, done) =>
        done(null, body),
      )

    // An app registers a size it made elsewhere, for a file in its own workspace.
    app.put<{ Params: { scopeId: string; itemId: string; versionId: string; profile: string; variant: string } }>(
      '/scopes/:scopeId/items/:itemId/versions/:versionId/renditions/:profile/:variant',
      { bodyLimit: MAX_APP_SIZE_BYTES },
      async (req, reply) => {
        const actor = actorOf(req)
        const size = parse(SizeQuery, req.query)
        const { scopeId, itemId, versionId, profile, variant } = req.params
        if (!/^[a-z0-9]{1,16}$/.test(variant)) throw badRequest('invalid_name', 'Use 1 to 16 lowercase letters or digits.')
        const type = String(req.headers['content-type'] ?? '').split(';')[0]!.trim()
        const body = req.body as Buffer
        if (!Buffer.isBuffer(body) || !EXT_OF[type]) throw new ApiError(415, 'unsupported_media_type', 'Send WebP, JPEG, MP4 video or M4A audio.')
        const appScope = await appScopeOf(db, actor)
        if (appScope !== scopeId) throw forbidden('An app registers sizes for files in its own workspace only.')
        const p = await db.query<{ kind: string; owner_scope: string | null }>(`SELECT kind, owner_scope FROM media_profile WHERE name = $1`, [profile])
        if (!p.rows[0]) throw notFound()
        if (p.rows[0].owner_scope !== appScope) throw forbidden('Only the app that declared this profile adds sizes to it.')
        if (!KIND_TYPES[p.rows[0].kind]!.includes(type)) throw badRequest('wrong_type', `A ${p.rows[0].kind} profile takes ${KIND_TYPES[p.rows[0].kind]!.join(' or ')}.`)
        await checkBytes(type, body, size)
        const locator = `renditions/${scopeId}/${randomUUID()}.${EXT_OF[type]}`
        await store.put(locator, body)
        const saved = await db
          .tx(async (q) => {
            await requireRole(q, actor, scopeId, 'editor')
            const { version } = await liveVersion(q, scopeId, itemId, versionId, member(actor, 'editor'))
            const v = await q.query<{ content_id: string }>(`SELECT content_id FROM file_version WHERE scope_id = $1 AND id = $2`, [scopeId, version.id])
            await q.query(`INSERT INTO provider_account (id, adapter) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING`, [store.account, store.adapter])
            // A new size replaces the old one; the old stored copy is withdrawn and removed below.
            const old = await q.query<{ locator: string; account_id: string }>(
              `DELETE FROM rendition WHERE scope_id = $1 AND content_id = $2 AND profile = $3 AND variant = $4 RETURNING locator, account_id`,
              [scopeId, v.rows[0]!.content_id, profile, variant],
            )
            await withdraw(q, withdrawalKeysFor(old.rows.map((o) => o.locator)))
            await q.query(
              `INSERT INTO rendition (scope_id, content_id, profile, processor, variant, media_type, width, height, byte_length, sha256, account_id, locator, made_by, duration_ms)
               VALUES ($1, $2, $3, 'app', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
              [
                scopeId,
                v.rows[0]!.content_id,
                profile,
                variant,
                type,
                size.width,
                size.height,
                body.length,
                createHash('sha256').update(body).digest(),
                store.account,
                locator,
                appScope,
                size.durationMs ?? null,
              ],
            )
            return old.rows
          })
          .catch(async (e) => {
            await store.remove(locator)
            throw e
          })
        for (const o of saved) for (const s of allStores(store)) await s.remove(o.locator)
        reply.code(saved.length ? 200 : 201)
        return { profile, name: variant, mediaType: type, width: size.width, height: size.height, bytes: body.length, ...(size.durationMs != null ? { durationMs: size.durationMs } : {}), path: sizePath(locator) }
      },
    )

    // The app's own signing key, so it can make media addresses without asking DonLoft each time.
    app.post<{ Params: { scopeId: string } }>('/scopes/:scopeId/media-key', async (req) => {
      const actor = actorOf(req)
      return db.tx(async (q) => {
        const appScope = await appScopeOf(q, actor)
        if (appScope !== req.params.scopeId) throw forbidden('An app gets a key for its own workspace only.')
        const k = await appKey(q, appScope)
        return { kid: k.kid, key: k.key, base: base(), maxSeconds: 3600 }
      })
    })

    app.delete<{ Params: { scopeId: string; kid: string } }>('/scopes/:scopeId/media-key/:kid', async (req, reply) => {
      const actor = actorOf(req)
      await db.tx(async (q) => {
        const appScope = await appScopeOf(q, actor)
        if (appScope !== req.params.scopeId || !(await revokeAppKey(q, appScope, req.params.kid))) throw notFound()
      })
      return reply.code(204).send()
    })
  }

/** Refuse bytes that are not what they say, before they are stored. */
async function checkBytes(type: string, body: Buffer, size: { width: number; height: number }) {
  if (type.startsWith('image/')) {
    let meta
    try {
      meta = await sharp(body, { limitInputPixels: 100_000_000, failOn: 'error' }).metadata()
    } catch {
      throw badRequest('unreadable', 'This image could not be read.')
    }
    const want = type === 'image/webp' ? 'webp' : 'jpeg'
    if (meta.format !== want) throw badRequest('wrong_type', `The bytes are ${meta.format}, not ${want}.`)
    if (meta.width !== size.width || meta.height !== size.height)
      throw badRequest('wrong_size', `The image is ${meta.width} by ${meta.height}, not ${size.width} by ${size.height}.`)
    return
  }
  // MP4 and M4A start with an ftyp box.
  if (body.length < 12 || body.toString('latin1', 4, 8) !== 'ftyp') throw badRequest('wrong_type', 'This is not an MP4 file.')
}
