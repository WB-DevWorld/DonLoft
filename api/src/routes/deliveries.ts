import { randomBytes } from 'node:crypto'
import { Readable } from 'node:stream'
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { withAbout } from '../about.ts'
import { noteActivity } from '../activity.ts'
import { actorOf, parse, type Deps } from '../app.ts'
import { requireEditor, requireSharing, type Actor } from '../auth.ts'
import type { Queryable } from '../db.ts'
import {
  DELIVERY_COLUMNS,
  DELIVERY_LIVE,
  findDelivery,
  passable,
  resolveDelivery,
  resolveDeliveryFile,
  type DeliveredFile,
  type DeliveryRow,
} from '../deliveries.ts'
import { dropFromDeliveries } from '../delivery-ends.ts'
import { itemInDepartment, member } from '../departments.ts'
import { liveEntry, lockTree } from '../entries.ts'
import { ApiError, badRequest, conflict, notFound } from '../errors.ts'
import { once } from '../idempotency.ts'
import { hashPassword, passwordMatches, rememberCounted, rememberPassword, wasCounted } from '../linkpass.ts'
import { attachment } from '../media.ts'
import { RateLimiter, clientIp, enforce } from '../ratelimit.ts'
import { refuseSensitive } from '../sensitive.ts'
import { deliveryAnswers, deliveryReceipt, noteOpening } from '../sent-receipts.ts'
import { readObject } from '../storage.ts'
import { blockedIn, refuseIfTakenDown, refuseTarget, type Blocked } from '../takedown.ts'
import { publicTraffic } from '../traffic.ts'
import { zip, zipSize } from '../zip.ts'
import { liveVersion, noSize, sendPicture, sendVersion, smallPicture, WIDTH } from './versions.ts'

/** Sending several files or a folder in one link, and opening it without an account (docs/35-deliveries.md). */
/** Files in one delivery, and live deliveries of one workspace. */
export const DELIVERY_FILES = 200
const LIVE_DELIVERIES = 1000

const Title = z.string().trim().min(1).max(80)
const Message = z.string().trim().max(1000)
const Password = z.string().min(6).max(128)
const Limit = z.number().int().min(1).max(100_000)
const Days = z.union([z.literal(1), z.literal(7), z.literal(30)])
const SendBody = z
  .object({
    /** Files and folders. A folder means what is in it now. `versionId` sends an earlier version of a file. */
    items: z.array(z.object({ itemId: z.uuid(), versionId: z.uuid().optional() }).strict()).min(1).max(DELIVERY_FILES),
    days: Days,
    title: Title.optional(),
    message: Message.optional(),
    password: Password.optional(),
    maxDownloads: Limit.optional(),
    /** Ask whoever opens it to approve what was sent, or to ask for changes (answers.ts). */
    answers: z.boolean().optional(),
  })
  .strict()
const ChangeBody = z
  .object({
    title: Title.optional(),
    /** Empty removes it. */
    message: Message.optional(),
    /** Null removes the password or the limit. */
    password: Password.nullable().optional(),
    maxDownloads: Limit.nullable().optional(),
    /** Ends this many days from now. */
    days: Days.optional(),
  })
  .strict()
const UnlockBody = z.object({ password: z.string().min(1).max(128) }).strict()
const ListQuery = z.object({
  state: z.enum(['live', 'all']).default('live'),
  /** Only those that hold this file now. */
  itemId: z.uuid().optional(),
  after: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
})
const FileQuery = z.object({ width: WIDTH })
/** A visitor who takes the files one by one, over a day, counts once. */
const COUNTED_SECONDS = 86_400

const iso = (d: Date | string) => new Date(d).toISOString()

interface Chosen {
  fileId: string
  versionId: string
  name: string
  folder: string
}
type LeftOut = { name: string; reason: 'sensitive' | 'being_checked' | 'blocked' }

/**
 * The files to send, each with the version that is fixed now. One thing chosen alone that cannot be sent is
 * refused. Among several, or inside a folder, it is left out and named in the answer, so that the sender
 * knows which.
 */
async function choose(q: Queryable, actor: Actor, scopeId: string, items: { itemId: string; versionId?: string }[]) {
  const files = new Map<string, Chosen>()
  const leftOut: LeftOut[] = []
  const take = async (fileId: string, versionId: string, folder: string) => {
    const { file, version } = await liveVersion(q, scopeId, fileId, versionId, member(actor, 'editor'))
    refuseSensitive(file)
    await refuseIfTakenDown(q, scopeId, version.id)
    if (!files.has(file.id)) files.set(file.id, { fileId: file.id, versionId: version.id, name: file.display_name, folder })
  }
  /** Run it, or note why this one stays behind. */
  const orLeaveOut = async (name: string, run: () => unknown) => {
    try {
      await run()
      return true
    } catch (x) {
      const reason = x instanceof ApiError && LEFT_OUT[x.code]
      if (!reason) throw x
      leftOut.push({ name, reason })
      return false
    }
  }
  const several = items.length > 1
  const tooMany = () => badRequest('too_many_files', `One link can hold ${DELIVERY_FILES} files. Send fewer, or send them in parts.`)
  for (const { itemId, versionId } of items) {
    const e = await liveEntry(q, scopeId, itemId, member(actor, 'editor'))
    if (e.kind === 'file') {
      if (!e.current_version_id) throw notFound()
      const one = () => take(e.id, versionId ?? e.current_version_id!, '')
      if (several) await orLeaveOut(e.display_name, one)
      else await one()
      if (files.size > DELIVERY_FILES) throw tooMany()
      continue
    }
    if (versionId) throw badRequest('not_a_file', 'Only a file has versions.')
    if (!several) refuseSensitive(e)
    else if (!(await orLeaveOut(e.display_name, () => refuseSensitive(e)))) continue
    const inside = await q.query<{ id: string; current_version_id: string; display_name: string; folder: string }>(
      `WITH RECURSIVE down AS (
         SELECT id, kind, current_version_id, display_name, ''::text AS folder, display_name::text AS path FROM entry WHERE scope_id = $1 AND id = $2
         UNION ALL
         SELECT c.id, c.kind, c.current_version_id, c.display_name, down.path, down.path || '/' || c.display_name
         FROM entry c JOIN down ON c.scope_id = $1 AND c.parent_id = down.id AND down.kind = 'folder' WHERE c.state = 'active'
       ) SELECT id, current_version_id, display_name, folder FROM down
       WHERE kind = 'file' AND current_version_id IS NOT NULL ORDER BY folder, display_name, id LIMIT $3`,
      [scopeId, e.id, DELIVERY_FILES + 1],
    )
    if (inside.rows.length > DELIVERY_FILES) throw tooMany()
    for (const f of inside.rows) await orLeaveOut(f.display_name, () => take(f.id, f.current_version_id, f.folder))
    if (files.size > DELIVERY_FILES) throw tooMany()
  }
  if (!files.size)
    throw badRequest('nothing_to_send', leftOut.length ? 'None of these files can be sent in a link.' : several ? 'There are no files in what you chose.' : 'This folder has no files yet.')
  return { files: apart([...files.values()]), leftOut }
}
const LEFT_OUT: Record<string, LeftOut['reason'] | undefined> = {
  sensitive_item: 'sensitive',
  being_checked: 'being_checked',
  file_blocked: 'blocked',
  taken_down: 'blocked',
}

/** Files from different folders can have the same name. In a ZIP each needs its own: (1), (2)… */
function apart(files: Chosen[]) {
  const taken = new Set<string>()
  const path = (f: Chosen, name: string) => (f.folder ? f.folder + '/' : '') + name
  for (const f of files) {
    const parts = f.folder.split('/')
    parts.forEach((_, i) => taken.add(parts.slice(0, i + 1).join('/').toLowerCase()))
  }
  return files.map((f) => {
    const dot = f.name.lastIndexOf('.')
    const [base, ext] = dot > 0 ? [f.name.slice(0, dot), f.name.slice(dot)] : [f.name, '']
    let name = f.name
    for (let i = 1; taken.has(path(f, name).toLowerCase()); i++) name = `${base} (${i})${ext}`
    taken.add(path(f, name).toLowerCase())
    return { ...f, name }
  })
}

interface SummaryRow extends DeliveryRow {
  files: number
  bytes: number
  by_name: string | null
  last_answer: 'approved' | 'changes' | null
}
/** One delivery as its workspace sees it, with how many files are still in it. */
const SUMMARY = `SELECT ${DELIVERY_COLUMNS}, p.display_name AS by_name, x.files, x.bytes,
    (SELECT a.answer FROM delivery_answer a WHERE a.scope_id = d.scope_id AND a.delivery_id = d.id ORDER BY a.created_at DESC, a.id LIMIT 1) AS last_answer FROM delivery d JOIN principal p ON p.id = d.created_by
  CROSS JOIN LATERAL (SELECT count(*)::int AS files, coalesce(sum(c.byte_length), 0)::bigint AS bytes FROM delivery_item i
    JOIN file_version v ON v.scope_id = i.scope_id AND v.id = i.version_id JOIN content c ON c.scope_id = v.scope_id AND c.id = v.content_id
    WHERE i.scope_id = d.scope_id AND i.delivery_id = d.id AND i.removed_at IS NULL) x`
/** Someone who is not in the department of one of the files does not see the delivery ($2 is the person). */
const SEEN = `NOT EXISTS (SELECT 1 FROM delivery_item i WHERE i.scope_id = d.scope_id AND i.delivery_id = d.id
  AND NOT ${itemInDepartment('i.scope_id', 'i.file_id', '$2')})`

const toSummary = (d: SummaryRow, blocked?: Blocked) => {
  const state = d.revoked_at ? 'ended' : new Date(d.expires_at).getTime() <= Date.now() ? 'expired' : 'live'
  return {
    id: d.id,
    state,
    ...(state === 'live' ? { token: d.token } : {}),
    title: d.title,
    ...(d.message ? { message: d.message } : {}),
    by: { id: d.created_by, name: d.by_name ?? '' },
    createdAt: iso(d.created_at),
    expiresAt: iso(d.expires_at),
    ...(d.revoked_at ? { endedAt: iso(d.revoked_at) } : {}),
    hasPassword: !!d.password_hash,
    answers: d.answers,
    ...(d.last_answer ? { lastAnswer: d.last_answer } : {}),
    downloads: d.downloads,
    ...(d.max_downloads ? { maxDownloads: d.max_downloads } : {}),
    ...(d.last_download_at ? { lastDownloadAt: iso(d.last_download_at) } : {}),
    fileCount: d.files,
    bytes: Number(d.bytes),
    ...(blocked ? { takenDown: blocked } : {}),
  }
}

export const deliveryRoutes =
  ({ db, store, config }: Deps): FastifyPluginAsync =>
  async (app) => {
    type S = { scopeId: string }
    type D = S & { deliveryId: string }
    const secure = config.authMode !== 'dev'

    async function load(q: Queryable, actor: Actor, { scopeId, deliveryId }: D) {
      if (!z.uuid().safeParse(deliveryId).success) throw notFound()
      const r = await q.query<SummaryRow>(`${SUMMARY} WHERE d.scope_id = $1 AND d.id = $3 AND ${SEEN}`, [scopeId, actor.principalId, deliveryId])
      if (!r.rows[0]) throw notFound()
      const blocked = await blockedIn(q, scopeId, 'delivery', [deliveryId])
      const files = await q.query<{ file_id: string; version_id: string; name: string; folder: string; media_type: string; byte_length: number; removed_at: Date | null }>(
        `SELECT i.file_id, i.version_id, i.name, i.folder, c.media_type, c.byte_length, i.removed_at FROM delivery_item i
         JOIN file_version v ON v.scope_id = i.scope_id AND v.id = i.version_id JOIN content c ON c.scope_id = v.scope_id AND c.id = v.content_id
         WHERE i.scope_id = $1 AND i.delivery_id = $2 ORDER BY i.position`,
        [scopeId, deliveryId],
      )
      return {
        ...toSummary(r.rows[0], blocked.get(deliveryId)),
        files: files.rows.map((f) => ({
          itemId: f.file_id,
          versionId: f.version_id,
          name: f.name,
          folder: f.folder,
          bytes: Number(f.byte_length),
          mediaType: f.media_type,
          ...(f.removed_at ? { removedAt: iso(f.removed_at) } : {}),
        })),
      }
    }

    /** For a change: only someone who may edit every file that is still in it. */
    async function loadToChange(q: Queryable, actor: Actor, at: D) {
      const d = await load(q, actor, at)
      for (const f of d.files) if (!f.removedAt) await liveEntry(q, at.scopeId, f.itemId, member(actor, 'editor'))
      return d
    }

    const ALL = '/scopes/:scopeId/deliveries'
    app.get<{ Params: S }>(ALL, async (req) => {
      const actor = actorOf(req)
      const p = parse(ListQuery, req.query)
      const { scopeId } = req.params
      return db.tx(async (q) => {
        await requireEditor(q, actor, scopeId, 'read')
        const r = await q.query<SummaryRow>(
          `${SUMMARY} WHERE d.scope_id = $1 AND ${SEEN} ${p.state === 'live' ? `AND ${DELIVERY_LIVE}` : ''}
             AND ($5::uuid IS NULL OR EXISTS (SELECT 1 FROM delivery_item i WHERE i.scope_id = d.scope_id AND i.delivery_id = d.id AND i.file_id = $5 AND i.removed_at IS NULL))
             AND ($3::uuid IS NULL OR (d.created_at, d.id) < (SELECT a.created_at, a.id FROM delivery a WHERE a.scope_id = $1 AND a.id = $3))
           ORDER BY d.created_at DESC, d.id DESC LIMIT $4`,
          [scopeId, actor.principalId, p.after ?? null, p.limit + 1, p.itemId ?? null],
        )
        const rows = r.rows.slice(0, p.limit)
        const blocked = await blockedIn(q, scopeId, 'delivery', rows.map((d) => d.id))
        return { items: rows.map((d) => toSummary(d, blocked.get(d.id))), ...(r.rows.length > p.limit ? { nextAfter: rows.at(-1)!.id } : {}) }
      })
    })

    app.get<{ Params: D }>(`${ALL}/:deliveryId`, async (req) => {
      const actor = actorOf(req)
      return db.tx(async (q) => {
        await requireEditor(q, actor, req.params.scopeId, 'read')
        return load(q, actor, req.params)
      })
    })

    app.get<{ Params: D }>(`${ALL}/:deliveryId/receipt`, async (req) => {
      const actor = actorOf(req)
      return db.tx(async (q) => {
        await requireEditor(q, actor, req.params.scopeId, 'read')
        const d = await load(q, actor, req.params)
        const r = await deliveryReceipt(q, req.params.scopeId, d.id)
        return {
          deliveryId: d.id,
          title: d.title,
          sentAt: d.createdAt,
          by: d.by,
          ...r.ends,
          asksForApproval: r.asksForApproval,
          ...r.counts,
          files: d.files.map((f) => ({ ...f, ...r.digests.get(f.versionId)! })),
          answers: r.answers,
        }
      })
    })

    app.post<{ Params: S }>(ALL, async (req, reply) => {
      const actor = actorOf(req)
      const { password, ...body } = parse(SendBody, req.body)
      const { scopeId } = req.params
      // Slow on purpose, so before the tree is locked, and only for someone who may share.
      if (password) await db.tx((q) => requireSharing(q, actor, scopeId))
      const hash = password ? await hashPassword(password) : null
      const out = await db.tx(async (q) => {
        await requireSharing(q, actor, scopeId)
        // The receipt keeps a digest of the request, which must not help to guess the password.
        return once(q, actor, scopeId, 'delivery.send', req.headers['idempotency-key'], { ...body, password: !!password }, async () => {
          await lockTree(q, scopeId)
          const live = await q.query<{ n: number }>(`SELECT count(*)::int AS n FROM delivery d WHERE d.scope_id = $1 AND ${DELIVERY_LIVE}`, [scopeId])
          if (live.rows[0]!.n >= LIVE_DELIVERIES)
            throw conflict('too_many_links', `A workspace can have ${LIVE_DELIVERIES} of these links at once. End one you no longer need.`)
          const { files, leftOut } = await choose(q, actor, scopeId, body.items)
          const title = body.title ?? (await defaultTitle(q, scopeId, body.items))
          const d = await q.query<{ id: string }>(
            `INSERT INTO delivery (scope_id, token, title, message, password_hash, max_downloads, created_by, expires_at, answers)
             VALUES ($1, $2, $3, $4, $5, $6, $7, now() + make_interval(days => $8::int), $9) RETURNING id`,
            [scopeId, randomBytes(18).toString('base64url'), title, body.message || null, hash, body.maxDownloads ?? null, actor.principalId, body.days, body.answers ?? false],
          )
          const deliveryId = d.rows[0]!.id
          await q.query(
            `INSERT INTO delivery_item (scope_id, delivery_id, position, file_id, version_id, name, folder)
             SELECT $1, $2, n - 1, f, v, name, folder FROM unnest($3::uuid[], $4::uuid[], $5::text[], $6::text[]) WITH ORDINALITY x (f, v, name, folder, n)`,
            [scopeId, deliveryId, files.map((f) => f.fileId), files.map((f) => f.versionId), files.map((f) => f.name), files.map((f) => f.folder)],
          )
          await noteActivity(q, scopeId, actor.principalId, 'delivery.sent', files.length === 1 ? files[0]!.fileId : null, { days: body.days, files: files.length }, title)
          return { status: 201, body: { ...(await load(q, actor, { scopeId, deliveryId })), leftOut } }
        })
      })
      return reply.code(out.status).send(out.body)
    })

    app.patch<{ Params: D }>(`${ALL}/:deliveryId`, async (req) => {
      const actor = actorOf(req)
      const body = parse(ChangeBody, req.body)
      const { scopeId, deliveryId } = req.params
      if (body.password) await db.tx((q) => requireSharing(q, actor, scopeId))
      const hash = body.password ? await hashPassword(body.password) : null
      return db.tx(async (q) => {
        await requireSharing(q, actor, scopeId)
        await lockTree(q, scopeId)
        await loadToChange(q, actor, req.params)
        await refuseTarget(q, scopeId, 'delivery', deliveryId)
        const r = await q.query(
          `UPDATE delivery d SET
             title = coalesce($3, d.title),
             message = CASE WHEN $4 THEN $5 ELSE d.message END,
             password_hash = CASE WHEN $6 THEN $7 ELSE d.password_hash END,
             pass_key = CASE WHEN $6 THEN gen_random_uuid()::text || gen_random_uuid()::text ELSE d.pass_key END,
             max_downloads = CASE WHEN $8 THEN $9::int ELSE d.max_downloads END,
             expires_at = CASE WHEN $10::int IS NULL THEN d.expires_at ELSE now() + make_interval(days => $10::int) END
           WHERE d.scope_id = $1 AND d.id = $2 AND ${DELIVERY_LIVE}`,
          [
            scopeId,
            deliveryId,
            body.title ?? null,
            body.message !== undefined,
            body.message || null,
            body.password !== undefined,
            hash,
            body.maxDownloads !== undefined,
            body.maxDownloads ?? null,
            body.days ?? null,
          ],
        )
        if (!r.rowCount) throw conflict('link_ended', 'This link has ended. Send the files again.')
        return load(q, actor, req.params)
      })
    })

    // Taking files back needs less than sending them: an editor whose team no longer lets them share can.
    app.delete<{ Params: D }>(`${ALL}/:deliveryId`, async (req, reply) => {
      const actor = actorOf(req)
      const { scopeId, deliveryId } = req.params
      await db.tx(async (q) => {
        await requireEditor(q, actor, scopeId)
        await lockTree(q, scopeId)
        const d = await loadToChange(q, actor, req.params)
        const was = await q.query('UPDATE delivery SET revoked_at = now() WHERE scope_id = $1 AND id = $2 AND revoked_at IS NULL', [scopeId, deliveryId])
        if (was.rowCount) await noteActivity(q, scopeId, actor.principalId, 'delivery.ended', null, {}, d.title)
      })
      return reply.code(204).send()
    })

    // One file leaves every delivery it is in, as part of making it private.
    app.delete<{ Params: S & { itemId: string } }>('/scopes/:scopeId/items/:itemId/deliveries', async (req, reply) => {
      const actor = actorOf(req)
      const { scopeId, itemId } = req.params
      await db.tx(async (q) => {
        await requireEditor(q, actor, scopeId)
        await lockTree(q, scopeId)
        const e = await liveEntry(q, scopeId, itemId, member(actor, 'editor'))
        if (e.kind !== 'file') throw notFound()
        await dropFromDeliveries(q, scopeId, [e.id])
      })
      return reply.code(204).send()
    })

    // From here on: anyone with the link.
    const triesHere = new RateLimiter(db, 'delivery-password', 10, 10 * 60_000)
    const triesAll = new RateLimiter(db, 'delivery-password-all', 200, 3600_000)
    type T = { token: string }

    const usedUp = () => new ApiError(403, 'download_limit', 'This link has reached its download limit.')
    const full = (d: DeliveryRow) => d.max_downloads !== null && d.downloads >= d.max_downloads
    async function countDownload(req: FastifyRequest, reply: FastifyReply, d: DeliveryRow) {
      if (wasCounted(req, passable(d), 'delivery')) return
      if (req.method === 'HEAD') {
        if (full(d)) throw usedUp()
        return
      }
      // The check is in the write, so visitors arriving together cannot pass the limit.
      const r = await db.query(
        `UPDATE delivery SET downloads = downloads + 1, last_download_at = now(), first_download_at = coalesce(first_download_at, now())
         WHERE scope_id = $1 AND id = $2 AND (max_downloads IS NULL OR downloads < max_downloads)`,
        [d.scope_id, d.id],
      )
      if (!r.rowCount) throw usedUp()
      rememberCounted(reply, passable(d), 'delivery', secure, COUNTED_SECONDS)
    }

    app.post<{ Params: T }>('/links/delivery/:token/unlock', async (req, reply) => {
      const { password } = parse(UnlockBody, req.body)
      const d = await findDelivery(db, req.params.token)
      if (d.password_hash) {
        await enforce(triesHere, `${d.id}:${clientIp(req, config.clientIpHeader)}`)
        await enforce(triesAll, d.id)
        if (!(await passwordMatches(password, d.password_hash))) throw new ApiError(403, 'password_wrong', 'That password is not right.')
        rememberPassword(reply, passable(d), secure)
      }
      return reply.code(204).send()
    })

    app.get<{ Params: T }>('/links/delivery/:token', async (req, reply) => {
      const { delivery: d, files } = await resolveDelivery(db, req, req.params.token)
      const spent = full(d) && !wasCounted(req, passable(d), 'delivery')
      // Someone who took the files earlier can still come back to answer. The files stay closed.
      if (spent && !d.answers) throw usedUp()
      const [answered] = d.answers ? await deliveryAnswers(db, d.scope_id, d.id) : []
      await noteOpening(db, req, reply, secure, { table: 'delivery', scopeId: d.scope_id, id: d.id, pass: passable(d) })
      const plan = await db.query('SELECT 1 FROM quota q JOIN plan p ON p.id = q.plan_id WHERE q.scope_id = $1 AND p.hide_invitation', [d.scope_id])
      return {
        title: d.title,
        ...(d.message ? { message: d.message } : {}),
        // Whether the page ends with "Send your own files like this" (migration 0078).
        invitation: !plan.rowCount,
        sentAt: iso(d.created_at),
        expiresAt: iso(d.expires_at),
        ...(d.max_downloads !== null ? { limited: true } : {}),
        ...(spent ? { spent: true } : {}),
        ...(d.answers ? { answers: true } : {}),
        // Not the note, which is for the sender.
        ...(answered ? { answered: { answer: answered.answer, name: answered.name, createdAt: answered.createdAt } } : {}),
        zipBytes: zipSize(toZip(files)),
        files: files.map(({ item, version }) => ({
          versionId: version.id,
          name: item.name,
          folder: item.folder,
          bytes: Number(version.byte_length),
          mediaType: version.media_type,
          createdAt: iso(version.created_at),
          ...withAbout(version.about),
        })),
      }
    })

    app.get<{ Params: T & { versionId: string } }>('/links/delivery/:token/files/:versionId', async (req, reply) => {
      const { width } = parse(FileQuery, req.query)
      const { delivery: d, file } = await resolveDeliveryFile(db, req, req.params.token, req.params.versionId)
      // A small picture is not a download, so a link that counts them for a limit gives none.
      if (width && d.max_downloads !== null) throw noSize()
      await publicTraffic(db, config, d.scope_id)
      const usage = { scopeId: d.scope_id, kind: 'links' as const }
      if (width) return sendPicture(req, reply, store, await smallPicture(db, d.scope_id, file.version.id, width), usage)
      await countDownload(req, reply, d)
      return sendVersion(req, reply, store, file.version, file.item.name, usage)
    })

    app.get<{ Params: T }>('/links/delivery/:token/zip', async (req, reply) => {
      const { token } = req.params
      const { delivery: d, files } = await resolveDelivery(db, req, token)
      await publicTraffic(db, config, d.scope_id)
      await countDownload(req, reply, d)
      const parts = toZip(files)
      const size = zipSize(parts)
      reply.header('Content-Type', 'application/zip')
      reply.header('Content-Disposition', attachment(zipName(d.title)))
      reply.header('Content-Length', String(size))
      req.transfer = { scopeId: d.scope_id, kind: 'links', bytes: size }
      if (req.method === 'HEAD') return reply.send()
      // Each file is looked up again when its turn comes: a link that ends stops the ZIP there.
      const open = async (i: number) => {
        const { file } = await resolveDeliveryFile(db, req, token, files[i]!.version.id)
        return readObject(store, file.version)
      }
      return reply.send(Readable.from(zip(parts, open), { objectMode: false }))
    })
  }

const toZip = (files: DeliveredFile[]) =>
  files.map(({ item, version }) => ({
    path: (item.folder ? item.folder + '/' : '') + item.name,
    bytes: Number(version.byte_length),
    modified: new Date(version.created_at),
  }))
const zipName = (title: string) => title.replace(/[/\\\u0000-\u001f\u007f]/g, '-') + '.zip'

/** What it is called when the sender says nothing: the one thing sent, or the first and how many more. */
async function defaultTitle(q: Queryable, scopeId: string, items: { itemId: string }[]) {
  const r = await q.query<{ display_name: string }>('SELECT display_name FROM entry WHERE scope_id = $1 AND id = $2', [scopeId, items[0]!.itemId])
  const first = r.rows[0]!.display_name
  if (items.length === 1) return first
  const rest = ` and ${items.length - 1} more`
  return first.slice(0, 255 - rest.length) + rest
}
