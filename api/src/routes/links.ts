import { randomBytes } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { withAbout } from '../about.ts'
import { noteActivity } from '../activity.ts'
import { actorOf, parse, type Deps } from '../app.ts'
import { requireRole, requireSharing } from '../auth.ts'
import type { Queryable } from '../db.ts'
import { liveEntry, lockTree } from '../entries.ts'
import { ApiError, badRequest, conflict, notFound } from '../errors.ts'
import { emit } from '../events.ts'
import { cleanName } from '../names.ts'
import { mediaBase, publicSizes, publishMedia, withdrawMedia } from '../media-addresses.ts'
import { outsideVersion, refuseIfTakenDown } from '../takedown.ts'
import { liveVersion, sendVersion } from './versions.ts'

/**
 * Review links and publications (migration 0007). Owners manage them on a file; anyone with the
 * token can read the one version the link resolves to, without signing in.
 */
const ReviewBody = z
  .object({
    mode: z.enum(['pinned', 'latest', 'approved']),
    days: z.union([z.literal(1), z.literal(7), z.literal(30)]),
    versionId: z.uuid().optional(),
    comments: z.boolean().default(false),
  })
  .strict()
const PublishBody = z.object({ versionId: z.uuid(), name: z.string().min(1).max(255).optional() }).strict()

export interface LinkRow {
  file_id: string
  kind: 'review' | 'public'
  token: string
  mode: 'pinned' | 'latest' | 'approved'
  version_id: string | null
  name: string
  comments: boolean
  expires_at: Date | null
}
const iso = (d: Date | string) => new Date(d).toISOString()
const LINK_COLUMNS = 'l.file_id, l.kind, l.token, l.mode, l.version_id, l.name, l.comments, l.expires_at'

/** The live links on these files, for the owner's listing. */
export async function linksFor(q: Queryable, scopeId: string, ids: string[]) {
  const out = new Map<string, { review?: object; publication?: object }>()
  if (!ids.length) return out
  const r = await q.query<LinkRow>(
    `SELECT ${LINK_COLUMNS} FROM file_link l WHERE l.scope_id = $1 AND l.file_id = ANY($2::uuid[])
       AND l.revoked_at IS NULL AND (l.expires_at IS NULL OR l.expires_at > now())`,
    [scopeId, ids],
  )
  for (const l of r.rows) {
    const m = out.get(l.file_id) ?? {}
    if (l.kind === 'public') m.publication = { id: l.token, versionId: l.version_id, name: l.name }
    else
      m.review = {
        token: l.token,
        mode: l.mode,
        name: l.name,
        comments: l.comments,
        expiresAt: iso(l.expires_at!),
        ...(l.version_id ? { versionId: l.version_id } : {}),
      }
    out.set(l.file_id, m)
  }
  return out
}

// Anyone with the token: which version it shows. No owner details are returned.
export async function resolveLink(q: Queryable, t: string) {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(t)) throw notFound()
  const r = await q.query<LinkRow & { id: string; scope_id: string; current_version_id: string | null }>(
    `SELECT ${LINK_COLUMNS}, l.id, l.scope_id, e.current_version_id FROM file_link l
     JOIN storage_scope s ON s.id = l.scope_id AND s.state = 'active'
     JOIN entry e ON e.scope_id = l.scope_id AND e.id = l.file_id
     WHERE l.token = $1 AND l.revoked_at IS NULL AND (l.expires_at IS NULL OR l.expires_at > now())`,
    [t],
  )
  const l = r.rows[0]
  if (!l) throw new ApiError(404, 'link_unavailable', 'This link has ended or does not exist.')
  let versionId = l.mode === 'pinned' ? l.version_id : l.current_version_id
  let name = l.name
  if (l.mode === 'approved') {
    const pub = await q.query<{ version_id: string; name: string }>(
      `SELECT version_id, name FROM file_link WHERE scope_id = $1 AND file_id = $2 AND kind = 'public' AND revoked_at IS NULL`,
      [l.scope_id, l.file_id],
    )
    if (!pub.rows[0]) throw new ApiError(404, 'link_unavailable', 'This link has ended or does not exist.')
    versionId = pub.rows[0].version_id
    name = pub.rows[0].name
  }
  try {
    const { version } = await outsideVersion(q, l.scope_id, l.file_id, versionId!)
    return { link: l, version, name }
  } catch {
    throw new ApiError(404, 'link_unavailable', 'This link has ended or does not exist.')
  }
}

const token = () => randomBytes(18).toString('base64url')

export const linkRoutes =
  ({ db, store }: Deps): FastifyPluginAsync =>
  async (app) => {
    type P = { scopeId: string; itemId: string }
    async function ownerFile(q: Queryable, req: { params: P }, actor: ReturnType<typeof actorOf>) {
      await requireRole(q, actor, req.params.scopeId, 'editor')
      await lockTree(q, req.params.scopeId)
      const file = await liveEntry(q, req.params.scopeId, req.params.itemId)
      if (file.kind !== 'file' || !file.current_version_id) throw badRequest('not_a_file', 'Only files can have links for now.')
      return file
    }
    const end = (q: Queryable, scopeId: string, fileId: string, kind: string) =>
      q.query(`UPDATE file_link SET revoked_at = now() WHERE scope_id = $1 AND file_id = $2 AND kind = $3 AND revoked_at IS NULL`, [
        scopeId,
        fileId,
        kind,
      ])

    app.put<{ Params: P }>('/scopes/:scopeId/items/:itemId/review-link', async (req) => {
      const actor = actorOf(req)
      const body = parse(ReviewBody, req.body)
      return db.tx(async (q) => {
        await requireSharing(q, actor, req.params.scopeId)
        const file = await ownerFile(q, req, actor)
        const { scopeId } = req.params
        let versionId: string | null = null
        if (body.mode === 'pinned') {
          versionId = body.versionId ?? file.current_version_id!
          await liveVersion(q, scopeId, file.id, versionId)
        }
        await refuseIfTakenDown(q, scopeId, versionId ?? file.current_version_id!)
        if (body.mode === 'approved') {
          const pub = await q.query(`SELECT 1 FROM file_link WHERE scope_id = $1 AND file_id = $2 AND kind = 'public' AND revoked_at IS NULL`, [
            scopeId,
            file.id,
          ])
          if (!pub.rowCount) throw badRequest('not_published', 'Publish a version before creating this link.')
        }
        await end(q, scopeId, file.id, 'review')
        await q.query(
          `INSERT INTO file_link (scope_id, file_id, kind, token, mode, version_id, name, comments, created_by, expires_at)
           VALUES ($1, $2, 'review', $3, $4, $5, $6, $7, $8, now() + make_interval(days => $9::int))`,
          [scopeId, file.id, token(), body.mode, versionId, file.display_name, body.mode === 'pinned' && body.comments, actor.principalId, body.days],
        )
        await noteActivity(q, scopeId, actor.principalId, 'review.created', file.id, { days: body.days })
        await emit(q, scopeId, 'review.created', file.id, { mode: body.mode, ...(versionId ? { versionId } : {}) })
        return (await linksFor(q, scopeId, [file.id])).get(file.id)!.review
      })
    })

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
        await liveVersion(q, scopeId, file.id, body.versionId)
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

    app.get<{ Params: { token: string } }>('/links/:token', async (req) => {
      const { link, version, name } = await resolveLink(db, req.params.token)
      // A public page shows its photo from the public sizes, never from the original.
      const sizes =
        link.kind === 'public' && link.version_id === version.id
          ? (await publicSizes(db, mediaBase(), link.scope_id, [link.file_id])).get(link.file_id)
          : undefined
      return {
        kind: link.kind,
        ...(sizes ? { sizes } : {}),
        mode: link.mode,
        name,
        comments: link.comments,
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
    app.get<{ Params: { token: string }; Querystring: { version?: string } }>('/links/:token/content', async (req, reply) => {
      const { link, version, name } = await resolveLink(db, req.params.token)
      if (req.query.version !== undefined && req.query.version !== version.id)
        throw conflict('version_changed', 'This link now shows a newer version. Open it again.')
      return sendVersion(req, reply, store, version, name, { scopeId: link.scope_id, kind: 'links' })
    })
  }
