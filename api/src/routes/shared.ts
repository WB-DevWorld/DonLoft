import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { noteActivity } from '../activity.ts'
import { ABOUT, withAbout, type About } from '../about.ts'
import { actorOf, parse, type Deps } from '../app.ts'
import type { Queryable } from '../db.ts'
import { AfterName, decodeCursor, encodeCursor, ENTRY_COLUMNS, lockTree, type EntryRow } from '../entries.ts'
import { ApiError, badRequest, conflict } from '../errors.ts'
import { emit } from '../events.ts'
import { once } from '../idempotency.ts'
import { cleanName } from '../names.ts'
import { OFFICE_TYPES } from '../documents.ts'
import { PHOTO_TYPES, PICTURE_PROFILES } from '../renditions.ts'
import { isSafe } from '../safety.ts'
import { LATEST_SAFE, LIVE_GRANT, openGrant, reached, reachedFolder, shownId, type Grant } from '../shares.ts'
import { labelOf, noteOpened } from '../sensitive.ts'
import { storeOf } from '../storage.ts'
import { NOT_TAKEN_DOWN, outsideVersion } from '../takedown.ts'
import { makeFolder } from './items.ts'
import { changeItem, checkRevision } from './lifecycle.ts'
import { deviceOf, ifMatch, rememberCopy } from './sharing.ts'
import { previewPending, sendPicture, sendVersion, smallPicture, WIDTH } from './versions.ts'

/**
 * What the person a file or folder was shared with can do with it (docs/05: private, shared and
 * public routes differ). Nothing here opens the workspace it is in: every item is checked to be
 * inside what was shared, and names and folders above that are never told. Adding and changing
 * files is for editors. Trash, sharing and deleting stay with the workspace.
 */
const ListQuery = z.object({
  parentId: z.uuid().optional(),
  cursor: z.string().min(1).max(4096).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(200),
})
const ReadQuery = z.object({ version: z.uuid().optional(), address: z.string().optional() })
const LookQuery = ReadQuery.extend({ width: WIDTH })
const NewFolder = z.object({ name: z.string().min(1).max(255), parentId: z.uuid().nullable() }).strict()
const Change = z
  .object({ name: z.string().min(1).max(255).optional(), parentId: z.uuid().optional() })
  .strict()
  .refine((c) => Object.keys(c).length > 0, 'Send at least one change.')

/** Kinds a browser can show by itself, as the web app's preview does. SVG and HTML can run code and are absent. */
const SHOWN = /^(image\/(jpeg|png|gif|webp|avif)|video\/.+|audio\/.+|application\/(pdf|json)|text\/(plain|markdown|csv))$/

const unavailable = () => conflict('preview_unavailable', 'This kind of file cannot be shown here, and it was shared for viewing only.')

type Listed = EntryRow & { about?: About | null; shown_version?: string | null; shown_by?: string | null }
/** Items with the version people outside see (LATEST_SAFE), which can be older than the current one. */
const SHOWN_COLUMNS = `${ENTRY_COLUMNS}, ${ABOUT}, v.id AS shown_version,
  (SELECT coalesce(a.display_name, '') FROM principal a WHERE a.id = v.created_by) AS shown_by`
const SHOWN_FROM = `entry e
  LEFT JOIN file_version v ON v.scope_id = e.scope_id AND v.id = coalesce(${LATEST_SAFE}, e.current_version_id)
  LEFT JOIN content c ON c.scope_id = v.scope_id AND c.id = v.content_id`
/** An item as its recipient sees it. */
const toSharedEntry = (e: Listed) => ({
  id: e.id,
  parentId: e.parent_id,
  name: e.display_name,
  kind: e.kind,
  revision: e.revision,
  updatedAt: new Date(e.modified_at).toISOString(),
  ...(e.shown_by != null ? { by: e.shown_by } : {}),
  ...(e.shown_version ? { versionId: e.shown_version } : {}),
  // Nothing of it can be opened yet, or at all.
  ...(e.safety && !isSafe(e.safety) ? { safety: e.safety } : {}),
  ...(e.byte_length != null ? { bytes: e.byte_length } : {}),
  ...(e.media_type ? { mediaType: e.media_type } : {}),
  ...withAbout(e.about),
})

/** The folders from the shared one, left out, down to this one. What is above it is never named. */
async function pathFrom(q: Queryable, g: Grant, folderId: string) {
  const r = await q.query<{ id: string; name: string }>(
    `WITH RECURSIVE up AS (
       SELECT id, parent_id, display_name, 1 AS n FROM entry WHERE scope_id = $1 AND id = $2 AND id <> $3
       UNION ALL
       SELECT p.id, p.parent_id, p.display_name, up.n + 1 FROM entry p JOIN up ON p.scope_id = $1 AND p.id = up.parent_id WHERE p.id <> $3
     ) SELECT id, display_name AS name FROM up ORDER BY n DESC`,
    [g.scope_id, folderId, g.file_id],
  )
  return r.rows
}

/** The version of an item this grant shows now. `wanted` is the one the caller expects, if any. */
export async function shownVersion(q: Queryable, g: Grant, itemId: string, wanted?: string) {
  const e = await reached(q, g, itemId)
  const versionId = await shownId(q, e, g.version_id)
  if (!versionId) throw badRequest('not_a_file', 'This is a folder. Open it and choose a file.')
  if (wanted && wanted !== versionId) throw conflict('version_changed', 'This file has a newer version now.')
  return outsideVersion(q, g.scope_id, e.id, versionId)
}

export const sharedRoutes =
  ({ db, store }: Deps): FastifyPluginAsync =>
  async (app) => {
    type A = { accessId: string }
    type I = A & { itemId: string }

    app.get<{ Params: A; Querystring: Record<string, string> }>('/shared/:accessId/items', async (req) => {
      const actor = actorOf(req)
      const p = parse(ListQuery, req.query)
      const after = decodeCursor(p.cursor, AfterName)
      return db.tx(async (q) => {
        const g = await openGrant(q, actor, req.params.accessId, 'viewer')
        const folder = await reachedFolder(q, g, p.parentId ?? null)
        const r = await q.query<Listed>(
          `SELECT ${SHOWN_COLUMNS} FROM ${SHOWN_FROM}
           WHERE e.scope_id = $1 AND e.parent_id = $2 AND e.state = 'active'
             AND NOT EXISTS (SELECT 1 FROM share_cut x WHERE x.scope_id = $1 AND x.grant_id = $3 AND x.entry_id = e.id)
             AND ${NOT_TAKEN_DOWN}
             -- Labelled things are shared on their own, unless what was shared is labelled itself.
             AND ($8 OR e.sensitivity IS NULL)
             AND ($4::int IS NULL OR ((e.kind = 'file')::int, e.normalized_name, e.id) > ($4::int, $5::text, $6::uuid))
           ORDER BY (e.kind = 'file')::int, e.normalized_name, e.id LIMIT $7`,
          [g.scope_id, folder, g.id, after?.[0] ?? null, after?.[1] ?? null, after?.[2] ?? null, p.limit + 1, !!(await labelOf(q, g.scope_id, g.file_id))],
        )
        const rows = r.rows.slice(0, p.limit)
        const last = rows.at(-1)
        return {
          path: await pathFrom(q, g, folder),
          items: rows.map(toSharedEntry),
          ...(r.rows.length > p.limit && last
            ? { nextCursor: encodeCursor([last.kind === 'file' ? 1 : 0, last.normalized_name, last.id]) }
            : {}),
        }
      })
    })

    app.get<{ Params: I }>('/shared/:accessId/items/:itemId/content', async (req, reply) => {
      const actor = actorOf(req)
      const { version: wanted } = parse(ReadQuery, req.query)
      const device = deviceOf(req.headers['x-device-id'])
      const { file, version } = await db.tx(async (q) => {
        const g = await openGrant(q, actor, req.params.accessId, 'downloader', true)
        const found = await shownVersion(q, g, req.params.itemId, wanted)
        if (device) await rememberCopy(q, g, device)
        await noteOpened(q, actor, found.file, found.version.id, 'download', req.id)
        return found
      })
      return sendVersion(req, reply, store, version, file.display_name, { scopeId: file.scope_id, kind: 'shared', sensitive: !!file.sensitive })
    })

    // To look at in the page. A photo comes in its largest served size, not as the original, or with
    // ?width= in a small one for a list.
    // Documents, sound and video need their own bytes to be shown, so "view only" takes away the
    // download, not every way to keep what is on the screen. The interface says so too.
    app.get<{ Params: I }>('/shared/:accessId/items/:itemId/preview', async (req, reply) => {
      const actor = actorOf(req)
      const { version: wanted, width } = parse(LookQuery, req.query)
      const device = deviceOf(req.headers['x-device-id'])
      const { file, version, size } = await db.tx(async (q) => {
        const g = await openGrant(q, actor, req.params.accessId, 'viewer', true)
        const found = await shownVersion(q, g, req.params.itemId, wanted)
        await noteOpened(q, actor, found.file, found.version.id, 'look', req.id)
        if (width) {
          const small = await smallPicture(q, g.scope_id, found.version.id, width)
          if (device) await rememberCopy(q, g, device)
          return { ...found, size: small }
        }
        const type = found.version.media_type
        // No browser shows an Office file, so whoever may only look sees its first page.
        const office = OFFICE_TYPES.has(type)
        if (!SHOWN.test(type) && !office) throw unavailable()
        const r = await q.query<{ media_type: string; byte_length: number; sha256: Uint8Array; account_id: string; locator: string; job: string | null }>(
          `SELECT r.media_type, r.byte_length, r.sha256, r.account_id, r.locator, j.state AS job
           FROM file_version v
           LEFT JOIN processing_job j ON j.scope_id = v.scope_id AND j.content_id = v.content_id
           LEFT JOIN rendition r ON r.scope_id = v.scope_id AND r.content_id = v.content_id AND r.profile = ANY($3::text[])
           WHERE v.scope_id = $1 AND v.id = $2 ORDER BY r.width DESC NULLS LAST LIMIT 1`,
          [g.scope_id, found.version.id, PICTURE_PROFILES],
        )
        const made = r.rows[0]
        const pictured = office || PHOTO_TYPES.has(type)
        if (pictured && (made?.job === 'pending' || made?.job === 'running')) throw previewPending()
        // Never the Office file itself: it was shared to look at.
        if (office && !made?.locator) throw unavailable()
        if (device) await rememberCopy(q, g, device)
        // A PDF or a video has a picture too, but is shown whole.
        return { ...found, size: pictured && made?.locator ? made : null }
      })
      const usage = { scopeId: file.scope_id, kind: 'shared' as const }
      if (!size) return sendVersion(req, reply, store, version, file.display_name, usage, true)
      return sendPicture(req, reply, store, size, usage)
    })

    app.post<{ Params: A }>('/shared/:accessId/folders', async (req, reply) => {
      const actor = actorOf(req)
      const body = parse(NewFolder, req.body)
      const name = cleanName(body.name)
      const out = await db.tx(async (q) => {
        const { scope_id: scopeId } = await openGrant(q, actor, req.params.accessId, 'editor')
        return once(q, actor, scopeId, 'createFolder', req.headers['idempotency-key'], { access: req.params.accessId, ...body }, async () => {
          await lockTree(q, scopeId)
          const g = await openGrant(q, actor, req.params.accessId, 'editor', true)
          const parentId = await reachedFolder(q, g, body.parentId)
          return { status: 201, body: toSharedEntry(await makeFolder(q, actor, scopeId, parentId, name)) }
        })
      })
      return reply.code(out.status).send(out.body)
    })

    app.patch<{ Params: I }>('/shared/:accessId/items/:itemId', async (req, reply) => {
      const actor = actorOf(req)
      const expected = ifMatch(req.headers['if-match'])
      const change = parse(Change, req.body)
      const { accessId, itemId } = req.params
      const out = await db.tx(async (q) => {
        const { scope_id: scopeId } = await openGrant(q, actor, accessId, 'editor')
        return once(q, actor, scopeId, 'updateItem', req.headers['idempotency-key'], { accessId, itemId, expected, change }, async () => {
          await lockTree(q, scopeId)
          const g = await openGrant(q, actor, accessId, 'editor', true)
          const item = await reached(q, g, itemId)
          if (item.id === g.file_id)
            throw new ApiError(403, 'shared_item_fixed', 'Only the workspace that shared this can rename or move it.')
          checkRevision(item, expected)
          if (change.parentId) await reachedFolder(q, g, change.parentId)
          const e = await changeItem(q, actor, scopeId, item, change, async () => {
            throw new ApiError(403, 'sharing_restricted', 'That folder is shared with other people. Only its workspace can move things there.')
          }, null)
          const r = await q.query<Listed>(`SELECT ${SHOWN_COLUMNS} FROM ${SHOWN_FROM} WHERE e.scope_id = $1 AND e.id = $2`, [scopeId, e.id])
          return { status: 200, body: toSharedEntry(r.rows[0]!) }
        })
      })
      return reply.code(out.status).send(out.body)
    })

    // Take something out of my list. It ends my access; only the workspace can share it again.
    app.delete<{ Params: A }>('/shared/:accessId', async (req, reply) => {
      const actor = actorOf(req)
      await db.tx(async (q) => {
        const { scope_id: scopeId } = await openGrant(q, actor, req.params.accessId, 'viewer')
        await lockTree(q, scopeId)
        const r = await q.query<{ file_id: string; version_id: string | null }>(
          `UPDATE access_grant g SET revoked_at = now() WHERE g.scope_id = $1 AND g.id = $2 AND ${LIVE_GRANT} RETURNING g.file_id, g.version_id`,
          [scopeId, req.params.accessId],
        )
        const g = r.rows[0]
        if (!g) return
        await q.query(
          `INSERT INTO audit_event (scope_id, actor_id, action, target_id, decision, request_id) VALUES ($1, $2, 'grant.leave', $3, 'allowed', $4)`,
          [scopeId, actor.principalId, req.params.accessId, req.id],
        )
        await noteActivity(q, scopeId, actor.principalId, 'access.left', g.file_id)
        await emit(q, scopeId, 'grant.revoked', g.file_id, { accessId: req.params.accessId, ...(g.version_id ? { versionId: g.version_id } : {}) })
      })
      return reply.code(204).send()
    })
  }
