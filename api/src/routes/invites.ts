import { createHash, randomBytes } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { noteActivity } from '../activity.ts'
import { actorOf, parse, type Deps } from '../app.ts'
import { requireRole, requireSharing } from '../auth.ts'
import { liveEntry, lockTree } from '../entries.ts'
import { ApiError, badRequest, conflict, notFound } from '../errors.ts'
import { emit } from '../events.ts'
import { once } from '../idempotency.ts'
import { liveVersion } from './versions.ts'

/**
 * Invitation links (migration 0006). The owner shares one version of a file with a person by
 * sending them a secret link; whoever signs in with it first becomes the recipient. Nothing is
 * matched by email: AccessLobby's contract forbids inferring identity from it.
 */
const NewInvite = z
  .object({
    versionId: z.uuid(),
    label: z.string().trim().min(1).max(254),
    role: z.enum(['viewer', 'downloader']).default('downloader'),
    days: z.number().int().min(1).max(30).default(14),
  })
  .strict()
const Claim = z.object({ token: z.string().min(20).max(100) }).strict()

const digest = (token: string) => createHash('sha256').update(token).digest()
const iso = (d: Date | string) => new Date(d).toISOString()

interface InviteRow {
  id: string
  file_id: string
  version_id: string
  label: string
  role: string
  created_at: Date
  expires_at: Date
  claimed_at: Date | null
  revoked_at: Date | null
  claimer: string | null
}
const state = (i: InviteRow) =>
  i.revoked_at ? 'revoked' : i.claimed_at ? 'claimed' : new Date(i.expires_at) <= new Date() ? 'expired' : 'pending'
export const toInvite = (i: InviteRow) => ({
  id: i.id,
  kind: 'invite' as const,
  fileId: i.file_id,
  versionId: i.version_id,
  label: i.label,
  role: i.role,
  state: state(i),
  createdAt: iso(i.created_at),
  expiresAt: iso(i.expires_at),
  ...(i.claimer ? { claimedBy: i.claimer } : {}),
})
const COLUMNS = `i.id, i.file_id, i.version_id, i.label, i.role, i.created_at, i.expires_at, i.claimed_at, i.revoked_at,
  p.display_name AS claimer`
const FROM = 'access_invite i LEFT JOIN principal p ON p.id = i.claimed_by'

export const inviteRoutes =
  ({ db }: Deps): FastifyPluginAsync =>
  async (app) => {
    app.post<{ Params: { scopeId: string; itemId: string } }>('/scopes/:scopeId/items/:itemId/invites', async (req, reply) => {
      const actor = actorOf(req)
      const body = parse(NewInvite, req.body)
      const { scopeId, itemId } = req.params
      if (body.role !== 'downloader')
        throw badRequest('role_unavailable', 'Preview-only sharing needs safe previews, which are not available yet. Share with download instead.')
      const out = await db.tx(async (q) => {
        await requireSharing(q, actor, scopeId)
        return once(q, actor, scopeId, 'createInvite', req.headers['idempotency-key'], { itemId, body }, async () => {
          await lockTree(q, scopeId)
          const file = await liveEntry(q, scopeId, itemId)
          if (file.kind !== 'file') throw badRequest('not_a_file', 'Only files can be shared for now.')
          await liveVersion(q, scopeId, file.id, body.versionId)
          // The token is returned once; only its digest is kept.
          const token = randomBytes(24).toString('base64url')
          const r = await q.query<InviteRow>(
            `WITH i AS (
               INSERT INTO access_invite (scope_id, file_id, version_id, label, role, token_digest, created_by, expires_at)
               VALUES ($1, $2, $3, $4, $5, $6, $7, now() + make_interval(days => $8::int)) RETURNING *
             ) SELECT ${COLUMNS} FROM i LEFT JOIN principal p ON p.id = i.claimed_by`,
            [scopeId, file.id, body.versionId, body.label, body.role, digest(token), actor.principalId, body.days],
          )
          const invite = r.rows[0]!
          await q.query(
            `INSERT INTO audit_event (scope_id, actor_id, action, target_id, decision, request_id) VALUES ($1, $2, 'invite.create', $3, 'allowed', $4)`,
            [scopeId, actor.principalId, invite.id, req.id],
          )
          await noteActivity(q, scopeId, actor.principalId, 'invite.created', file.id, { label: body.label })
          return { status: 201, body: { ...toInvite(invite), token } }
        })
      })
      return reply.code(out.status).send(out.body)
    })

    app.get<{ Params: { scopeId: string; itemId: string } }>('/scopes/:scopeId/items/:itemId/invites', async (req) => {
      const actor = actorOf(req)
      const { scopeId, itemId } = req.params
      return db.tx(async (q) => {
        await requireRole(q, actor, scopeId, 'editor')
        const file = await liveEntry(q, scopeId, itemId)
        const r = await q.query<InviteRow>(
          `SELECT ${COLUMNS} FROM ${FROM} WHERE i.scope_id = $1 AND i.file_id = $2 ORDER BY i.created_at DESC LIMIT 200`,
          [scopeId, file.id],
        )
        return { items: r.rows.map(toInvite) }
      })
    })

    app.delete<{ Params: { scopeId: string; itemId: string; inviteId: string } }>(
      '/scopes/:scopeId/items/:itemId/invites/:inviteId',
      async (req, reply) => {
        const actor = actorOf(req)
        const { scopeId, itemId, inviteId } = req.params
        if (!/^[0-9a-f-]{36}$/i.test(inviteId)) throw notFound()
        await db.tx(async (q) => {
          await requireRole(q, actor, scopeId, 'editor')
          const r = await q.query(
            `UPDATE access_invite SET revoked_at = coalesce(revoked_at, now())
             WHERE scope_id = $1 AND file_id = $2 AND id = $3 AND claimed_at IS NULL`,
            [scopeId, itemId, inviteId],
          )
          if (r.rowCount === 0) throw notFound()
        })
        return reply.code(204).send()
      },
    )

    // The recipient opens the link and signs in; this turns the invitation into their grant.
    app.post('/invites/claim', async (req) => {
      const actor = actorOf(req)
      const { token } = parse(Claim, req.body)
      return db.tx(async (q) => {
        const r = await q.query<{
          scope_id: string
          id: string
          file_id: string
          version_id: string
          role: string
          created_by: string
          expires_at: Date
          claimed_by: string | null
          grant_id: string | null
          revoked_at: Date | null
        }>(`SELECT * FROM access_invite WHERE token_digest = $1 FOR UPDATE`, [digest(token)])
        const i = r.rows[0]
        if (!i || i.revoked_at) throw new ApiError(404, 'not_found', 'This invitation was withdrawn or does not exist.')
        // Opening the link again after claiming it is fine for the same person.
        if (i.claimed_by) {
          if (i.claimed_by !== actor.principalId) throw conflict('invite_used', 'Someone else already used this invitation.')
          return { accessId: i.grant_id, fileId: i.file_id }
        }
        if (new Date(i.expires_at) <= new Date()) throw new ApiError(410, 'invite_expired', 'This invitation has expired. Ask for a new one.')
        if (i.created_by === actor.principalId) throw badRequest('self_share', 'This is your own invitation. Send the link to the person you shared with.')
        await lockTree(q, i.scope_id)
        try {
          await liveEntry(q, i.scope_id, i.file_id)
          await liveVersion(q, i.scope_id, i.file_id, i.version_id)
        } catch {
          throw new ApiError(404, 'not_found', 'The shared file is no longer available.')
        }
        const replaced = await q.query<{ id: string }>(
          `UPDATE access_grant SET revoked_at = now()
           WHERE scope_id = $1 AND file_id = $2 AND version_id = $3 AND principal_id = $4 AND revoked_at IS NULL RETURNING id`,
          [i.scope_id, i.file_id, i.version_id, actor.principalId],
        )
        for (const old of replaced.rows)
          await emit(q, i.scope_id, 'grant.revoked', i.file_id, { accessId: old.id, versionId: i.version_id })
        const g = await q.query<{ id: string }>(
          `INSERT INTO access_grant (scope_id, file_id, version_id, principal_id, role, created_by)
           VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
          [i.scope_id, i.file_id, i.version_id, actor.principalId, i.role, i.created_by],
        )
        const grantId = g.rows[0]!.id
        await q.query(
          `UPDATE access_invite SET claimed_by = $3, claimed_at = now(), grant_id = $4 WHERE scope_id = $1 AND id = $2`,
          [i.scope_id, i.id, actor.principalId, grantId],
        )
        await q.query(
          `INSERT INTO audit_event (scope_id, actor_id, action, target_id, decision, request_id) VALUES ($1, $2, 'invite.claim', $3, 'allowed', $4)`,
          [i.scope_id, actor.principalId, i.id, req.id],
        )
        await noteActivity(q, i.scope_id, actor.principalId, 'invite.claimed', i.file_id)
        await emit(q, i.scope_id, 'grant.created', i.file_id, { accessId: grantId, versionId: i.version_id })
        return { accessId: grantId, fileId: i.file_id }
      })
    })
  }
