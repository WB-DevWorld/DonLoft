import type { FastifyInstance, FastifyPluginAsync, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { noteActivity } from '../activity.ts'
import { liftSuspension } from '../account.ts'
import { actorOf, parse, type Deps } from '../app.ts'
import type { Queryable } from '../db.ts'
import { placeHold, releaseHolds } from '../holds.ts'
import { AfterTime, decodeCursor, encodeCursor, lockTree } from '../entries.ts'
import { badRequest, conflict, notFound } from '../errors.ts'
import { clientIp, enforce, RateLimiter } from '../ratelimit.ts'
import { mediaTakedown } from '../media-addresses.ts'
import { openGrant } from '../shares.ts'
import { REASONS } from '../takedown.ts'
import { resolveClientPage } from '../client-pages.ts'
import { resolveDelivery } from '../deliveries.ts'
import { openDrop } from '../drops.ts'
import { gallery } from './collections.ts'
import { resolveLink } from './links.ts'
import { operatorsOnly } from './operator.ts'
import { shownVersion } from './shared.ts'

/**
 * Abuse reports, takedowns, support lookups and reading the audit trail (docs/32-moderation.md).
 * Anyone can report what a link shows them. Staff see what they need to decide and to help: IDs,
 * types, sizes, states and times. They never get a private file's name or contents, except the name
 * a reporter saw, and a private link only when the reporter passed it on.
 */
const Reason = z.enum(REASONS)
const ReportBody = z
  .object({
    reason: Reason,
    details: z.string().trim().max(2000).optional(),
    contact: z.string().trim().max(254).optional(),
    /** One file of a gallery or delivery; without it the report is about the whole. */
    versionId: z.uuid().optional(),
    /** Let staff open this private link to check. Public pages and galleries are open to them anyway. */
    allowOpen: z.boolean().default(false),
  })
  .strict()
/** In a shared folder, `itemId` is the file the report is about. */
const SharedReport = ReportBody.extend({ itemId: z.uuid().optional() })
type Report = z.infer<typeof ReportBody>
type Target = 'file' | 'collection' | 'request' | 'delivery' | 'client'
interface Seen {
  scopeId: string
  kind: Target
  id: string
  versionId?: string
  via: 'public' | 'review' | 'gallery' | 'request' | 'shared' | 'delivery' | 'client'
  name: string
  token?: string
  reporter?: string
}

/** Open reports kept about one thing. More would only bury the others, so they are thanked and dropped. */
const MAX_OPEN = 100
const HOUR = 3600_000

const ListQuery = z.object({
  state: z.enum(['open', 'closed']).default('open'),
  cursor: z.string().min(1).max(4096).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
})
const AuditQuery = z.object({
  workspaceId: z.uuid().optional(),
  targetId: z.uuid().optional(),
  actorId: z.uuid().optional(),
  /** An action, or the first part of several: 'takedown' finds takedown.create and takedown.lift. */
  action: z.string().regex(/^[a-z._-]{1,60}$/).optional(),
  cursor: z.string().min(1).max(4096).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
})
const Id = z.object({ id: z.uuid() })
const Note = z.string().trim().max(1000)
const CloseBody = z.object({ note: Note.default('') }).strict()
const TakedownBody = z
  .object({
    kind: z.enum(['file', 'collection', 'request', 'delivery', 'client', 'workspace']),
    workspaceId: z.uuid(),
    targetId: z.uuid(),
    reason: Reason,
    /** Shown to the owner. */
    message: Note.min(1),
    /** For staff only, kept in the audit record. */
    note: Note.default(''),
    reportId: z.uuid().optional(),
  })
  .strict()

/** Names the legal hold that belongs to a block. */
const holdOf = (takedownId: string) => 'takedown:' + takedownId
const iso = (d: Date | string) => new Date(d).toISOString()
const SORT_AT = (c: string) => `to_char(${c} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS sort_at`
function page<T extends { sort_at: string; id: string }>(rows: T[], limit: number) {
  const shown = rows.slice(0, limit)
  const last = shown.at(-1)
  return { shown, next: rows.length > limit && last ? { nextCursor: encodeCursor([last.sort_at, last.id]) } : {} }
}

async function saveReport(q: Queryable, seen: Seen, r: Report) {
  const open = await q.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM abuse_report WHERE scope_id = $1 AND target_kind = $2 AND target_id = $3 AND state = 'open'`,
    [seen.scopeId, seen.kind, seen.id],
  )
  if (open.rows[0]!.n >= MAX_OPEN) return
  await q.query(
    `INSERT INTO abuse_report (scope_id, target_kind, target_id, version_id, via, name, token, reason, details, contact, reporter_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      seen.scopeId,
      seen.kind,
      seen.id,
      seen.versionId ?? null,
      seen.via,
      seen.name,
      seen.via === 'public' || seen.via === 'gallery' || r.allowOpen ? (seen.token ?? null) : null,
      r.reason,
      r.details || null,
      r.contact || null,
      seen.reporter ?? null,
    ],
  )
}

/** Forget who reported and what they wrote, half a year after the case was closed. */
export const pruneReports = (db: Queryable) =>
  db.query(
    `UPDATE abuse_report SET details = NULL, contact = NULL, token = NULL, reporter_id = NULL
     WHERE state = 'closed' AND closed_at < now() - interval '180 days'
       AND (details IS NOT NULL OR contact IS NOT NULL OR token IS NOT NULL OR reporter_id IS NOT NULL)`,
  )

export const reportRoutes =
  ({ db, config }: Deps): FastifyPluginAsync =>
  async (app) => {
    // An address may be a whole office, and one person may find several bad files.
    const reports = new RateLimiter(db, 'report', 20, HOUR)
    const received = { received: true }
    type T = { Params: { token: string } }
    const limited = (req: FastifyRequest) => enforce(reports, clientIp(req, config.clientIpHeader))

    app.post<T>('/links/:token/report', async (req, reply) => {
      await limited(req)
      const body = parse(ReportBody, req.body)
      const { link, version, name } = await resolveLink(db, req, req.params.token)
      const seen = { scopeId: link.scope_id, id: link.file_id, versionId: version.id, name, token: link.token }
      await saveReport(db, { ...seen, kind: 'file', via: link.kind }, body)
      return reply.code(201).send(received)
    })
    app.post<T>('/links/gallery/:token/report', async (req, reply) => {
      await limited(req)
      const body = parse(ReportBody, req.body)
      const g = await gallery(db, req.params.token)
      const file = body.versionId === undefined ? undefined : g.files.find((f) => f.version.id === body.versionId)
      if (body.versionId !== undefined && !file) throw notFound()
      const seen = { scopeId: g.scopeId, via: 'gallery' as const, token: req.params.token }
      await saveReport(
        db,
        file
          ? { ...seen, kind: 'file', id: file.version.file_id, versionId: file.version.id, name: file.pin.name }
          : { ...seen, kind: 'collection', id: g.id, name: g.title },
        body,
      )
      return reply.code(201).send(received)
    })
    app.post<T>('/links/drop/:token/report', async (req, reply) => {
      await limited(req)
      const body = parse(ReportBody, req.body)
      const d = await openDrop(db, req.params.token)
      await saveReport(db, { scopeId: d.scope_id, kind: 'request', id: d.id, via: 'request', name: d.title, token: req.params.token }, body)
      return reply.code(201).send(received)
    })
    app.post<T>('/links/delivery/:token/report', async (req, reply) => {
      await limited(req)
      const body = parse(ReportBody, req.body)
      const { delivery, files } = await resolveDelivery(db, req, req.params.token)
      const file = body.versionId === undefined ? undefined : files.find((f) => f.version.id === body.versionId)
      if (body.versionId !== undefined && !file) throw notFound()
      const seen = { scopeId: delivery.scope_id, via: 'delivery' as const, token: delivery.token }
      await saveReport(
        db,
        file
          ? { ...seen, kind: 'file', id: file.version.file_id, versionId: file.version.id, name: file.item.name }
          : { ...seen, kind: 'delivery', id: delivery.id, name: delivery.title },
        body,
      )
      return reply.code(201).send(received)
    })
    app.post<T>('/links/client/:token/report', async (req, reply) => {
      await limited(req)
      const body = parse(ReportBody, req.body)
      const p = await resolveClientPage(db, req, req.params.token)
      await saveReport(db, { scopeId: p.scope_id, kind: 'client', id: p.id, via: 'client', name: `${p.sender}, for ${p.name}`, token: p.token }, body)
      return reply.code(201).send(received)
    })
    // A file someone shared with the signed-in person, itself or in a folder.
    app.post<{ Params: { accessId: string } }>('/shared/:accessId/report', async (req, reply) => {
      const actor = actorOf(req)
      await limited(req)
      const { itemId, ...body } = parse(SharedReport, req.body)
      const g = await openGrant(db, actor, req.params.accessId, 'viewer')
      const { file, version } = await shownVersion(db, g, itemId ?? g.file_id)
      await saveReport(
        db,
        { scopeId: g.scope_id, kind: 'file', id: file.id, versionId: version.id, via: 'shared', name: file.display_name, reporter: actor.principalId },
        body,
      )
      return reply.code(201).send(received)
    })
  }

interface TakedownRow {
  id: string
  scope_id: string
  target_kind: Target | 'workspace'
  target_id: string
  reason: string
  message: string
  created_at: Date
  by_id: string
  by_name: string | null
}
const TAKEDOWNS = `SELECT t.id, t.scope_id, t.target_kind, t.target_id, t.reason, t.message, t.created_at,
  p.id AS by_id, p.display_name AS by_name FROM takedown t JOIN principal p ON p.id = t.created_by`
const toTakedown = (t: TakedownRow) => ({
  id: t.id,
  kind: t.target_kind,
  workspaceId: t.scope_id,
  targetId: t.target_id,
  reason: t.reason,
  message: t.message,
  createdAt: iso(t.created_at),
  by: { id: t.by_id, name: t.by_name ?? '' },
})
const activeIn = async (q: Queryable, scopeId: string) =>
  (await q.query<TakedownRow>(`${TAKEDOWNS} WHERE t.scope_id = $1 AND t.lifted_at IS NULL ORDER BY t.created_at DESC LIMIT 200`, [scopeId])).rows.map(
    toTakedown,
  )

interface ReportRow {
  id: string
  scope_id: string
  target_kind: Target
  target_id: string
  version_id: string | null
  via: string
  name: string
  token: string | null
  reason: string
  details: string | null
  contact: string | null
  state: 'open' | 'closed'
  outcome: string | null
  created_at: Date
  closed_at: Date | null
  same: number
  sort_at: string
}
/** What the list shows: nothing a customer or a reporter wrote. */
const toReport = (r: ReportRow) => ({
  id: r.id,
  workspaceId: r.scope_id,
  kind: r.target_kind,
  via: r.via,
  reason: r.reason,
  state: r.state,
  ...(r.outcome ? { outcome: r.outcome } : {}),
  createdAt: iso(r.created_at),
  ...(r.closed_at ? { closedAt: iso(r.closed_at) } : {}),
  /** Open reports about the same thing, this one included when open. */
  openReports: r.same,
})
const REPORTS = `SELECT r.*, ${SORT_AT('r.created_at')}, (SELECT count(*)::int FROM abuse_report o WHERE o.scope_id = r.scope_id
  AND o.target_kind = r.target_kind AND o.target_id = r.target_id AND o.state = 'open') AS same FROM abuse_report r`

/** Close every open report about the same thing. */
const closeReports = (q: Queryable, r: { scopeId: string; kind: string; id: string }, outcome: 'taken_down' | 'no_action', by: string) =>
  q.query(
    `UPDATE abuse_report SET state = 'closed', outcome = $4, closed_at = now(), closed_by = $5
     WHERE scope_id = $1 AND target_kind = $2 AND target_id = $3 AND state = 'open'`,
    [r.scopeId, r.kind, r.id, outcome, by],
  )

async function workspaceFor(q: Queryable, id: string) {
  const r = await q.query<{
    id: string
    kind: string
    label: string
    state: string
    created_at: Date
    used: number
    limit_bytes: number
    owner_id: string | null
    owner_name: string | null
  }>(
    `SELECT s.id, s.kind, s.label, s.state, s.created_at, q.committed_bytes AS used, q.limit_bytes, o.id AS owner_id, o.display_name AS owner_name
     FROM storage_scope s JOIN quota q ON q.scope_id = s.id
     LEFT JOIN LATERAL (SELECT p.id, p.display_name FROM scope_binding b JOIN principal p ON p.id = b.principal_id
       WHERE b.scope_id = s.id AND b.role = 'owner' AND b.status = 'active' ORDER BY p.created_at LIMIT 1) o ON true
     WHERE s.id = $1`,
    [id],
  )
  const w = r.rows[0]
  if (!w) throw notFound()
  return {
    id: w.id,
    kind: w.kind,
    label: w.label,
    state: w.state,
    createdAt: iso(w.created_at),
    usedBytes: w.used,
    limitBytes: w.limit_bytes,
    ...(w.owner_id ? { owner: { id: w.owner_id, name: w.owner_name ?? '' } } : {}),
  }
}

/** A file or folder without its name: what support needs to say what is wrong with it. */
async function fileFor(q: Queryable, scopeId: string, id: string) {
  const r = await q.query<{
    id: string
    kind: 'file' | 'folder'
    state: string
    created_at: Date
    modified_at: Date
    trashed_at: Date | null
    media_type: string | null
    byte_length: number | null
    checked: boolean
    stored: boolean
    versions: number
    people: number
    links: number
    apps: number
  }>(
    `SELECT e.id, e.kind, e.state, e.created_at, e.modified_at, e.trashed_at, c.media_type, c.byte_length, c.verified_at IS NOT NULL AS checked,
       EXISTS (SELECT 1 FROM placement p WHERE p.scope_id = c.scope_id AND p.content_id = c.id AND p.preferred AND p.status = 'verified') AS stored,
       (SELECT count(*)::int FROM file_version x WHERE x.scope_id = e.scope_id AND x.file_id = e.id AND x.removed_at IS NULL) AS versions,
       (SELECT count(DISTINCT g.principal_id)::int FROM access_grant g WHERE g.scope_id = e.scope_id AND g.file_id = e.id AND g.revoked_at IS NULL
          AND (g.expires_at IS NULL OR g.expires_at > now())) AS people,
       (SELECT count(*)::int FROM file_link l WHERE l.scope_id = e.scope_id AND l.file_id = e.id AND l.revoked_at IS NULL
          AND (l.expires_at IS NULL OR l.expires_at > now()))
         + (SELECT count(*)::int FROM delivery_item i JOIN delivery d ON d.scope_id = i.scope_id AND d.id = i.delivery_id WHERE i.scope_id = e.scope_id
          AND i.file_id = e.id AND i.removed_at IS NULL AND d.revoked_at IS NULL AND d.expires_at > now()) AS links,
       (SELECT count(*)::int FROM file_handoff h WHERE h.scope_id = e.scope_id AND h.file_id = e.id AND h.ended_at IS NULL AND h.expires_at > now()) AS apps
     FROM entry e LEFT JOIN file_version v ON v.scope_id = e.scope_id AND v.id = e.current_version_id
     LEFT JOIN content c ON c.scope_id = v.scope_id AND c.id = v.content_id WHERE e.scope_id = $1 AND e.id = $2`,
    [scopeId, id],
  )
  const f = r.rows[0]
  if (!f) return undefined
  return {
    id: f.id,
    kind: f.kind,
    state: f.state,
    createdAt: iso(f.created_at),
    updatedAt: iso(f.modified_at),
    ...(f.trashed_at ? { trashedAt: iso(f.trashed_at) } : {}),
    ...(f.media_type ? { mediaType: f.media_type } : {}),
    ...(f.byte_length === null ? {} : { bytes: f.byte_length }),
    ...(f.kind === 'file' ? { readable: f.checked && f.stored, versions: f.versions, openTo: { people: f.people, links: f.links, apps: f.apps } } : {}),
  }
}

const UPLOADS = `SELECT u.id, u.scope_id, u.file_id, u.is_new_file, u.stage, u.reason_code, u.declared_bytes, u.part_count, u.created_at, u.expires_at,
  lower(substring(u.display_name from '\\.([A-Za-z0-9]{1,8})$')) AS extension,
  (SELECT count(*)::int FROM upload_part p WHERE p.scope_id = u.scope_id AND p.upload_id = u.id AND p.stored) AS received FROM upload u`
interface UploadRow {
  id: string
  scope_id: string
  file_id: string
  is_new_file: boolean
  stage: string
  reason_code: string | null
  declared_bytes: number
  part_count: number
  received: number
  extension: string | null
  created_at: Date
  expires_at: Date
}
const toUpload = (u: UploadRow) => ({
  id: u.id,
  fileId: u.file_id,
  newFile: u.is_new_file,
  stage: u.stage,
  ...(u.reason_code ? { reason: u.reason_code } : {}),
  ...(u.extension ? { extension: u.extension } : {}),
  bytes: u.declared_bytes,
  parts: u.part_count,
  partsReceived: u.received,
  createdAt: iso(u.created_at),
  expiresAt: iso(u.expires_at),
})

interface AuditRow {
  id: string
  at: Date
  action: string
  decision: string
  scope_id: string | null
  label: string | null
  actor_id: string | null
  actor_name: string | null
  target_id: string | null
  request_id: string | null
  detail: Record<string, unknown>
  sort_at: string
}
const AUDIT = `SELECT a.id, a.at, a.action, a.decision, a.scope_id, s.label, a.actor_id, p.display_name AS actor_name, a.target_id, a.request_id, a.detail,
  ${SORT_AT('a.at')} FROM audit_event a LEFT JOIN storage_scope s ON s.id = a.scope_id LEFT JOIN principal p ON p.id = a.actor_id`
const toAudit = (a: AuditRow) => ({
  id: a.id,
  at: iso(a.at),
  action: a.action,
  decision: a.decision,
  ...(a.scope_id ? { workspace: { id: a.scope_id, label: a.label ?? '' } } : {}),
  ...(a.actor_id ? { by: { id: a.actor_id, name: a.actor_name ?? '' } } : {}),
  ...(a.target_id ? { targetId: a.target_id } : {}),
  ...(a.request_id ? { requestId: a.request_id } : {}),
  detail: a.detail,
})

export const moderationRoutes =
  ({ db, config }: Deps): FastifyPluginAsync =>
  async (app: FastifyInstance) => {
    operatorsOnly(app, config)
    const audit = (q: Queryable, req: FastifyRequest, action: string, scopeId: string | null, target: string | null, detail: object = {}) =>
      q.query(
        `INSERT INTO audit_event (scope_id, actor_id, action, target_id, decision, request_id, detail) VALUES ($1, $2, $3, $4, 'allowed', $5, $6)`,
        [scopeId, actorOf(req).principalId, action, target, req.id, JSON.stringify(detail)],
      )

    app.get('/operator/reports', async (req) => {
      const p = parse(ListQuery, req.query)
      const after = decodeCursor(p.cursor, AfterTime)
      const [r, open] = await Promise.all([
        db.query<ReportRow>(
          `${REPORTS} WHERE r.state = $1 AND ($2::timestamptz IS NULL OR (r.created_at, r.id) < ($2::timestamptz, $3::uuid))
           ORDER BY r.created_at DESC, r.id DESC LIMIT $4`,
          [p.state, after?.[0] ?? null, after?.[1] ?? null, p.limit + 1],
        ),
        db.query<{ n: number }>(`SELECT count(*)::int AS n FROM abuse_report WHERE state = 'open'`),
      ])
      const { shown, next } = page(r.rows, p.limit)
      return { open: open.rows[0]!.n, items: shown.map(toReport), ...next }
    })

    // Opening a report shows what the reporter wrote and saw, so it leaves a record.
    app.get<{ Params: { id: string } }>('/operator/reports/:id', async (req) => {
      const { id } = parse(Id, req.params)
      return db.tx(async (q) => {
        const r = (await q.query<ReportRow>(`${REPORTS} WHERE r.id = $1`, [id])).rows[0]
        if (!r) throw notFound()
        await audit(q, req, 'report.open', r.scope_id, r.id)
        const file = r.target_kind === 'file' ? await fileFor(q, r.scope_id, r.target_id) : undefined
        const page = { public: 'public', review: 'review', gallery: 'gallery', request: 'drop', delivery: 'delivery', client: 'client', shared: '' }[r.via]
        return {
          ...toReport(r),
          name: r.name,
          targetId: r.target_id,
          ...(r.version_id ? { versionId: r.version_id } : {}),
          ...(r.details ? { details: r.details } : {}),
          ...(r.contact ? { contact: r.contact } : {}),
          // The page in the web app that shows it, as #link.
          ...(r.token && page ? { link: `${page}/${r.token}` } : {}),
          workspace: await workspaceFor(q, r.scope_id),
          ...(file ? { file } : {}),
          takedowns: await activeIn(q, r.scope_id),
        }
      })
    })

    app.post<{ Params: { id: string } }>('/operator/reports/:id/dismiss', async (req, reply) => {
      const { id } = parse(Id, req.params)
      const { note } = parse(CloseBody, req.body)
      await db.tx(async (q) => {
        const r = (await q.query<ReportRow>('SELECT * FROM abuse_report WHERE id = $1 FOR UPDATE', [id])).rows[0]
        if (!r) throw notFound()
        if (r.state === 'closed') throw conflict('already_closed', 'This report is already closed.')
        await closeReports(q, { scopeId: r.scope_id, kind: r.target_kind, id: r.target_id }, 'no_action', actorOf(req).principalId)
        await audit(q, req, 'report.dismiss', r.scope_id, r.id, { reason: r.reason, targetId: r.target_id, ...(note ? { note } : {}) })
      })
      return reply.code(204).send()
    })

    app.get('/operator/takedowns', async () => ({
      items: (await db.query<TakedownRow>(`${TAKEDOWNS} WHERE t.lifted_at IS NULL ORDER BY t.created_at DESC, t.id LIMIT 500`)).rows.map(toTakedown),
    }))

    app.post('/operator/takedowns', async (req, reply) => {
      const b = parse(TakedownBody, req.body)
      const by = actorOf(req).principalId
      const made = await db.tx(async (q) => {
        const report = b.reportId
          ? (await q.query<ReportRow>('SELECT * FROM abuse_report WHERE id = $1 AND scope_id = $2', [b.reportId, b.workspaceId])).rows[0]
          : undefined
        if (b.reportId && !report) throw notFound()
        // The same lock as sharing takes, so nothing is shared between the check there and this.
        await lockTree(q, b.workspaceId)
        let digests: Uint8Array[] = []
        let title: string | undefined
        if (b.kind === 'workspace') {
          if (b.targetId !== b.workspaceId) throw badRequest('invalid_target', 'For a workspace, both IDs are the same.')
          const s = await q.query<{ state: string }>('SELECT state FROM storage_scope WHERE id = $1', [b.workspaceId])
          if (!s.rows[0] || s.rows[0].state === 'closed') throw notFound()
        } else if (b.kind === 'file') {
          const e = await q.query(`SELECT 1 FROM entry WHERE scope_id = $1 AND id = $2 AND kind = 'file' AND state <> 'purged'`, [b.workspaceId, b.targetId])
          if (!e.rowCount) throw notFound()
          const d = await q.query<{ sha256: Uint8Array }>(
            `SELECT DISTINCT c.sha256 FROM file_version v JOIN content c ON c.scope_id = v.scope_id AND c.id = v.content_id
             WHERE v.scope_id = $1 AND v.file_id = $2 AND c.byte_length > 0`,
            [b.workspaceId, b.targetId],
          )
          digests = d.rows.map((x) => x.sha256)
        } else {
          const t = await q.query<{ title: string | null }>(
            b.kind === 'collection'
              ? `SELECT coalesce(published, draft) ->> 'title' AS title FROM collection WHERE scope_id = $1 AND id = $2`
              : b.kind === 'client'
                ? 'SELECT name AS title FROM client_page WHERE scope_id = $1 AND id = $2'
                : `SELECT title FROM ${b.kind === 'request' ? 'file_request' : 'delivery'} WHERE scope_id = $1 AND id = $2`,
            [b.workspaceId, b.targetId],
          )
          if (!t.rows[0]) throw notFound()
          title = t.rows[0].title ?? ''
        }
        const r = await q.query<{ id: string }>(
          `INSERT INTO takedown (scope_id, target_kind, target_id, digests, reason, message, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (scope_id, target_kind, target_id) WHERE lifted_at IS NULL DO NOTHING RETURNING id`,
          [b.workspaceId, b.kind, b.targetId, digests, b.reason, b.message, by],
        )
        const id = r.rows[0]?.id
        if (!id) throw conflict('already_taken_down', 'This is already blocked.')
        if (b.kind === 'workspace') await q.query(`UPDATE storage_scope SET state = 'suspended' WHERE id = $1`, [b.workspaceId])
        await q.query('UPDATE storage_scope SET policy_generation = policy_generation + 1 WHERE id = $1', [b.workspaceId])
        // Sizes cached at the media edge stop at once too.
        await mediaTakedown(q, b.workspaceId, b.kind, b.targetId)
        if (b.kind !== 'workspace') await closeReports(q, { scopeId: b.workspaceId, kind: b.kind, id: b.targetId }, 'taken_down', by)
        // Evidence: the owner may move the file to Trash, and nothing deletes it for good while it is blocked.
        if (b.kind === 'file')
          await placeHold(q, {
            scopeId: b.workspaceId,
            fileId: b.targetId,
            kind: 'legal_hold',
            reason: b.reason,
            reference: holdOf(id),
            actorId: actorOf(req).principalId,
          })
        if (report) await closeReports(q, { scopeId: report.scope_id, kind: report.target_kind, id: report.target_id }, 'taken_down', by)
        await noteActivity(q, b.workspaceId, null, 'staff.blocked', b.kind === 'file' ? b.targetId : null, { kind: b.kind, message: b.message }, title)
        await audit(q, req, 'takedown.create', b.workspaceId, b.targetId, {
          takedownId: id,
          kind: b.kind,
          reason: b.reason,
          message: b.message,
          ...(b.note ? { note: b.note } : {}),
          ...(b.reportId ? { reportId: b.reportId } : {}),
        })
        return toTakedown((await q.query<TakedownRow>(`${TAKEDOWNS} WHERE t.id = $1`, [id])).rows[0]!)
      })
      return reply.code(201).send(made)
    })

    app.post<{ Params: { id: string } }>('/operator/takedowns/:id/lift', async (req, reply) => {
      const { id } = parse(Id, req.params)
      const { note } = parse(CloseBody, req.body)
      await db.tx(async (q) => {
        const where = await q.query<{ scope_id: string }>('SELECT scope_id FROM takedown WHERE id = $1', [id])
        if (!where.rows[0]) throw notFound()
        await lockTree(q, where.rows[0].scope_id)
        const r = await q.query<{ scope_id: string; target_kind: string; target_id: string }>(
          'UPDATE takedown SET lifted_at = now(), lifted_by = $2 WHERE id = $1 AND lifted_at IS NULL RETURNING scope_id, target_kind, target_id',
          [id, actorOf(req).principalId],
        )
        const t = r.rows[0]
        if (!t) throw conflict('already_lifted', 'This block was already lifted.')
        // Its owner may be closing their account: then its addresses stay closed.
        if (t.target_kind !== 'workspace' || (await liftSuspension(q, t.scope_id)))
          await mediaTakedown(q, t.scope_id, t.target_kind, t.target_id, true)
        await releaseHolds(q, { scopeId: t.scope_id, reference: holdOf(id), actorId: actorOf(req).principalId, reason: 'The block was lifted' })
        await noteActivity(q, t.scope_id, null, 'staff.unblocked', t.target_kind === 'file' ? t.target_id : null, { kind: t.target_kind })
        await audit(q, req, 'takedown.lift', t.scope_id, t.target_id, { takedownId: id, kind: t.target_kind, ...(note ? { note } : {}) })
      })
      return reply.code(204).send()
    })

    /**
     * Find what a customer is asking about, by any ID they can give (workspace, file, version, upload,
     * share or the request ID of an error) or by a link of theirs.
     */
    app.get<{ Querystring: { id?: string } }>('/operator/lookup', async (req) => {
      const given = parse(z.string().trim().min(1).max(500), req.query.id)
      // The last part of a whole address, or the code itself.
      const key = given.split(/[/#?&=\s]/).filter(Boolean).at(-1) ?? ''
      return db.tx(async (q) => {
        const uuid = z.uuid().safeParse(key).success
        let scope: string | undefined, fileId: string | undefined, uploadId: string | undefined
        let place: { kind: 'collection' | 'request' | 'delivery' | 'client'; id: string } | undefined
        let byRequest = false
        const one = async (sql: string) => (await q.query<{ scope_id: string; id: string }>(sql, [key])).rows[0]
        if (uuid) {
          const upload = await one('SELECT scope_id, id FROM upload WHERE id = $1')
          const file = upload
            ? undefined
            : ((await one('SELECT scope_id, id FROM entry WHERE id = $1')) ??
              (await one('SELECT scope_id, file_id AS id FROM file_version WHERE id = $1')) ??
              (await one('SELECT scope_id, file_id AS id FROM access_grant WHERE id = $1')))
          const rest = upload || file ? undefined : await one(`SELECT id AS scope_id, id FROM storage_scope WHERE id = $1`)
          if (upload) {
            scope = upload.scope_id
            uploadId = upload.id
            fileId = (await q.query<{ file_id: string }>('SELECT file_id FROM upload WHERE scope_id = $1 AND id = $2', [scope, uploadId])).rows[0]!.file_id
          } else if (file) {
            scope = file.scope_id
            fileId = file.id
          } else if (rest) scope = rest.id
          else {
            const a = await one('SELECT scope_id, id FROM audit_event WHERE request_id = $1 AND scope_id IS NOT NULL ORDER BY at LIMIT 1')
            byRequest = !!a
            scope = a?.scope_id
          }
        } else if (/^[A-Za-z0-9_-]{16,64}$/.test(key)) {
          const link = await one('SELECT scope_id, file_id AS id FROM file_link WHERE token = $1')
          const collection = link ? undefined : await one('SELECT scope_id, id FROM collection WHERE token = $1')
          const request = link || collection ? undefined : await one('SELECT scope_id, id FROM file_request WHERE token = $1')
          fileId = link?.id
          if (collection) place = { kind: 'collection', id: collection.id }
          if (request) place = { kind: 'request', id: request.id }
          const delivery = link || collection || request ? undefined : await one('SELECT scope_id, id FROM delivery WHERE token = $1')
          if (delivery) place = { kind: 'delivery', id: delivery.id }
          const client = link || collection || request || delivery ? undefined : await one('SELECT scope_id, id FROM client_page WHERE token = $1')
          if (client) place = { kind: 'client', id: client.id }
          scope = (link ?? collection ?? request ?? delivery ?? client)?.scope_id
        }
        if (!scope) throw notFound()
        await audit(q, req, 'support.lookup', scope, uploadId ?? fileId ?? place?.id ?? scope)
        const file = fileId ? await fileFor(q, scope, fileId) : undefined
        const uploads = await q.query<UploadRow>(
          uploadId
            ? `${UPLOADS} WHERE u.scope_id = $1 AND u.id = $2`
            : fileId
              ? `${UPLOADS} WHERE u.scope_id = $1 AND u.file_id = $2 ORDER BY u.created_at DESC LIMIT 50`
              : `${UPLOADS} WHERE u.scope_id = $1 AND u.stage <> 'ready' AND $2::uuid IS NOT NULL ORDER BY u.created_at DESC LIMIT 50`,
          [scope, uploadId ?? fileId ?? scope],
        )
        const target = uploadId ?? fileId ?? place?.id
        const records = await q.query<AuditRow>(
          byRequest
            ? `${AUDIT} WHERE a.scope_id = $1 AND a.request_id = $2 ORDER BY a.at DESC, a.id DESC LIMIT 20`
            : `${AUDIT} WHERE a.scope_id = $1 AND ($2::uuid IS NULL OR a.target_id = $2::uuid) ORDER BY a.at DESC, a.id DESC LIMIT 20`,
          [scope, byRequest ? key : (target ?? null)],
        )
        return {
          workspace: await workspaceFor(q, scope),
          ...(file ? { file } : {}),
          ...(place ? { place } : {}),
          uploads: uploads.rows.map(toUpload),
          takedowns: await activeIn(q, scope),
          records: records.rows.map(toAudit),
        }
      })
    })

    // The first page of each look leaves a record; reading on does not add another.
    app.get('/operator/audit', async (req) => {
      const p = parse(AuditQuery, req.query)
      const after = decodeCursor(p.cursor, AfterTime)
      const r = await db.query<AuditRow>(
        `${AUDIT} WHERE ($1::uuid IS NULL OR a.scope_id = $1::uuid) AND ($2::uuid IS NULL OR a.target_id = $2::uuid)
           AND ($3::uuid IS NULL OR a.actor_id = $3::uuid) AND ($4::text IS NULL OR a.action = $4 OR starts_with(a.action, $4 || '.'))
           AND ($5::timestamptz IS NULL OR (a.at, a.id) < ($5::timestamptz, $6::uuid))
         ORDER BY a.at DESC, a.id DESC LIMIT $7`,
        [p.workspaceId ?? null, p.targetId ?? null, p.actorId ?? null, p.action ?? null, after?.[0] ?? null, after?.[1] ?? null, p.limit + 1],
      )
      if (!p.cursor) await audit(db, req, 'audit.read', p.workspaceId ?? null, p.targetId ?? null, p.action ? { action: p.action } : {})
      const { shown, next } = page(r.rows, p.limit)
      return { items: shown.map(toAudit), ...next }
    })
  }
