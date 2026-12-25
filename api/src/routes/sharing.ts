import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { ABOUT, withAbout, type About } from '../about.ts'
import { noteActivity } from '../activity.ts'
import { actorOf, parse, type Deps } from '../app.ts'
import { requireEditor, requireRole, requireSharing } from '../auth.ts'
import type { Queryable } from '../db.ts'
import { member, roleForItem } from '../departments.ts'
import { decodeCursor, encodeCursor, liveEntry, lockTree } from '../entries.ts'
import { ApiError, badRequest, notFound } from '../errors.ts'
import { emit } from '../events.ts'
import { once } from '../idempotency.ts'
import { checkShare, giveAccess, GRANT_COLUMNS, grantsAbove, LATEST_SAFE, LIVE_GRANT, mayBeShared, openGrant, shownId, type Grant } from '../shares.ts'
import { safeSql } from '../safety.ts'
import { MAX_SHARE_DAYS, noteOpened } from '../sensitive.ts'
import { NOT_TAKEN_DOWN, outsideVersion } from '../takedown.ts'
import { sendVersion } from './versions.ts'

const NewGrant = z
  .object({
    principalId: z.uuid(),
    /** Without it: the file as it is now and after every change, or a folder with everything in it. */
    versionId: z.uuid().optional(),
    role: z.enum(['viewer', 'downloader', 'editor']),
    expiresAt: z.iso.datetime({ offset: true }).optional(),
  })
  .strict()

const SharedQuery = z.object({
  cursor: z.string().min(1).max(4096).optional(),
  // Everything the first page used to hold, for web apps from before there were pages.
  limit: z.coerce.number().int().min(1).max(200).default(200),
})
/** The last row's sort key: when it was shared, as PostgreSQL writes it, and its grant. */
const SharedAfter = z.tuple([z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/), z.uuid()])

const iso = (d: Date | string) => new Date(d).toISOString()
function grantState(g: Grant, now = new Date()) {
  if (g.revoked_at) return 'revoked'
  if (g.expires_at && new Date(g.expires_at) <= now) return 'expired'
  return 'active'
}
/** The API's Access shape for a named grant. */
const toAccess = (g: Grant) => ({
  id: g.id,
  kind: 'grant' as const,
  fileId: g.file_id,
  ...(g.version_id ? { versionId: g.version_id } : {}),
  state: grantState(g),
  principalId: g.principal_id,
  role: g.role,
  ...(g.expires_at ? { expiresAt: iso(g.expires_at) } : {}),
})

/** Most browsers remembered for one grant, so nobody can fill the table. */
const MAX_DEVICES = 100
const COPIES = 'FROM shared_copy s WHERE s.scope_id = g.scope_id AND s.grant_id = g.id AND s.cleared_at IS NULL'
export const Device = z.uuid()
const Cleared = z.object({ deviceId: Device, accessIds: z.array(z.uuid()).max(1000).optional() }).strict()

export function ifMatch(h: unknown): number {
  if (h === undefined) throw new ApiError(428, 'revision_required', 'Send If-Match with the revision you last saw.')
  const m = typeof h === 'string' ? /^"([1-9][0-9]*)"$/.exec(h) : null
  if (!m) throw badRequest('invalid_revision', 'If-Match must be a quoted revision, for example "7".')
  return Number(m[1])
}

async function loadGrant(q: Queryable, scopeId: string, fileId: string, accessId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(accessId)) throw notFound()
  const r = await q.query<Grant>(
    `SELECT ${GRANT_COLUMNS} FROM access_grant g WHERE g.scope_id = $1 AND g.file_id = $2 AND g.id = $3 FOR UPDATE`,
    [scopeId, fileId, accessId],
  )
  if (!r.rows[0]) throw notFound()
  return r.rows[0]
}

/** This browser holds content of this grant now. Call in the step that checks it, so a withdrawal never misses a copy. */
export async function rememberCopy(q: Queryable, g: Grant, device: string) {
  await q.query(
    `INSERT INTO shared_copy (scope_id, grant_id, device_id)
     SELECT $1, $2, $3 WHERE (SELECT count(*) FROM shared_copy WHERE scope_id = $1 AND grant_id = $2 AND device_id <> $3) < $4
     ON CONFLICT (scope_id, grant_id, device_id) DO UPDATE SET opened_at = now(), cleared_at = NULL`,
    [g.scope_id, g.id, device, MAX_DEVICES],
  )
}
export const deviceOf = (h: unknown) => (h === undefined ? null : parse(Device, h))

export const sharingRoutes =
  ({ db, config, store }: Deps): FastifyPluginAsync =>
  async (app) => {
    app.get('/me', async (req) => {
      const actor = actorOf(req)
      const r = await db.query<{ display_name: string | null }>('SELECT display_name FROM principal WHERE id = $1', [actor.principalId])
      return {
        principalId: actor.principalId,
        name: r.rows[0]?.display_name ?? '',
        ...(actor.verifiedEmail ? { email: actor.verifiedEmail } : {}),
        sendsEmail: !!config.email,
        ...(config.accessLobbyWeb ? { verifyEmailUrl: `${config.accessLobbyWeb}/verify-email` } : {}),
      }
    })

    // Find a person to share with. With test sign-in this looks up test names; with AccessLobby
    // it becomes a directory lookup that only confirms people the caller may address.
    app.get<{ Querystring: { name?: string } }>('/people/lookup', async (req) => {
      actorOf(req)
      if (config.authMode !== 'dev')
        throw new ApiError(501, 'directory_unavailable', 'Finding people needs AccessLobby, which is not connected yet.')
      const name = String(req.query.name ?? '').trim().toLowerCase()
      if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(name)) throw badRequest('invalid_name', 'Enter a test sign-in name.')
      const r = await db.query<{ id: string; display_name: string | null }>(
        `SELECT id, display_name FROM principal WHERE person_ref = $1 AND status = 'active'`,
        [`dev:${name}`],
      )
      if (!r.rows[0]) throw notFound()
      return { principalId: r.rows[0].id, name: r.rows[0].display_name ?? name }
    })

    app.post<{ Params: { scopeId: string; itemId: string } }>('/scopes/:scopeId/items/:itemId/grants', async (req, reply) => {
      const actor = actorOf(req)
      const expected = ifMatch(req.headers['if-match'])
      const body = parse(NewGrant, req.body)
      const { scopeId, itemId } = req.params
      if (body.expiresAt && new Date(body.expiresAt) <= new Date()) throw badRequest('invalid_expiry', 'Choose an expiry in the future.')
      const out = await db.tx(async (q) => {
        await requireSharing(q, actor, scopeId)
        return once(q, actor, scopeId, 'createGrant', req.headers['idempotency-key'], { itemId, expected, body }, async () => {
          await lockTree(q, scopeId)
          const file = await liveEntry(q, scopeId, itemId, member(actor, 'editor'))
          const versionId = body.versionId ?? null
          checkShare(file.kind, versionId, body.role)
          if (file.revision !== expected) throw new ApiError(412, 'stale_revision', 'This item changed since you opened it.')
          await mayBeShared(q, file, versionId)
          if (file.sensitive && body.expiresAt && new Date(body.expiresAt).getTime() > Date.now() + (MAX_SHARE_DAYS * 24 + 1) * 3600_000)
            throw badRequest('sensitive_expiry', `This is marked as sensitive, so it can be shared for at most ${MAX_SHARE_DAYS} days at a time.`)
          if (body.principalId === actor.principalId) throw badRequest('self_share', 'You already have this item.')
          const person = await q.query(`SELECT 1 FROM principal WHERE id = $1 AND status = 'active' AND kind = 'person'`, [body.principalId])
          if (person.rowCount === 0) throw notFound()
          const grant = await giveAccess(q, {
            scopeId,
            itemId: file.id,
            versionId,
            principalId: body.principalId,
            role: body.role,
            by: actor.principalId,
            expiresAt: body.expiresAt ?? null,
          })
          await q.query(
            `INSERT INTO audit_event (scope_id, actor_id, action, target_id, decision, request_id) VALUES ($1, $2, 'grant.create', $3, 'allowed', $4)`,
            [scopeId, actor.principalId, grant.id, req.id],
          )
          await noteActivity(q, scopeId, actor.principalId, 'access.granted', file.id)
          return { status: 201, body: toAccess(grant) }
        })
      })
      return reply.code(out.status).send(out.body)
    })

    app.get<{ Params: { scopeId: string; itemId: string } }>('/scopes/:scopeId/items/:itemId/access', async (req) => {
      const actor = actorOf(req)
      const { scopeId, itemId } = req.params
      return db.tx(async (q) => {
        await requireEditor(q, actor, scopeId, 'read')
        const file = await liveEntry(q, scopeId, itemId, member(actor, 'editor'))
        const r = await q.query<Grant & { name: string | null; waiting: number; opened: number }>(
          `SELECT ${GRANT_COLUMNS}, p.display_name AS name, (SELECT count(*)::int ${COPIES}) AS waiting,
             (SELECT count(*)::int FROM shared_copy s WHERE s.scope_id = g.scope_id AND s.grant_id = g.id) AS opened FROM access_grant g JOIN principal p ON p.id = g.principal_id
           WHERE g.scope_id = $1 AND g.file_id = $2 ORDER BY g.created_at DESC LIMIT 200`,
          [scopeId, file.id],
        )
        // People who can open it because a folder above it is shared with them. That ends at the folder.
        const above = await grantsAbove(q, scopeId, file.id)
        return {
          items: r.rows.map((g) => ({
            ...toAccess(g),
            ...(g.name ? { name: g.name } : {}),
            ...(grantState(g) === 'active'
              ? {}
              : { waitingDevices: g.waiting, openedDevices: g.opened, endedAt: iso(g.revoked_at ?? g.expires_at!) }),
          })),
          inherited: above.map((g) => ({ ...toAccess(g), ...(g.name ? { name: g.name } : {}), folderName: g.folder })),
        }
      })
    })

    app.delete<{ Params: { scopeId: string; itemId: string; accessId: string } }>(
      '/scopes/:scopeId/items/:itemId/access/:accessId',
      async (req, reply) => {
        const actor = actorOf(req)
        const { scopeId, itemId, accessId } = req.params
        const out = await db.tx(async (q) => {
          await requireEditor(q, actor, scopeId)
          await roleForItem(q, scopeId, itemId, member(actor, 'editor'))
          return once(q, actor, scopeId, 'revokeAccess', req.headers['idempotency-key'], { itemId, accessId }, async () => {
            await lockTree(q, scopeId)
            const grant = await loadGrant(q, scopeId, itemId, accessId)
            if (!grant.revoked_at) {
              await q.query('UPDATE access_grant SET revoked_at = now() WHERE scope_id = $1 AND id = $2', [scopeId, grant.id])
              await q.query('UPDATE storage_scope SET policy_generation = policy_generation + 1 WHERE id = $1', [scopeId])
              await emit(q, scopeId, 'grant.revoked', grant.file_id, {
                accessId: grant.id,
                ...(grant.version_id ? { versionId: grant.version_id } : {}),
              })
            }
            const gen = (await q.query<{ g: number }>('SELECT policy_generation AS g FROM storage_scope WHERE id = $1', [scopeId])).rows[0]!.g
            // Reading stopped just now. The withdrawal is complete once every browser that opened the
            // file has removed its copy (POST /v1/shared/cleared).
            const waiting = await q.query<{ opened_at: Date }>(
              `SELECT s.opened_at FROM shared_copy s WHERE s.scope_id = $1 AND s.grant_id = $2 AND s.cleared_at IS NULL ORDER BY s.opened_at`,
              [scopeId, grant.id],
            )
            const w = await q.query<{ id: string; blocked_at: Date; generation: number }>(
              `INSERT INTO withdrawal (scope_id, target_id, generation, state) VALUES ($1, $2, $3, $4)
               ON CONFLICT (scope_id, target_id, generation) DO UPDATE SET state = EXCLUDED.state
               RETURNING id, blocked_at, generation`,
              [scopeId, grant.id, gen, waiting.rows.length ? 'pending' : 'complete'],
            )
            await q.query(
              `INSERT INTO audit_event (scope_id, actor_id, action, target_id, decision, request_id) VALUES ($1, $2, 'grant.revoke', $3, 'allowed', $4)`,
              [scopeId, actor.principalId, grant.id, req.id],
            )
            await noteActivity(q, scopeId, actor.principalId, 'access.removed', grant.file_id)
            const row = w.rows[0]!
            return {
              status: 202,
              body: {
                id: row.id,
                targetId: grant.id,
                revision: row.generation,
                blockedAt: iso(row.blocked_at),
                state: waiting.rows.length ? 'pending' : 'complete',
                outstanding: waiting.rows.map((d) => ({ kind: 'device', openedAt: iso(d.opened_at) })),
              },
            }
          })
        })
        return reply.code(out.status).send(out.body)
      },
    )

    // What other people shared with me. Only live, unexpired grants on live files are listed.
    app.get<{ Querystring: Record<string, string> }>('/shared', async (req) => {
      const actor = actorOf(req)
      const p = parse(SharedQuery, req.query)
      const cursor = decodeCursor(p.cursor)
      const after = cursor && SharedAfter.safeParse(cursor)
      if (after && !after.success) throw badRequest('invalid_cursor', 'This page link is no longer valid.')
      const r = await db.query<Grant & { sort_at: string; kind: 'file' | 'folder'; revision: number; name: string; shown_version: string | null; bytes: number | null; media_type: string | null; owner: string | null; shared_at: Date; about: About | null }>(
        `SELECT ${GRANT_COLUMNS}, e.kind, e.revision, e.display_name AS name, v.id AS shown_version, c.byte_length AS bytes, c.media_type, o.display_name AS owner, g.created_at AS shared_at,
           to_char(g.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS sort_at,
           ${ABOUT}
         FROM access_grant g
         JOIN storage_scope s ON s.id = g.scope_id AND s.state = 'active'
         JOIN entry e ON e.scope_id = g.scope_id AND e.id = g.file_id AND e.state = 'active'
         LEFT JOIN file_version v ON v.scope_id = g.scope_id AND v.id = coalesce(g.version_id, ${LATEST_SAFE})
         LEFT JOIN content c ON c.scope_id = v.scope_id AND c.id = v.content_id AND c.verified_at IS NOT NULL AND ${safeSql('c')}
         JOIN principal o ON o.id = g.created_by
         WHERE g.principal_id = $1 AND ${LIVE_GRANT} AND (e.kind = 'folder' OR (c.id IS NOT NULL AND ${NOT_TAKEN_DOWN}))
           AND ($2::timestamptz IS NULL OR (g.created_at, g.id) < ($2::timestamptz, $3::uuid))
         ORDER BY g.created_at DESC, g.id DESC LIMIT $4`,
        [actor.principalId, after?.data[0] ?? null, after?.data[1] ?? null, p.limit + 1],
      )
      const rows = r.rows.slice(0, p.limit)
      const last = rows.at(-1)
      // Hide files under a trashed folder: recheck each through the same live-entry rule.
      const items = []
      for (const g of rows) {
        try {
          await liveEntry(db, g.scope_id, g.file_id, null)
        } catch (e) {
          // Only a file that is gone is left out. Any other failure fails the page: a list that
          // silently misses files would make devices drop their offline copies.
          if (e instanceof ApiError && e.status === 404) continue
          throw e
        }
        items.push({
          access: toAccess(g),
          kind: g.kind,
          name: g.name,
          // What someone who may edit it sends with a new version.
          ...(g.role === 'editor' ? { revision: g.revision } : {}),
          ...(g.shown_version ? { versionId: g.shown_version, bytes: g.bytes!, mediaType: g.media_type! } : {}),
          sharedBy: g.owner ?? '',
          sharedAt: iso(g.shared_at),
          ...withAbout(g.about),
        })
      }
      return { items, ...(r.rows.length > p.limit && last ? { nextCursor: encodeCursor([last.sort_at, last.id]) } : {}) }
    })

    // Copies this browser still has to remove: files it opened whose access has ended.
    app.get<{ Querystring: { deviceId?: string } }>('/shared/ended', async (req) => {
      const actor = actorOf(req)
      const deviceId = parse(Device, req.query.deviceId)
      const r = await db.query<{ id: string }>(
        `SELECT g.id FROM shared_copy c JOIN access_grant g ON g.scope_id = c.scope_id AND g.id = c.grant_id
         WHERE c.device_id = $1 AND c.cleared_at IS NULL AND g.principal_id = $2
           AND (g.revoked_at IS NOT NULL OR g.expires_at <= now()) ORDER BY g.id LIMIT 1000`,
        [deviceId, actor.principalId],
      )
      return { items: r.rows.map((x) => x.id) }
    })

    // This browser removed its copies of these files, or without a list, of every shared file.
    app.post('/shared/cleared', async (req, reply) => {
      const actor = actorOf(req)
      const body = parse(Cleared, req.body)
      const held = await db.query<{ scope_id: string; id: string }>(
        `SELECT g.scope_id, g.id FROM shared_copy c JOIN access_grant g ON g.scope_id = c.scope_id AND g.id = c.grant_id
         WHERE c.device_id = $1 AND c.cleared_at IS NULL AND g.principal_id = $2 AND ($3::uuid[] IS NULL OR g.id = ANY($3::uuid[]))`,
        [body.deviceId, actor.principalId, body.accessIds ?? null],
      )
      for (const g of held.rows)
        await db.tx(async (q) => {
          // One device at a time per grant, so the last one always sees it is the last.
          await q.query('SELECT 1 FROM access_grant WHERE scope_id = $1 AND id = $2 FOR UPDATE', [g.scope_id, g.id])
          await q.query('UPDATE shared_copy SET cleared_at = now() WHERE scope_id = $1 AND grant_id = $2 AND device_id = $3', [
            g.scope_id,
            g.id,
            body.deviceId,
          ])
          await q.query(
            `UPDATE withdrawal w SET state = 'complete' WHERE w.scope_id = $1 AND w.target_id = $2 AND w.state <> 'complete'
               AND NOT EXISTS (SELECT 1 FROM shared_copy s WHERE s.scope_id = $1 AND s.grant_id = $2 AND s.cleared_at IS NULL)`,
            [g.scope_id, g.id],
          )
        })
      return reply.code(204).send()
    })

    // Separate delivery route for shared files (docs/05: private, shared and public routes differ).
    app.get<{ Params: { accessId: string } }>('/shared/:accessId/content', async (req, reply) => {
      const actor = actorOf(req)
      const device = deviceOf(req.headers['x-device-id'])
      const { file, version } = await db.tx(async (q) => {
        const g = await openGrant(q, actor, req.params.accessId, 'downloader', true)
        const versionId = await shownId(q, await liveEntry(q, g.scope_id, g.file_id, null), g.version_id)
        if (!versionId) throw badRequest('not_a_file', 'This is a folder. Open it and choose a file.')
        const found = await outsideVersion(q, g.scope_id, g.file_id, versionId)
        if (device) await rememberCopy(q, g, device)
        await noteOpened(q, actor, found.file, found.version.id, 'download', req.id)
        return found
      })
      return sendVersion(req, reply, store, version, file.display_name, { scopeId: file.scope_id, kind: 'shared', sensitive: !!file.sensitive })
    })
  }
