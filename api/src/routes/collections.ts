import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { withAbout } from '../about.ts'
import { noteActivity } from '../activity.ts'
import { actorOf, parse, type Deps } from '../app.ts'
import { requireEditor, requireRole, requireSharing, type Actor } from '../auth.ts'
import type { Queryable } from '../db.ts'
import { inDepartment, itemInDepartment, member, roleForItem } from '../departments.ts'
import { liveEntry, lockTree, requireFolder } from '../entries.ts'
import { queueReceived } from '../email.ts'
import { ApiError, badRequest, notFound } from '../errors.ts'
import { emit } from '../events.ts'
import { inspect, REFUSED } from '../filetype.ts'
import { mediaTypeFor } from '../media.ts'
import { once } from '../idempotency.ts'
import type { Meter } from '../meter.ts'
import { cleanName } from '../names.ts'
import { commit, reserve } from '../quota.ts'
import { RateLimiter, clientIp, enforce } from '../ratelimit.ts'
import { publicTraffic } from '../traffic.ts'
import { chooseStore } from '../store-rules.ts'
import { saveContent } from '../safety.ts'
import { checkUploadSize } from '../usage.ts'
import { refuseSensitive } from '../sensitive.ts'
import { blockedIn, outsideVersion, refuseIfTakenDown, refuseTarget, targetTakenDown, type Blocked } from '../takedown.ts'
import { liveVersion, sendPicture, sendVersion, smallPicture, WIDTH } from './versions.ts'

/**
 * Collections (a published set of pinned versions, read through a gallery token) and file
 * requests (anyone with the drop token adds files to one folder). Migration 0008.
 */
const Pin = z.object({ itemId: z.uuid(), versionId: z.uuid(), name: z.string().min(1).max(255) }).strict()
const Edition = z
  .object({
    title: z.string().trim().min(1).max(80),
    description: z.string().trim().max(420).default(''),
    pins: z.array(Pin).max(200),
  })
  .strict()
const CollectionBody = z.object({ draft: Edition.nullable().optional(), published: Edition.nullable().optional() }).strict()
const RequestBody = z
  .object({
    title: z.string().trim().min(1).max(80),
    folderId: z.uuid(),
    expiresAt: z.iso.datetime({ offset: true }),
    open: z.boolean().default(true),
    /** Email the person asking when files arrive, at the address AccessLobby verified. */
    notify: z.boolean().optional(),
  })
  .strict()

/** File types a request accepts, as in the frontend (lib/requests.ts). */
export const DROP_TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  mp4: 'video/mp4',
  mp3: 'audio/mpeg',
  txt: 'text/plain',
  pdf: 'application/pdf',
}
export const DROP_LIMIT = 25 * 1024 * 1024

const token = () => randomBytes(18).toString('base64url')
const iso = (d: Date | string) => new Date(d).toISOString()
type Ed = z.infer<typeof Edition>

/** Every pin must name a different live file in the scope and one of its versions. */
async function checkPins(q: Queryable, actor: Actor, scopeId: string, ed: Ed, publish = false) {
  if (new Set(ed.pins.map((p) => p.itemId)).size !== ed.pins.length)
    throw badRequest('duplicate_pin', 'Each file can be in a collection once.')
  for (const p of ed.pins) {
    try {
      const { file } = await liveVersion(q, scopeId, p.itemId, p.versionId, member(actor, publish ? 'editor' : 'viewer'))
      if (publish) refuseSensitive(file)
    } catch (e) {
      // Being checked, blocked or labelled says more than "your selection has changed".
      if (e instanceof ApiError && (e.status === 409 || e.code === 'sensitive_item')) throw e
      throw badRequest('pin_unavailable', 'Your selection has changed. Remove any unavailable files and try again.')
    }
  }
  return { ...ed, pins: ed.pins.map((p) => ({ ...p, name: cleanName(p.name).display })) }
}

interface CollectionRow {
  id: string
  draft: Ed | null
  published: Ed | null
  token: string | null
  published_at: Date | null
  updated_at: Date
}
const toCollection = (c: CollectionRow, blocked?: Blocked) => ({
  id: c.id,
  ...(blocked ? { takenDown: blocked } : {}),
  updatedAt: iso(c.updated_at),
  ...(c.draft ? { draft: c.draft } : {}),
  ...(c.published ? { published: { ...c.published, token: c.token, date: iso(c.published_at!) } } : {}),
})
/** Pins of these collections that are in departments this person is not in. */
async function hiddenPins(q: Queryable, actor: Actor, scopeId: string, rows: Pick<CollectionRow, 'draft' | 'published'>[]) {
  const ids = [...new Set(rows.flatMap((c) => [...(c.draft?.pins ?? []), ...(c.published?.pins ?? [])].map((p) => p.itemId)))]
  if (!ids.length) return new Set<string>()
  const r = await q.query<{ id: string }>(
    `SELECT e.id FROM entry e WHERE e.scope_id = $1 AND e.id = ANY($2::uuid[]) AND NOT ${inDepartment('e.scope_id', 'e.department_id', '$3')}`,
    [scopeId, ids, actor.principalId],
  )
  return new Set(r.rows.map((x) => x.id))
}
/** Saving a collection replaces all of it, so nobody may save one of which they see only a part. */
async function refuseHidden(q: Queryable, actor: Actor, scopeId: string, rows: Pick<CollectionRow, 'draft' | 'published'>[]) {
  if ((await hiddenPins(q, actor, scopeId, rows)).size)
    throw new ApiError(403, 'department_files', 'This collection holds files of a department you are not in. Ask a manager to change it.')
}
interface RequestRow {
  id: string
  title: string
  folder_id: string
  token: string | null
  expires_at: Date
  received: number
  notify_email: string | null
}
const toRequest = (r: RequestRow, blocked?: Blocked) => ({
  id: r.id,
  ...(blocked ? { takenDown: blocked } : {}),
  title: r.title,
  folderId: r.folder_id,
  expiresAt: iso(r.expires_at),
  received: r.received,
  notify: !!r.notify_email,
  ...(r.token ? { token: r.token } : {}),
})

const PictureQuery = z.object({ width: WIDTH })

// The gallery: anyone with the token. Files that stopped being available are left out.
export async function gallery(q: Queryable, t: string) {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(t)) throw notFound()
  const r = await q.query<{ id: string; scope_id: string; published: Ed }>(
    `SELECT c.id, c.scope_id, c.published FROM collection c JOIN storage_scope s ON s.id = c.scope_id AND s.state = 'active'
     WHERE c.token = $1 AND c.published IS NOT NULL`,
    [t],
  )
  const c = r.rows[0]
  if (!c || (await targetTakenDown(q, c.scope_id, 'collection', c.id)))
    throw new ApiError(404, 'link_unavailable', 'This collection is not published.')
  const files = []
  for (const p of c.published.pins) {
    try {
      const { file, version } = await outsideVersion(q, c.scope_id, p.itemId, p.versionId)
      if (!file.sensitive) files.push({ pin: p, version })
    } catch {}
  }
  if (!files.length) throw new ApiError(404, 'link_unavailable', 'This collection is not published.')
  return { id: c.id, scopeId: c.scope_id, title: c.published.title, description: c.published.description, files }
}

// File requests, sender side: no sign-in, so each address gets few uploads a minute.
export async function drop(q: Queryable, t: string, lock = false) {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(t)) throw notFound()
  const r = await q.query<RequestRow & { scope_id: string; created_by: string }>(
    `SELECT r.scope_id, r.id, r.title, r.folder_id, r.token, r.expires_at, r.received, r.notify_email, r.created_by FROM file_request r
     JOIN storage_scope s ON s.id = r.scope_id AND s.state = 'active'
     WHERE r.token = $1 AND r.expires_at > now() ${lock ? 'FOR UPDATE OF r' : ''}`,
    [t],
  )
  const d = r.rows[0]
  if (!d || (await targetTakenDown(q, d.scope_id, 'request', d.id)))
    throw new ApiError(404, 'request_closed', 'This file request is closed.')
  try {
    const f = await liveEntry(q, d.scope_id, d.folder_id, null)
    if (f.kind !== 'folder') throw new Error()
  } catch {
    throw new ApiError(404, 'request_closed', 'This file request is closed.')
  }
  return d
}

export const collectionRoutes =
  ({ db, store, config, onContentSaved }: Deps, meter: Meter): FastifyPluginAsync =>
  async (app) => {
    type S = { scopeId: string }
    type C = S & { id: string }
    const uuid = (id: string) => {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw notFound()
    }

    app.get<{ Params: S }>('/scopes/:scopeId/collections', async (req) => {
      const actor = actorOf(req)
      return db.tx(async (q) => {
        await requireRole(q, actor, req.params.scopeId, 'viewer')
        const r = await q.query<CollectionRow>(
          `SELECT id, draft, published, token, published_at, updated_at FROM collection WHERE scope_id = $1 ORDER BY updated_at DESC`,
          [req.params.scopeId],
        )
        const blocked = await blockedIn(q, req.params.scopeId, 'collection', r.rows.map((c) => c.id))
        const hidden = await hiddenPins(q, actor, req.params.scopeId, r.rows)
        const seen = (e: Ed | null) => e && { ...e, pins: e.pins.filter((p) => !hidden.has(p.itemId)) }
        return { items: r.rows.map((c) => toCollection({ ...c, draft: seen(c.draft), published: seen(c.published) }, blocked.get(c.id))) }
      })
    })

    // Save the whole collection: the draft, the published edition, or both. Publishing keeps the
    // gallery's address; clearing `published` withdraws it.
    app.put<{ Params: C }>('/scopes/:scopeId/collections/:id', async (req) => {
      const actor = actorOf(req)
      uuid(req.params.id)
      const body = parse(CollectionBody, req.body)
      const { scopeId, id } = req.params
      return db.tx(async (q) => {
        await requireRole(q, actor, scopeId, 'editor')
        if (body.published) await requireSharing(q, actor, scopeId)
        await lockTree(q, scopeId)
        const draft = body.draft ? await checkPins(q, actor, scopeId, body.draft) : null
        const published = body.published ? await checkPins(q, actor, scopeId, body.published, true) : null
        if (published) {
          await refuseTarget(q, scopeId, 'collection', id)
          for (const p of published.pins) await refuseIfTakenDown(q, scopeId, p.versionId)
        }
        if (published && !published.pins.length) throw badRequest('empty', 'Choose at least one file to publish.')
        const old = await q.query<CollectionRow>(`SELECT token, draft, published FROM collection WHERE scope_id = $1 AND id = $2 FOR UPDATE`, [
          scopeId,
          id,
        ])
        await refuseHidden(q, actor, scopeId, old.rows)
        const keepToken = published ? (old.rows[0]?.token ?? token()) : null
        const changedEdition = JSON.stringify(published) !== JSON.stringify(old.rows[0]?.published ?? null)
        const r = await q.query<CollectionRow>(
          `INSERT INTO collection (scope_id, id, draft, published, token, published_at, created_by)
           VALUES ($1, $2, $3, $4, $5, CASE WHEN $4::jsonb IS NULL THEN NULL ELSE now() END, $6)
           ON CONFLICT (scope_id, id) DO UPDATE SET draft = $3, published = $4, token = $5,
             published_at = CASE WHEN $4::jsonb IS NULL THEN NULL WHEN $7 THEN now() ELSE collection.published_at END,
             updated_at = now()
           RETURNING id, draft, published, token, published_at, updated_at`,
          [scopeId, id, draft && JSON.stringify(draft), published && JSON.stringify(published), keepToken, actor.principalId, changedEdition],
        )
        if (published && changedEdition)
          await noteActivity(q, scopeId, actor.principalId, 'collection.published', null, {}, published.title)
        if (!published && old.rows[0]?.published)
          await noteActivity(q, scopeId, actor.principalId, 'collection.withdrawn', null, {}, (old.rows[0].published as { title: string }).title)
        return toCollection(r.rows[0]!)
      })
    })

    app.delete<{ Params: C }>('/scopes/:scopeId/collections/:id', async (req, reply) => {
      const actor = actorOf(req)
      uuid(req.params.id)
      await db.tx(async (q) => {
        await requireRole(q, actor, req.params.scopeId, 'editor')
        const old = await q.query<CollectionRow>('SELECT draft, published FROM collection WHERE scope_id = $1 AND id = $2 FOR UPDATE', [
          req.params.scopeId,
          req.params.id,
        ])
        await refuseHidden(q, actor, req.params.scopeId, old.rows)
        await q.query(`DELETE FROM collection WHERE scope_id = $1 AND id = $2`, [req.params.scopeId, req.params.id])
      })
      return reply.code(204).send()
    })

    app.get<{ Params: { token: string } }>('/links/gallery/:token', async (req) => {
      const g = await gallery(db, req.params.token)
      if (req.method !== 'HEAD') meter.view({ token: req.params.token, scopeId: g.scopeId, embed: false })
      return {
        title: g.title,
        description: g.description,
        files: g.files.map(({ pin, version }) => ({
          versionId: version.id,
          name: pin.name,
          bytes: Number(version.byte_length),
          mediaType: version.media_type,
          createdAt: iso(version.created_at),
          ...withAbout(version.about),
        })),
      }
    })
    app.get<{ Params: { token: string; versionId: string } }>('/links/gallery/:token/files/:versionId', async (req, reply) => {
      const g = await gallery(db, req.params.token)
      const f = g.files.find((x) => x.version.id === req.params.versionId)
      if (!f) throw notFound()
      await publicTraffic(db, config, g.scopeId)
      const { width } = parse(PictureQuery, req.query)
      if (width)
        return sendPicture(req, reply, store, await smallPicture(db, g.scopeId, f.version.id, width), { scopeId: g.scopeId, kind: 'links' })
      return sendVersion(req, reply, store, f.version, f.pin.name, { scopeId: g.scopeId, kind: 'links' })
    })

    // File requests, owner side.
    app.get<{ Params: S }>('/scopes/:scopeId/requests', async (req) => {
      const actor = actorOf(req)
      return db.tx(async (q) => {
        await requireRole(q, actor, req.params.scopeId, 'viewer')
        const r = await q.query<RequestRow>(
          `SELECT id, title, folder_id, token, expires_at, received, notify_email FROM file_request r
           WHERE scope_id = $1 AND ${itemInDepartment('r.scope_id', 'r.folder_id', '$2')} ORDER BY created_at DESC`,
          [req.params.scopeId, actor.principalId],
        )
        const blocked = await blockedIn(q, req.params.scopeId, 'request', r.rows.map((x) => x.id))
        return { items: r.rows.map((x) => toRequest(x, blocked.get(x.id))) }
      })
    })
    app.put<{ Params: C }>('/scopes/:scopeId/requests/:id', async (req) => {
      const actor = actorOf(req)
      uuid(req.params.id)
      const body = parse(RequestBody, req.body)
      const { scopeId, id } = req.params
      return db.tx(async (q) => {
        await (body.open ? requireSharing(q, actor, scopeId) : requireEditor(q, actor, scopeId))
        // Against a move to Trash at the same moment, which closes the folder's requests.
        await lockTree(q, scopeId)
        if (body.open) await refuseTarget(q, scopeId, 'request', id)
        const days = (new Date(body.expiresAt).getTime() - Date.now()) / 86400000
        if (body.open && (days <= 0 || days > 31)) throw badRequest('invalid_expiry', 'Choose an expiry within 30 days.')
        const old = await q.query<{ token: string | null; folder_id: string; notify_email: string | null; created_by: string }>(`SELECT token, folder_id, notify_email, created_by FROM file_request WHERE scope_id = $1 AND id = $2 FOR UPDATE`, [
          scopeId,
          id,
        ])
        if (old.rows[0]) await roleForItem(q, scopeId, old.rows[0].folder_id, member(actor, 'editor'))
        // Closing drops the token for good; a closed request never reopens on the same link.
        const t = body.open ? (old.rows[0] ? old.rows[0].token : token()) : null
        if (body.open && old.rows[0] && !old.rows[0].token) throw badRequest('closed', 'This request is closed. Create a new one.')
        // A request can be closed after its folder is gone.
        const folder = !body.open && old.rows[0] ? old.rows[0].folder_id : await requireFolder(q, scopeId, body.folderId, member(actor, 'editor'))
        // In a team, the messages stay with whoever made the request.
        const others = !!old.rows[0] && old.rows[0].created_by !== actor.principalId
        const notify = body.notify === undefined || (body.notify && others) ? (old.rows[0]?.notify_email ?? null) : body.notify ? (actor.verifiedEmail ?? null) : null
        const r = await q.query<RequestRow>(
          `INSERT INTO file_request (scope_id, id, title, folder_id, token, expires_at, created_by, notify_email)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (scope_id, id) DO UPDATE SET title = $3, folder_id = $4, token = $5, expires_at = $6, notify_email = $8
           RETURNING id, title, folder_id, token, expires_at, received, notify_email`,
          [scopeId, id, body.title, folder, t, body.expiresAt, actor.principalId, notify],
        )
        if (!old.rows[0]) await noteActivity(q, scopeId, actor.principalId, 'request.created', folder, {}, body.title)
        else if (!t && old.rows[0].token) await noteActivity(q, scopeId, actor.principalId, 'request.closed', folder, {}, body.title)
        return toRequest(r.rows[0]!)
      })
    })
    app.delete<{ Params: C }>('/scopes/:scopeId/requests/:id', async (req, reply) => {
      const actor = actorOf(req)
      uuid(req.params.id)
      await db.tx(async (q) => {
        await requireEditor(q, actor, req.params.scopeId)
        const old = await q.query<{ folder_id: string }>('SELECT folder_id FROM file_request WHERE scope_id = $1 AND id = $2', [
          req.params.scopeId,
          req.params.id,
        ])
        if (old.rows[0]) await roleForItem(q, req.params.scopeId, old.rows[0].folder_id, member(actor, 'editor'))
        await q.query(`DELETE FROM file_request WHERE scope_id = $1 AND id = $2`, [req.params.scopeId, req.params.id])
      })
      return reply.code(204).send()
    })

    app.get<{ Params: { token: string } }>('/links/drop/:token', async (req) => {
      const d = await drop(db, req.params.token)
      return { title: d.title, expiresAt: iso(d.expires_at), accept: Object.keys(DROP_TYPES), limitBytes: DROP_LIMIT }
    })

    const drops = new RateLimiter(db, 'drop', 30, 60_000)
    app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: DROP_LIMIT }, (_req, body, done) =>
      done(null, body),
    )
    app.post<{ Params: { token: string }; Body: Buffer }>(
      '/links/drop/:token/files',
      { bodyLimit: DROP_LIMIT },
      async (req, reply) => {
        await enforce(drops, clientIp(req, config.clientIpHeader))
        const raw = req.headers['x-file-name']
        let name: string
        try {
          name = cleanName(decodeURIComponent(String(raw ?? ''))).display
        } catch {
          throw badRequest('invalid_name', 'Send the file name in X-File-Name.')
        }
        const ext = name.split('.').pop()!.toLowerCase()
        if (!DROP_TYPES[ext]) throw new ApiError(415, 'type_not_accepted', 'This request accepts photos, videos, audio, text and PDF files.')
        const body = req.body
        if (!Buffer.isBuffer(body) || !body.length) throw badRequest('empty', 'Choose a file that is not empty.')
        const contentId = randomUUID()
        const first = await drop(db, req.params.token)
        const locator = `content/${first.scope_id}/${contentId}`
        const to = await chooseStore(db, store, {
          what: 'files',
          scopeId: first.scope_id,
          mediaType: mediaTypeFor(name),
          bytes: body.length,
        })
        await to.put(locator, body)
        let saved = false
        try {
          const looked = await inspect(to, locator, body.length, name)
          if (looked.refused) throw new ApiError(422, looked.refused, REFUSED[looked.refused])
          const out = await db.tx(async (q) => {
            // The tree first, as a move to Trash does, so the two never wait on each other.
            await lockTree(q, first.scope_id)
            const d = await drop(q, req.params.token, true)
            if (d.scope_id !== first.scope_id) throw new ApiError(404, 'request_closed', 'This file request is closed.')
            const sha = createHash('sha256').update(body).digest()
            const save = async () => {
              // Same name in the folder: add (1), (2)… as the frontend does.
              const dot = name.lastIndexOf('.')
              const base = dot > 0 ? name.slice(0, dot) : name,
                extn = dot > 0 ? name.slice(dot) : ''
              let final = name
              for (let i = 1; ; i++) {
                const taken = await q.query(
                  `SELECT 1 FROM entry WHERE scope_id = $1 AND parent_id = $2 AND normalized_name = $3 AND state = 'active'`,
                  [d.scope_id, d.folder_id, final.toLowerCase()],
                )
                if (!taken.rowCount) break
                final = `${base.slice(0, 240 - extn.length)} (${i})${extn}`
              }
              const opId = randomUUID()
              await checkUploadSize(q, config, d.scope_id, body.length)
              await reserve(q, d.scope_id, body.length, opId)
              await q.query(`INSERT INTO provider_account (id, adapter) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING`, [to.account, to.adapter])
              const safety = await saveContent(q, config, { scopeId: d.scope_id, id: contentId, bytes: body.length, sha256: sha, mediaType: looked.mediaType })
              await q.query(
                `INSERT INTO placement (scope_id, content_id, account_id, locator, status, preferred, verified_at)
                 VALUES ($1, $2, $3, $4, 'verified', true, now())`,
                [d.scope_id, contentId, to.account, locator],
              )
              // The request's owner is recorded as the creator; the sender has no account here.
              const e = await q.query<{ id: string }>(
                `INSERT INTO entry (scope_id, kind, parent_id, display_name, normalized_name, created_by)
                 VALUES ($1, 'file', $2, $3, $4, $5) RETURNING id`,
                [d.scope_id, d.folder_id, final, final.toLowerCase(), d.created_by],
              )
              const fileId = e.rows[0]!.id
              const v = await q.query<{ id: string }>(
                `INSERT INTO file_version (scope_id, file_id, sequence, content_id, created_by) VALUES ($1, $2, 1, $3, $4) RETURNING id`,
                [d.scope_id, fileId, contentId, d.created_by],
              )
              await q.query(`UPDATE entry SET current_version_id = $3 WHERE scope_id = $1 AND id = $2`, [d.scope_id, fileId, v.rows[0]!.id])
              await commit(q, d.scope_id, fileId, contentId, body.length, body.length, opId)
              await q.query(`UPDATE file_request SET received = received + 1 WHERE scope_id = $1 AND id = $2`, [d.scope_id, d.id])
              await noteActivity(q, d.scope_id, null, 'request.received', fileId, { title: d.title })
              await emit(q, d.scope_id, 'entry.created', fileId, { requestId: d.id, versionId: v.rows[0]!.id, safety })
              if (d.notify_email) await queueReceived(q, config, d.scope_id, d.id, d.notify_email, d.title)
              saved = true
              return { status: 201, body: { name: final } }
            }
            // With an Idempotency-Key, sending the same file again after a lost answer returns the
            // first result. The sender has no account, so the receipt sits under the request's owner.
            const key = req.headers['idempotency-key']
            if (key === undefined) return save()
            const sender = { principalId: d.created_by } as Actor
            return once(q, sender, d.scope_id, `drop:${d.id}`, key, { name, sha256: sha.toString('hex') }, save)
          })
          if (saved) onContentSaved?.()
          else await to.remove(locator).catch(() => {})
          return reply.code(out.status).send(out.body)
        } catch (e) {
          await to.remove(locator).catch(() => {})
          throw e
        }
      },
    )
  }
