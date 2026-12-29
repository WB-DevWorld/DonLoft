import { randomBytes } from 'node:crypto'
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { withAbout } from '../about.ts'
import { noteActivity } from '../activity.ts'
import { lastAnswer } from '../answers.ts'
import { actorOf, parse, type Deps } from '../app.ts'
import { requireEditor, requireRole, requireSharing } from '../auth.ts'
import type { Queryable } from '../db.ts'
import { member } from '../departments.ts'
import { liveEntry, lockTree } from '../entries.ts'
import { ApiError, badRequest, conflict, notFound } from '../errors.ts'
import { emit } from '../events.ts'
import type { Meter } from '../meter.ts'
import { gavePassword, hashPassword, passwordMatches, rememberCounted, rememberPassword, wasCounted } from '../linkpass.ts'
import { cleanName } from '../names.ts'
import { mediaBase, publicSizes, publishMedia, withdrawMedia } from '../media-addresses.ts'
import { RateLimiter, clientIp, enforce } from '../ratelimit.ts'
import { pageSettings } from '../pages.ts'
import { publicTraffic } from '../traffic.ts'
import { safeSql } from '../safety.ts'
import { refuseSensitive } from '../sensitive.ts'
import { linkReceipts, noteOpening } from '../sent-receipts.ts'
import { outsideVersion, refuseIfTakenDown } from '../takedown.ts'
import { liveVersion, noSize, sendPicture, sendVersion, smallPicture, WIDTH } from './versions.ts'

/**
 * Review links and publications (migrations 0007 and 0052). Owners manage them on a file; anyone
 * with the token can read the one version the link resolves to, without signing in. A file has one
 * public page and any number of review links, each with its own password and download limit.
 */
const Password = z.string().min(6).max(128)
const Limit = z.number().int().min(1).max(100_000)
const Label = z.string().trim().max(80)
/** Live review links on one file. */
const LINKS_PER_FILE = 50
const ReviewBody = z
  .object({
    mode: z.enum(['pinned', 'latest', 'approved']),
    days: z.union([z.literal(1), z.literal(7), z.literal(30)]),
    versionId: z.uuid().optional(),
    comments: z.boolean().default(false),
    /** Ask whoever opens it to approve the file or to ask for changes (answers.ts). */
    answers: z.boolean().default(false),
    /** The owner's own note, such as who the link is for. Visitors never see it. */
    label: Label.optional(),
    password: Password.optional(),
    maxDownloads: Limit.optional(),
  })
  .strict()
/** What can change on a link that is already out. Null removes the password or the limit. */
const ChangeBody = z
  .object({ label: Label.optional(), password: Password.nullable().optional(), maxDownloads: Limit.nullable().optional() })
  .strict()
const UnlockBody = z.object({ password: z.string().min(1).max(128) }).strict()
const PublishBody = z.object({ versionId: z.uuid(), name: z.string().min(1).max(255).optional() }).strict()

export interface LinkRow {
  id: string
  file_id: string
  kind: 'review' | 'public'
  token: string
  mode: 'pinned' | 'latest' | 'approved'
  version_id: string | null
  name: string
  comments: boolean
  answers: boolean
  expires_at: Date | null
  created_at: Date
  label: string | null
  password_hash: string | null
  max_downloads: number | null
  downloads: number
  first_opened_at: Date | string | null
  last_download_at: Date | null
}
const iso = (d: Date | string) => new Date(d).toISOString()
const LINK_COLUMNS = `l.id, l.file_id, l.kind, l.token, l.mode, l.version_id, l.name, l.comments, l.answers, l.expires_at, l.created_at,
  l.label, l.password_hash, l.max_downloads, l.downloads, l.last_download_at, l.first_opened_at`
const LIVE = 'l.revoked_at IS NULL AND (l.expires_at IS NULL OR l.expires_at > now())'
/** The link a file's listing shows, and the one the owner's new shared comments go to, comes first. */
export const FIRST_REVIEW = 'l.comments DESC, l.created_at DESC, l.id'

const toReview = (l: LinkRow) => ({
  id: l.id,
  token: l.token,
  mode: l.mode,
  name: l.name,
  comments: l.comments,
  answers: l.answers,
  expiresAt: iso(l.expires_at!),
  ...(l.version_id ? { versionId: l.version_id } : {}),
  ...(l.label ? { label: l.label } : {}),
  hasPassword: !!l.password_hash,
  downloads: l.downloads,
  ...(l.max_downloads ? { maxDownloads: l.max_downloads } : {}),
})
/** One review link as its owner manages it. */
const toManaged = (l: LinkRow) => ({
  ...toReview(l),
  createdAt: iso(l.created_at),
  ...(l.last_download_at ? { lastDownloadAt: iso(l.last_download_at) } : {}),
})

export async function reviewLinks(q: Queryable, scopeId: string, fileId: string) {
  const r = await q.query<LinkRow>(
    `SELECT ${LINK_COLUMNS} FROM file_link l WHERE l.scope_id = $1 AND l.file_id = $2 AND l.kind = 'review' AND ${LIVE}
     ORDER BY l.created_at DESC, l.id`,
    [scopeId, fileId],
  )
  return r.rows.map(toManaged)
}

/** The live links on these files, for the owner's listing. */
export async function linksFor(q: Queryable, scopeId: string, ids: string[]) {
  const out = new Map<string, { review?: ReturnType<typeof toReview>; reviewRooms?: object[]; publication?: object }>()
  if (!ids.length) return out
  const r = await q.query<LinkRow>(
    `SELECT ${LINK_COLUMNS} FROM file_link l WHERE l.scope_id = $1 AND l.file_id = ANY($2::uuid[]) AND ${LIVE}
     ORDER BY ${FIRST_REVIEW}`,
    [scopeId, ids],
  )
  for (const l of r.rows) {
    const m = out.get(l.file_id) ?? {}
    if (l.kind === 'public') m.publication = { id: l.token, versionId: l.version_id, name: l.name }
    else {
      m.review ??= toReview(l)
      // Every discussion still open, so the owner can answer in each of them.
      if (l.comments) (m.reviewRooms ??= []).push({ token: l.token, versionId: l.version_id })
    }
    out.set(l.file_id, m)
  }
  return out
}

const gone = () => new ApiError(404, 'link_unavailable', 'This link has ended or does not exist.')

async function findLink(q: Queryable, t: string) {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(t)) throw notFound()
  const r = await q.query<LinkRow & { scope_id: string; pass_key: string; current_version_id: string | null }>(
    `SELECT ${LINK_COLUMNS}, l.scope_id, l.pass_key, e.current_version_id FROM file_link l
     JOIN storage_scope s ON s.id = l.scope_id AND s.state = 'active'
     JOIN entry e ON e.scope_id = l.scope_id AND e.id = l.file_id
     WHERE l.token = $1 AND ${LIVE}`,
    [t],
  )
  if (!r.rows[0]) throw gone()
  return r.rows[0]
}

/**
 * Anyone with the token: which version it shows. No owner details are returned. Every way to open a
 * file without signing in goes through here, because this is where the password is checked.
 */
export async function resolveLink(q: Queryable, req: FastifyRequest, t: string) {
  const l = await findLink(q, t)
  if (l.password_hash && !gavePassword(req, l)) throw new ApiError(403, 'password_required', 'This link needs a password.')
  let versionId = l.mode === 'pinned' ? l.version_id : l.current_version_id
  let name = l.name
  if (l.mode === 'approved') {
    const pub = await q.query<{ version_id: string; name: string }>(
      `SELECT version_id, name FROM file_link WHERE scope_id = $1 AND file_id = $2 AND kind = 'public' AND revoked_at IS NULL`,
      [l.scope_id, l.file_id],
    )
    if (!pub.rows[0]) throw gone()
    versionId = pub.rows[0].version_id
    name = pub.rows[0].name
  }
  if (l.mode === 'latest') {
    // A version that is being checked or blocked does not take the place of the one before it.
    const safe = await q.query<{ id: string }>(
      `SELECT v.id FROM file_version v JOIN content c ON c.scope_id = v.scope_id AND c.id = v.content_id
       WHERE v.scope_id = $1 AND v.file_id = $2 AND v.removed_at IS NULL AND ${safeSql('c')} ORDER BY v.sequence DESC LIMIT 1`,
      [l.scope_id, l.file_id],
    )
    versionId = safe.rows[0]?.id ?? versionId
  }
  try {
    const { file, version } = await outsideVersion(q, l.scope_id, l.file_id, versionId!)
    // Labelling ends its links. This holds if one was missed.
    if (file.sensitive) throw gone()
    return { link: l, version, name }
  } catch (e) {
    if (e instanceof ApiError && e.code === 'being_checked') throw e
    throw gone()
  }
}

const PictureQuery = z.object({ width: WIDTH })
const token = () => randomBytes(18).toString('base64url')

export const linkRoutes =
  ({ db, store, config }: Deps, meter: Meter): FastifyPluginAsync =>
  async (app) => {
    type P = { scopeId: string; itemId: string }
    async function ownerFile(q: Queryable, req: { params: P }, actor: ReturnType<typeof actorOf>) {
      await requireEditor(q, actor, req.params.scopeId)
      await lockTree(q, req.params.scopeId)
      const file = await liveEntry(q, req.params.scopeId, req.params.itemId, member(actor, 'editor'))
      if (file.kind !== 'file' || !file.current_version_id) throw badRequest('not_a_file', 'Only files can have links for now.')
      return file
    }
    const secure = config.authMode !== 'dev'
    // Guessing a password: few tries from one address, and a ceiling for one link from everywhere.
    const triesHere = new RateLimiter(db, 'link-password', 10, 10 * 60_000)
    const triesAll = new RateLimiter(db, 'link-password-all', 200, 3600_000)

    const end = (q: Queryable, scopeId: string, fileId: string, kind: string) =>
      q.query(`UPDATE file_link SET revoked_at = now() WHERE scope_id = $1 AND file_id = $2 AND kind = $3 AND revoked_at IS NULL`, [
        scopeId,
        fileId,
        kind,
      ])

    async function addReviewLink(req: FastifyRequest<{ Params: P }>, replace: boolean) {
      const actor = actorOf(req)
      const body = parse(ReviewBody, req.body)
      const { scopeId } = req.params
      // Slow on purpose, so before the tree is locked, and only for someone who may share.
      if (body.password) await db.tx((q) => requireSharing(q, actor, scopeId))
      const password = body.password ? await hashPassword(body.password) : null
      return db.tx(async (q) => {
        await requireSharing(q, actor, scopeId)
        const file = await ownerFile(q, req, actor)
        refuseSensitive(file)
        let versionId: string | null = null
        if (body.mode === 'pinned') {
          versionId = body.versionId ?? file.current_version_id!
          await liveVersion(q, scopeId, file.id, versionId, null)
        }
        await refuseIfTakenDown(q, scopeId, versionId ?? file.current_version_id!)
        if (body.mode === 'approved') {
          const pub = await q.query(`SELECT 1 FROM file_link WHERE scope_id = $1 AND file_id = $2 AND kind = 'public' AND revoked_at IS NULL`, [
            scopeId,
            file.id,
          ])
          if (!pub.rowCount) throw badRequest('not_published', 'Publish a version before creating this link.')
        }
        if (replace) await end(q, scopeId, file.id, 'review')
        else {
          const n = await q.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM file_link l WHERE l.scope_id = $1 AND l.file_id = $2 AND l.kind = 'review' AND ${LIVE}`,
            [scopeId, file.id],
          )
          if (n.rows[0]!.n >= LINKS_PER_FILE)
            throw conflict('too_many_links', `A file can have ${LINKS_PER_FILE} review links at once. End one you no longer need.`)
        }
        const r = await q.query<LinkRow>(
          `INSERT INTO file_link AS l (scope_id, file_id, kind, token, mode, version_id, name, comments, created_by, expires_at,
             label, password_hash, max_downloads, answers)
           VALUES ($1, $2, 'review', $3, $4, $5, $6, $7, $8, now() + make_interval(days => $9::int), $10, $11, $12, $13)
           RETURNING ${LINK_COLUMNS}`,
          [
            scopeId,
            file.id,
            token(),
            body.mode,
            versionId,
            file.display_name,
            body.mode === 'pinned' && body.comments,
            actor.principalId,
            body.days,
            body.label || null,
            password,
            body.maxDownloads ?? null,
            body.answers,
          ],
        )
        await noteActivity(q, scopeId, actor.principalId, 'review.created', file.id, { days: body.days })
        await emit(q, scopeId, 'review.created', file.id, { mode: body.mode, ...(versionId ? { versionId } : {}) })
        return r.rows[0]!
      })
    }

    type L = P & { linkId: string }
    const LINKS = '/scopes/:scopeId/items/:itemId/review-links'
    app.get<{ Params: P }>(LINKS, async (req) => {
      const actor = actorOf(req)
      return db.tx(async (q) => {
        await requireEditor(q, actor, req.params.scopeId)
        const file = await liveEntry(q, req.params.scopeId, req.params.itemId, member(actor, 'editor'))
        return { items: await reviewLinks(q, req.params.scopeId, file.id) }
      })
    })
    // What became of the file's review links, those that ended included.
    app.get<{ Params: P }>('/scopes/:scopeId/items/:itemId/receipts', async (req) => {
      const actor = actorOf(req)
      return db.tx(async (q) => {
        await requireEditor(q, actor, req.params.scopeId, 'read')
        const file = await liveEntry(q, req.params.scopeId, req.params.itemId, member(actor, 'editor'))
        return { items: await linkReceipts(q, req.params.scopeId, file.id) }
      })
    })
    app.post<{ Params: P }>(LINKS, async (req, reply) => reply.code(201).send(toManaged(await addReviewLink(req, false))))

    app.patch<{ Params: L }>(`${LINKS}/:linkId`, async (req) => {
      const actor = actorOf(req)
      const body = parse(ChangeBody, req.body)
      const { scopeId, linkId } = req.params
      if (!z.uuid().safeParse(linkId).success) throw notFound()
      if (body.password) await db.tx((q) => requireSharing(q, actor, scopeId))
      const password = body.password ? await hashPassword(body.password) : null
      return db.tx(async (q) => {
        await requireSharing(q, actor, scopeId)
        const file = await ownerFile(q, req, actor)
        const r = await q.query<LinkRow>(
          `UPDATE file_link l SET
             label = CASE WHEN $4 THEN $5 ELSE l.label END,
             password_hash = CASE WHEN $6 THEN $7 ELSE l.password_hash END,
             pass_key = CASE WHEN $6 THEN gen_random_uuid()::text || gen_random_uuid()::text ELSE l.pass_key END,
             max_downloads = CASE WHEN $8 THEN $9::int ELSE l.max_downloads END
           WHERE l.scope_id = $1 AND l.file_id = $2 AND l.id = $3 AND l.kind = 'review' AND ${LIVE}
           RETURNING ${LINK_COLUMNS}`,
          [
            scopeId,
            file.id,
            linkId,
            body.label !== undefined,
            body.label || null,
            body.password !== undefined,
            password,
            body.maxDownloads !== undefined,
            body.maxDownloads ?? null,
          ],
        )
        if (!r.rows[0]) throw notFound()
        return toManaged(r.rows[0])
      })
    })

    app.delete<{ Params: L }>(`${LINKS}/:linkId`, async (req, reply) => {
      const actor = actorOf(req)
      const { scopeId, linkId } = req.params
      if (!z.uuid().safeParse(linkId).success) throw notFound()
      await db.tx(async (q) => {
        const file = await ownerFile(q, req, actor)
        const was = await q.query(
          `UPDATE file_link SET revoked_at = now() WHERE scope_id = $1 AND file_id = $2 AND id = $3 AND kind = 'review' AND revoked_at IS NULL`,
          [scopeId, file.id, linkId],
        )
        if (!was.rowCount) return
        await emit(q, scopeId, 'review.ended', file.id)
        await noteActivity(q, scopeId, actor.principalId, 'review.ended', file.id)
      })
      return reply.code(204).send()
    })

    // The older form: one link in place of all the file's review links, and ending them all.
    app.put<{ Params: P }>('/scopes/:scopeId/items/:itemId/review-link', async (req) => toReview(await addReviewLink(req, true)))

    app.delete<{ Params: P }>('/scopes/:scopeId/items/:itemId/review-link', async (req, reply) => {
      const actor = actorOf(req)
      await db.tx(async (q) => {
        const file = await ownerFile(q, req, actor)
        const was = await end(q, req.params.scopeId, file.id, 'review')
        if (was.rowCount) await emit(q, req.params.scopeId, 'review.ended', file.id)
        await noteActivity(q, req.params.scopeId, actor.principalId, 'review.ended', file.id)
      })
      return reply.code(204).send()
    })

    // Publish one version as the file's public page. Republishing keeps the page's address.
    app.put<{ Params: P }>('/scopes/:scopeId/items/:itemId/publication', async (req) => {
      const actor = actorOf(req)
      const body = parse(PublishBody, req.body)
      return db.tx(async (q) => {
        await requireSharing(q, actor, req.params.scopeId)
        const file = await ownerFile(q, req, actor)
        const { scopeId } = req.params
        refuseSensitive(file)
        await liveVersion(q, scopeId, file.id, body.versionId, null)
        await refuseIfTakenDown(q, scopeId, body.versionId)
        const name = cleanName(body.name ?? file.display_name).display
        const old = await q.query<{ token: string }>(
          `SELECT token FROM file_link WHERE scope_id = $1 AND file_id = $2 AND kind = 'public' AND revoked_at IS NULL FOR UPDATE`,
          [scopeId, file.id],
        )
        if (old.rows[0])
          await q.query(
            `UPDATE file_link SET version_id = $3, name = $4 WHERE scope_id = $1 AND file_id = $2 AND kind = 'public' AND revoked_at IS NULL`,
            [scopeId, file.id, body.versionId, name],
          )
        else
          await q.query(
            `INSERT INTO file_link (scope_id, file_id, kind, token, mode, version_id, name, created_by)
             VALUES ($1, $2, 'public', $3, 'pinned', $4, $5, $6)`,
            [scopeId, file.id, token(), body.versionId, name, actor.principalId],
          )
        // Published photos get public sizes with fresh addresses; the old ones are withdrawn.
        await publishMedia(q, store, scopeId, file.id, body.versionId)
        await noteActivity(q, scopeId, actor.principalId, 'page.published', file.id)
        await emit(q, scopeId, 'page.published', file.id, { versionId: body.versionId })
        const sizes = (await publicSizes(q, mediaBase(), scopeId, [file.id])).get(file.id)
        return { ...(await linksFor(q, scopeId, [file.id])).get(file.id)!.publication, ...(sizes ? { sizes } : {}) }
      })
    })

    app.delete<{ Params: P }>('/scopes/:scopeId/items/:itemId/publication', async (req, reply) => {
      const actor = actorOf(req)
      await db.tx(async (q) => {
        const file = await ownerFile(q, req, actor)
        const was = await end(q, req.params.scopeId, file.id, 'public')
        if (was.rowCount) await emit(q, req.params.scopeId, 'page.withdrawn', file.id)
        await withdrawMedia(q, req.params.scopeId, [file.id])
        await noteActivity(q, req.params.scopeId, actor.principalId, 'page.withdrawn', file.id)
        // A review link that follows the publication ends with it.
        const review = await q.query(
          `UPDATE file_link SET revoked_at = now() WHERE scope_id = $1 AND file_id = $2 AND kind = 'review' AND mode = 'approved' AND revoked_at IS NULL`,
          [req.params.scopeId, file.id],
        )
        if (review.rowCount) await emit(q, req.params.scopeId, 'review.ended', file.id)
      })
      return reply.code(204).send()
    })

    /** Refuse a visitor when the link's downloads are used up, unless theirs is one of them. */
    const usedUp = () => new ApiError(403, 'download_limit', 'This link has reached its download limit.')

    /** Count one download, once an hour for the same browser and version. */
    async function countDownload(req: FastifyRequest, reply: FastifyReply, l: Awaited<ReturnType<typeof findLink>>, versionId: string) {
      if (l.kind !== 'review' || wasCounted(req, l, versionId)) return
      const full = l.max_downloads !== null && l.downloads >= l.max_downloads
      if (req.method === 'HEAD') {
        if (full) throw usedUp()
        return
      }
      // The check is in the write, so visitors arriving together cannot pass the limit.
      const r = await db.query(
        `UPDATE file_link SET downloads = downloads + 1, last_download_at = now(), first_download_at = coalesce(first_download_at, now())
         WHERE scope_id = $1 AND id = $2 AND (max_downloads IS NULL OR downloads < max_downloads)`,
        [l.scope_id, l.id],
      )
      if (!r.rowCount) throw usedUp()
      rememberCounted(reply, l, versionId, secure)
    }

    app.post<{ Params: { token: string } }>('/links/:token/unlock', async (req, reply) => {
      const { password } = parse(UnlockBody, req.body)
      const l = await findLink(db, req.params.token)
      if (l.password_hash) {
        await enforce(triesHere, `${l.id}:${clientIp(req, config.clientIpHeader)}`)
        await enforce(triesAll, l.id)
        if (!(await passwordMatches(password, l.password_hash))) throw new ApiError(403, 'password_wrong', 'That password is not right.')
        rememberPassword(reply, l, secure)
      }
      return reply.code(204).send()
    })

    app.get<{ Params: { token: string } }>('/links/:token', async (req, reply) => {
      const { link, version, name } = await resolveLink(db, req, req.params.token)
      const limited = link.max_downloads !== null
      const spent = limited && link.downloads >= link.max_downloads! && !wasCounted(req, link, version.id)
      // Someone who read the file earlier can still come back to answer. Its contents stay closed.
      if (spent && !link.answers) throw usedUp()
      // Also what the weekly totals count by (src/weeks.ts). Never who.
      if (link.kind === 'review')
        await noteOpening(db, req, reply, secure, { table: 'file_link', scopeId: link.scope_id, id: link.id, pass: link })
      const answered = link.answers ? await lastAnswer(db, link.scope_id, link.id, version.id) : undefined
      // A public page shows its photo from the public sizes, never from the original.
      const sizes =
        link.kind === 'public' && link.version_id === version.id
          ? (await publicSizes(db, mediaBase(), link.scope_id, [link.file_id])).get(link.file_id)
          : undefined
      const page = link.kind === 'public' ? await pageSettings(db, link.token) : null
      if (page && req.method !== 'HEAD') meter.view({ token: link.token, scopeId: link.scope_id, embed: false })
      return {
        kind: link.kind,
        ...(sizes ? { sizes } : {}),
        mode: link.mode,
        name,
        comments: link.comments,
        ...(limited ? { limited } : {}),
        ...(spent ? { spent } : {}),
        ...(link.answers ? { answers: true } : {}),
        ...(answered ? { answered } : {}),
        ...(page?.title ? { title: page.title } : {}),
        ...(page?.description ? { description: page.description } : {}),
        ...(page?.alt ? { alt: page.alt } : {}),
        ...(link.expires_at ? { expiresAt: iso(link.expires_at) } : {}),
        version: {
          id: version.id,
          bytes: Number(version.byte_length),
          mediaType: version.media_type,
          createdAt: iso(version.created_at),
          ...withAbout(version.about),
        },
      }
    })

    // Pass ?version= with the version that was shown: a link that has moved on since answers 409
    // instead of sending another version's bytes under the first one's details.
    app.get<{ Params: { token: string }; Querystring: { version?: string; width?: string } }>('/links/:token/content', async (req, reply) => {
      const { link, version, name } = await resolveLink(db, req, req.params.token)
      if (req.query.version !== undefined && req.query.version !== version.id)
        throw conflict('version_changed', 'This link now shows a newer version. Open it again.')
      const { width } = parse(PictureQuery, req.query)
      // A small picture is not a download, so a link that counts them for a limit gives none.
      if (width && link.max_downloads !== null) throw noSize()
      await publicTraffic(db, config, link.scope_id)
      if (width)
        return sendPicture(req, reply, store, await smallPicture(db, link.scope_id, version.id, width), { scopeId: link.scope_id, kind: 'links' })
      await countDownload(req, reply, link, version.id)
      return sendVersion(req, reply, store, version, name, { scopeId: link.scope_id, kind: 'links' })
    })
  }
