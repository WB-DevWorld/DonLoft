import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { noteActivity } from '../activity.ts'
import { actorOf, parse, type Deps } from '../app.ts'
import { requireEditor, requireRole, requireSharing } from '../auth.ts'
import type { Queryable } from '../db.ts'
import { inDepartment, member, roleForItem } from '../departments.ts'
import { decodeCursor, encodeCursor, liveEntry, lockTree } from '../entries.ts'
import { ApiError, badRequest, conflict, notFound } from '../errors.ts'
import { emit, endHandoffs } from '../events.ts'
import { once } from '../idempotency.ts'
import { answerPick, openPick } from './picks.ts'
import { recordsFor } from './references.ts'
import { HANDOFF_DAYS, noteOpened } from '../sensitive.ts'
import { outsideVersion, refuseIfTakenDown } from '../takedown.ts'
import { liveVersion, sendVersion } from './versions.ts'

/**
 * Handing one version of a file to a connected app (docs/31-apps.md). People choose the file, the
 * app and an end date; the app finds it under /received in its own scope and downloads it.
 */
const NewHandoff = z
  .object({
    appId: z.uuid(),
    versionId: z.uuid(),
    note: z.string().trim().min(1).max(160).optional(),
    days: z.union([z.literal(1), z.literal(7), z.literal(30), z.literal(90)]),
    /** The app asked for it (routes/picks.ts). */
    pickId: z.uuid().optional(),
  })
  .strict()
const Page = z.object({
  cursor: z.string().min(1).max(4096).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
})
/** The last row's sort key: when it was handed over, as PostgreSQL writes it, and its ID. */
const After = z.tuple([z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/), z.uuid()])
const SORT_AT = `to_char(h.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS sort_at`
const iso = (d: Date | string) => new Date(d).toISOString()

const cursorOf = (value: string | undefined) => {
  const c = decodeCursor(value)
  if (!c) return null
  const r = After.safeParse(c)
  if (!r.success) throw badRequest('invalid_cursor', 'This page link is no longer valid.')
  return r.data
}

/**
 * Whether an app (a) may get files from a person: they connected it themselves, or the server names
 * it for everyone (DONLOFT_SHARED_APPS, by AccessLobby ID). Asked again whenever the app looks.
 */
const offered = (person: string, shared: string) => `(a.accesslobby_id = ANY(${shared}::uuid[]) OR EXISTS (
  SELECT 1 FROM scope_binding o WHERE o.scope_id = a.scope_id AND o.principal_id = ${person} AND o.role = 'owner' AND o.status = 'active'))`

/** Only an app that has really signed in, and still can, is ready. */
export const APP_STATE = (person: string, shared: string) => `CASE
  WHEN a.state = 'off' OR s.state <> 'active' OR NOT ${offered(person, shared)} THEN 'off'
  WHEN a.last_seen_at IS NULL THEN 'waiting'
  WHEN a.identity_ends_at <= now() THEN 'ended'
  ELSE 'ready' END`

const VERSION_NUMBER = `(SELECT count(*)::int FROM file_version w JOIN file_version v ON v.scope_id = h.scope_id AND v.id = h.version_id
  WHERE w.scope_id = h.scope_id AND w.file_id = h.file_id AND w.sequence <= v.sequence) AS version_number`

interface HandoffRow {
  id: string
  file_id: string
  file_name: string
  version_id: string
  version_number: number
  app_id: string
  app_name: string
  app_state: string
  note: string | null
  by_id: string
  by_name: string | null
  created_at: Date
  expires_at: Date
  ended_at: Date | null
  fetched_at: Date | null
  sort_at: string
}
const SELECT = `SELECT h.id, h.file_id, e.display_name AS file_name, h.version_id, ${VERSION_NUMBER}, h.app_scope_id AS app_id,
    s.label AS app_name, ${APP_STATE('h.created_by', '$2')} AS app_state, h.note, h.created_by AS by_id, p.display_name AS by_name,
    h.created_at, h.expires_at, h.ended_at, h.fetched_at, ${SORT_AT}
  FROM file_handoff h JOIN entry e ON e.scope_id = h.scope_id AND e.id = h.file_id
  JOIN connected_app a ON a.scope_id = h.app_scope_id JOIN storage_scope s ON s.id = a.scope_id
  JOIN principal p ON p.id = h.created_by`
const toHandoff = (h: HandoffRow, records: { label: string; url?: string }[] = []) => ({
  id: h.id,
  fileId: h.file_id,
  fileName: h.file_name,
  versionId: h.version_id,
  versionNumber: h.version_number,
  app: { id: h.app_id, name: h.app_name, state: h.app_state },
  ...(h.note ? { note: h.note } : {}),
  state: h.ended_at ? 'ended' : h.expires_at <= new Date() ? 'expired' : 'active',
  by: { id: h.by_id, name: h.by_name ?? '' },
  createdAt: iso(h.created_at),
  expiresAt: iso(h.expires_at),
  ...(h.ended_at ? { endedAt: iso(h.ended_at) } : {}),
  ...(h.fetched_at ? { fetchedAt: iso(h.fetched_at) } : {}),
  ...(records.length ? { records } : {}),
})

/** The apps that can download these files now, for the owner's listing. */
export async function handoffsFor(q: Queryable, scopeId: string, ids: string[]) {
  const out = new Map<string, object[]>()
  if (!ids.length) return out
  const r = await q.query<HandoffRow>(
    `SELECT h.id, h.file_id, h.version_id, ${VERSION_NUMBER}, s.label AS app_name, h.note, h.expires_at
     FROM file_handoff h JOIN storage_scope s ON s.id = h.app_scope_id
     WHERE h.scope_id = $1 AND h.file_id = ANY($2::uuid[]) AND h.ended_at IS NULL AND h.expires_at > now()
     ORDER BY h.created_at, h.id`,
    [scopeId, ids],
  )
  const records = await recordsFor(q, scopeId, r.rows.map((h) => h.id))
  for (const h of r.rows)
    out.set(h.file_id, [
      ...(out.get(h.file_id) ?? []),
      {
        id: h.id,
        appName: h.app_name,
        versionId: h.version_id,
        versionNumber: h.version_number,
        ...(h.note ? { note: h.note } : {}),
        expiresAt: iso(h.expires_at),
        ...(records.has(h.id) ? { records: records.get(h.id) } : {}),
      },
    ])
  return out
}

export const handoffRoutes =
  ({ db, config, store }: Deps): FastifyPluginAsync =>
  async (app) => {
    const shared = () => config.sharedApps
    const audit = (q: Queryable, scopeId: string, principalId: string, action: string, id: string, requestId: string) =>
      q.query(
        `INSERT INTO audit_event (scope_id, actor_id, action, target_id, decision, request_id) VALUES ($1, $2, $3, $4, 'allowed', $5)`,
        [scopeId, principalId, action, id, requestId],
      )

    app.get('/handoff-apps', async (req) => {
      const actor = actorOf(req)
      const r = await db.query<{ id: string; name: string; state: string; last_seen_at: Date | null }>(
        `SELECT a.scope_id AS id, s.label AS name, ${APP_STATE('$1', '$2')} AS state, a.last_seen_at
         FROM connected_app a JOIN storage_scope s ON s.id = a.scope_id
         WHERE s.state = 'active' AND ${offered('$1', '$2')} ORDER BY lower(s.label), a.scope_id`,
        [actor.principalId, shared()],
      )
      return {
        items: r.rows.map((a) => ({
          id: a.id,
          name: a.name,
          state: a.state,
          ...(a.last_seen_at ? { lastSeenAt: iso(a.last_seen_at) } : {}),
        })),
      }
    })

    app.post<{ Params: { scopeId: string; itemId: string } }>('/scopes/:scopeId/items/:itemId/handoffs', async (req, reply) => {
      const actor = actorOf(req)
      const body = parse(NewHandoff, req.body)
      const { scopeId, itemId } = req.params
      const out = await db.tx(async (q) => {
        await requireSharing(q, actor, scopeId)
        return once(q, actor, scopeId, 'createHandoff', req.headers['idempotency-key'], { itemId, body }, async () => {
          await lockTree(q, scopeId)
          const file = await liveEntry(q, scopeId, itemId, member(actor, 'editor'))
          if (file.kind !== 'file') throw badRequest('not_a_file', 'Only files can be handed to an app.')
          const { version } = await liveVersion(q, scopeId, file.id, body.versionId, null)
          await refuseIfTakenDown(q, scopeId, body.versionId)
          const to = await q.query<{ name: string; state: string }>(
            `SELECT s.label AS name, ${APP_STATE('$1', '$2')} AS state FROM connected_app a JOIN storage_scope s ON s.id = a.scope_id
             WHERE a.scope_id = $3 AND ${offered('$1', '$2')}`,
            [actor.principalId, shared(), body.appId],
          )
          const target = to.rows[0]
          if (!target) throw notFound()
          if (target.state !== 'ready') throw conflict('app_not_ready', `${target.name} can’t receive files now. It is not connected.`)
          const pick = body.pickId ? await openPick(q, body.pickId, body.appId, version.media_type) : null
          // Handing the same version to the same app again replaces the earlier end date and note.
          // What the app's records use it for moves along.
          const old = await q.query<{ id: string }>(
            `SELECT id FROM file_handoff WHERE scope_id = $1 AND version_id = $2 AND app_scope_id = $3 AND ended_at IS NULL FOR UPDATE`,
            [scopeId, body.versionId, body.appId],
          )
          await endHandoffs(q, 'h.scope_id = $1 AND h.id = ANY($2::uuid[])', [scopeId, old.rows.map((x) => x.id)])
          const made = await q.query<{ id: string }>(
            `INSERT INTO file_handoff (scope_id, file_id, version_id, app_scope_id, note, created_by, expires_at)
             VALUES ($1, $2, $3, $4, $5, $6, now() + make_interval(days => $7::int)) RETURNING id`,
            [scopeId, file.id, body.versionId, body.appId, body.note ?? pick?.note ?? null, actor.principalId, file.sensitive ? Math.min(body.days, HANDOFF_DAYS) : body.days],
          )
          const id = made.rows[0]!.id
          await q.query('UPDATE file_reference SET handoff_id = $3 WHERE handoff_scope_id = $1 AND handoff_id = ANY($2::uuid[])', [
            scopeId,
            old.rows.map((x) => x.id),
            id,
          ])
          if (pick) await answerPick(q, pick, scopeId, id)
          await emit(q, body.appId, 'handoff.created', id, {
            ...(old.rows[0] ? { replaces: old.rows[0].id } : {}),
            ...(pick ? { pickId: pick.id } : {}),
          })
          await audit(q, scopeId, actor.principalId, 'handoff.create', id, req.id)
          await noteActivity(q, scopeId, actor.principalId, 'handoff.created', file.id, { app: target.name })
          const h = await q.query<HandoffRow>(`${SELECT} WHERE h.scope_id = $1 AND h.id = $3`, [scopeId, shared(), id])
          return { status: 201, body: toHandoff(h.rows[0]!, (await recordsFor(q, scopeId, [id])).get(id)) }
        })
      })
      return reply.code(out.status).send(out.body)
    })

    // What this workspace handed over, ended ones included, newest first.
    app.get<{ Params: { scopeId: string }; Querystring: Record<string, string> }>('/scopes/:scopeId/handoffs', async (req) => {
      const actor = actorOf(req)
      const p = parse(Page, req.query)
      const after = cursorOf(p.cursor)
      return db.tx(async (q) => {
        await requireEditor(q, actor, req.params.scopeId, 'read')
        const r = await q.query<HandoffRow>(
          `${SELECT} WHERE h.scope_id = $1 AND ($3::timestamptz IS NULL OR (h.created_at, h.id) < ($3::timestamptz, $4::uuid))
             AND ${inDepartment('e.scope_id', 'e.department_id', '$6')}
           ORDER BY h.created_at DESC, h.id DESC LIMIT $5`,
          [req.params.scopeId, shared(), after?.[0] ?? null, after?.[1] ?? null, p.limit + 1, actor.principalId],
        )
        const rows = r.rows.slice(0, p.limit)
        const last = rows.at(-1)
        const records = await recordsFor(q, req.params.scopeId, rows.map((h) => h.id))
        return {
          items: rows.map((h) => toHandoff(h, records.get(h.id))),
          ...(r.rows.length > p.limit && last ? { nextCursor: encodeCursor([last.sort_at, last.id]) } : {}),
        }
      })
    })

    app.delete<{ Params: { scopeId: string; handoffId: string } }>('/scopes/:scopeId/handoffs/:handoffId', async (req, reply) => {
      const actor = actorOf(req)
      const { scopeId, handoffId } = req.params
      await db.tx(async (q) => {
        await requireEditor(q, actor, scopeId)
        const id = z.uuid().safeParse(handoffId)
        if (!id.success) throw notFound()
        const h = await q.query<{ file_id: string; ended_at: Date | null; app: string }>(
          `SELECT h.file_id, h.ended_at, s.label AS app FROM file_handoff h JOIN storage_scope s ON s.id = h.app_scope_id
           WHERE h.scope_id = $1 AND h.id = $2 FOR UPDATE OF h`,
          [scopeId, id.data],
        )
        const row = h.rows[0]
        if (!row) throw notFound()
        await roleForItem(q, scopeId, row.file_id, member(actor, 'editor'))
        if (row.ended_at) return
        await endHandoffs(q, 'h.scope_id = $1 AND h.id = $2', [scopeId, id.data])
        await audit(q, scopeId, actor.principalId, 'handoff.end', id.data, req.id)
        await noteActivity(q, scopeId, actor.principalId, 'handoff.ended', row.file_id, { app: row.app })
      })
      return reply.code(204).send()
    })

    /*
     * The app's side. scopeId is the app's own storage. The person who owns that storage gets 404:
     * the file was given to the app, not to whoever connected it.
     */
    const OPEN = `FROM file_handoff h JOIN connected_app a ON a.scope_id = h.app_scope_id
      JOIN storage_scope f ON f.id = h.scope_id AND f.state = 'active'
      JOIN storage_scope o ON o.id = h.app_scope_id AND o.state = 'active'
      WHERE h.app_scope_id = $1 AND h.ended_at IS NULL AND h.expires_at > now() AND ${offered('h.created_by', '$2')}`

    app.get<{ Params: { scopeId: string }; Querystring: Record<string, string> }>('/scopes/:scopeId/received', async (req) => {
      const actor = actorOf(req)
      if (!actor.app) throw notFound()
      const p = parse(Page, req.query)
      const after = cursorOf(p.cursor)
      return db.tx(async (q) => {
        await requireRole(q, actor, req.params.scopeId, 'viewer')
        const r = await q.query<HandoffRow & { scope_id: string }>(
          `SELECT h.scope_id, h.id, h.file_id, h.version_id, h.note, h.created_at, h.expires_at, h.fetched_at, ${SORT_AT},
             (SELECT display_name FROM principal WHERE id = h.created_by) AS by_name
           ${OPEN} AND ($3::timestamptz IS NULL OR (h.created_at, h.id) > ($3::timestamptz, $4::uuid))
           ORDER BY h.created_at, h.id LIMIT $5`,
          [req.params.scopeId, shared(), after?.[0] ?? null, after?.[1] ?? null, p.limit + 1],
        )
        const rows = r.rows.slice(0, p.limit)
        const items = []
        for (const h of rows) {
          let found
          try {
            found = await outsideVersion(q, h.scope_id, h.file_id, h.version_id)
          } catch (e) {
            // Only a file that is gone, or that may not be opened, is left out.
            if (e instanceof ApiError && (e.status === 404 || e.status === 409)) continue
            throw e
          }
          items.push({
            id: h.id,
            name: found.file.display_name,
            bytes: found.version.byte_length,
            sha256: Buffer.from(found.version.sha256).toString('hex'),
            mediaType: found.version.media_type,
            ...(h.note ? { note: h.note } : {}),
            from: h.by_name ?? '',
            createdAt: iso(h.created_at),
            expiresAt: iso(h.expires_at),
            fetched: !!h.fetched_at,
          })
        }
        const last = rows.at(-1)
        return { items, ...(r.rows.length > p.limit && last ? { nextCursor: encodeCursor([last.sort_at, last.id]) } : {}) }
      })
    })

    app.get<{ Params: { scopeId: string; handoffId: string } }>('/scopes/:scopeId/received/:handoffId/content', async (req, reply) => {
      const actor = actorOf(req)
      if (!actor.app) throw notFound()
      const { file, version } = await db.tx(async (q) => {
        await requireRole(q, actor, req.params.scopeId, 'viewer')
        const id = z.uuid().safeParse(req.params.handoffId)
        if (!id.success) throw notFound()
        // The lock and the mark are one step with the check, so nothing is fetched unseen after it ended.
        const r = await q.query<{ scope_id: string; file_id: string; version_id: string }>(
          `SELECT h.scope_id, h.file_id, h.version_id ${OPEN} AND h.id = $3 FOR UPDATE OF h`,
          [req.params.scopeId, shared(), id.data],
        )
        const h = r.rows[0]
        if (!h) throw notFound()
        const found = await outsideVersion(q, h.scope_id, h.file_id, h.version_id)
        if (req.method !== 'HEAD')
          await q.query('UPDATE file_handoff SET fetched_at = now() WHERE scope_id = $1 AND id = $2 AND fetched_at IS NULL', [h.scope_id, id.data])
        await noteOpened(q, actor, found.file, found.version.id, 'download', req.id)
        return found
      })
      return sendVersion(req, reply, store, version, file.display_name, { scopeId: file.scope_id, kind: 'shared', sensitive: !!file.sensitive })
    })
  }
