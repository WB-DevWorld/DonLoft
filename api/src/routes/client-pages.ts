import { randomBytes } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { noteActivity } from '../activity.ts'
import { actorOf, parse, type Deps } from '../app.ts'
import { requireEditor, requireSharing, type Actor } from '../auth.ts'
import {
  DELIVERY_FOR_ALL,
  findClientPage,
  LOGO_TYPES,
  openFor,
  PAGE_COLUMNS,
  PAGE_LIVE,
  pageLogo,
  pagePass,
  REQUEST_FOR_ALL,
  resolveClientPage,
  type ClientPageRow,
} from '../client-pages.ts'
import type { Queryable } from '../db.ts'
import { member, roleForItem } from '../departments.ts'
import { liveEntry, lockTree } from '../entries.ts'
import { ApiError, badRequest, conflict, notFound } from '../errors.ts'
import { once } from '../idempotency.ts'
import { hashPassword, passwordMatches, rememberPassword } from '../linkpass.ts'
import { RateLimiter, clientIp, enforce } from '../ratelimit.ts'
import { refuseSensitive } from '../sensitive.ts'
import { blockedIn, refuseIfTakenDown, refuseTarget, type Blocked } from '../takedown.ts'
import { publicTraffic } from '../traffic.ts'
import { liveVersion, noSize, sendPicture, sendVersion, smallPicture } from './versions.ts'

/** One private page for each client: what was sent and what is asked for (docs/client-pages.md). */
const LIVE_PAGES = 500
const PAGE_ITEMS = 100
/** Pixels. The page shows it at up to half of this, sharp on a phone. */
const LOGO_WIDTH = 480
/** A logo without a small picture is sent as it is, up to this size. */
const LOGO_BYTES = 2 * 1024 ** 2

const Name = z.string().trim().min(1).max(80)
const Message = z.string().trim().max(1000)
const Password = z.string().min(6).max(128)
const Days = z.union([z.literal(30), z.literal(90), z.literal(365)])
const Logo = z.object({ itemId: z.uuid(), versionId: z.uuid() }).strict()
const Item = z.object({ kind: z.enum(['delivery', 'request']), id: z.uuid() }).strict()
const NewPage = z
  .object({
    /** The client. */
    name: Name,
    /** Who the page is from, as the client reads it. */
    sender: Name,
    message: Message.optional(),
    days: Days,
    password: Password.optional(),
    logo: Logo.optional(),
    items: z.array(Item).max(PAGE_ITEMS).default([]),
  })
  .strict()
const Change = z
  .object({
    name: Name.optional(),
    sender: Name.optional(),
    /** Empty removes it. */
    message: Message.optional(),
    /** Ends this many days from now. */
    days: Days.optional(),
    /** Null removes the password or the logo. */
    password: Password.nullable().optional(),
    logo: Logo.nullable().optional(),
  })
  .strict()
const UnlockBody = z.object({ password: z.string().min(1).max(128) }).strict()

const iso = (d: Date | string) => new Date(d).toISOString()

interface Row extends ClientPageRow {
  by_name: string | null
}
const PAGES = `SELECT ${PAGE_COLUMNS}, w.display_name AS by_name FROM client_page p JOIN principal w ON w.id = p.created_by`

/** What is on these pages, live or ended. Something that went to a department since is left out. */
async function itemsOf(q: Queryable, scopeId: string, pageIds: string[]) {
  const r = await q.query<{ page_id: string; kind: 'delivery' | 'request'; id: string; title: string; expires_at: Date; live: boolean }>(
    `SELECT x.page_id, 'delivery' AS kind, d.id, d.title, d.expires_at, d.revoked_at IS NULL AND d.expires_at > now() AS live, x.added_at
     FROM client_page_item x JOIN delivery d ON d.scope_id = x.scope_id AND d.id = x.delivery_id
     WHERE x.scope_id = $1 AND x.page_id = ANY($2::uuid[]) AND ${DELIVERY_FOR_ALL}
     UNION ALL
     SELECT x.page_id, 'request', r.id, r.title, r.expires_at, r.token IS NOT NULL AND r.expires_at > now(), x.added_at
     FROM client_page_item x JOIN file_request r ON r.scope_id = x.scope_id AND r.id = x.request_id
     WHERE x.scope_id = $1 AND x.page_id = ANY($2::uuid[]) AND ${REQUEST_FOR_ALL} ORDER BY added_at DESC, id`,
    [scopeId, pageIds],
  )
  return r.rows
}
type ItemRow = Awaited<ReturnType<typeof itemsOf>>[number]

/** The pages whose logo the client does not see now: blocked, not known to be safe, or in a department since. */
async function withoutLogo(q: Queryable, pages: Row[]) {
  const shown = new Map<string, boolean>()
  const out = new Set<string>()
  for (const p of pages) {
    if (!p.logo_version_id) continue
    // Most pages of a workspace have the same one.
    if (!shown.has(p.logo_version_id)) shown.set(p.logo_version_id, !!(await pageLogo(q, p)))
    if (!shown.get(p.logo_version_id)) out.add(p.id)
  }
  return out
}

const toPage = (p: Row, items: ItemRow[], hidden: Set<string>, blocked?: Blocked) => ({
  id: p.id,
  token: p.token,
  name: p.name,
  sender: p.sender,
  ...(p.message ? { message: p.message } : {}),
  by: { id: p.created_by, name: p.by_name ?? '' },
  createdAt: iso(p.created_at),
  expiresAt: iso(p.expires_at),
  hasPassword: !!p.password_hash,
  ...(p.logo_file_id ? { logo: { itemId: p.logo_file_id, versionId: p.logo_version_id! } } : {}),
  ...(hidden.has(p.id) ? { logoHidden: true } : {}),
  items: items
    .filter((x) => x.page_id === p.id)
    .map((x) => ({ kind: x.kind, id: x.id, title: x.title, expiresAt: iso(x.expires_at), live: x.live })),
  ...(blocked ? { takenDown: blocked } : {}),
})

const fromDepartment = () =>
  conflict('department_item', 'This belongs to a department, and everyone in the workspace who may share can open a client page. Send its own link instead.')

/** The logo has to be a picture this person may share with everyone outside. */
async function checkLogo(q: Queryable, actor: Actor, scopeId: string, logo: z.infer<typeof Logo>) {
  const { file, version } = await liveVersion(q, scopeId, logo.itemId, logo.versionId, member(actor, 'editor'))
  refuseSensitive(file)
  if (file.department_id) throw fromDepartment()
  await refuseIfTakenDown(q, scopeId, version.id)
  if (!LOGO_TYPES.includes(version.media_type)) throw badRequest('not_a_logo', 'Choose a PNG, JPEG or WebP picture.')
}

/** Put one thing on a page. The person has to be allowed to share it themselves. */
async function addItem(q: Queryable, actor: Actor, scopeId: string, pageId: string, x: z.infer<typeof Item>) {
  if (x.kind === 'delivery') {
    const d = await q.query<{ for_all: boolean }>(
      `SELECT ${DELIVERY_FOR_ALL} AS for_all FROM delivery d WHERE d.scope_id = $1 AND d.id = $2 AND d.revoked_at IS NULL AND d.expires_at > now()`,
      [scopeId, x.id],
    )
    if (!d.rows[0]) throw notFound()
    const files = await q.query<{ file_id: string }>(
      'SELECT file_id FROM delivery_item WHERE scope_id = $1 AND delivery_id = $2 AND removed_at IS NULL',
      [scopeId, x.id],
    )
    for (const f of files.rows) await liveEntry(q, scopeId, f.file_id, member(actor, 'editor'))
    if (!d.rows[0].for_all) throw fromDepartment()
  } else {
    const r = await q.query<{ folder_id: string; for_all: boolean }>(
      `SELECT r.folder_id, ${REQUEST_FOR_ALL} AS for_all FROM file_request r WHERE r.scope_id = $1 AND r.id = $2 AND r.token IS NOT NULL AND r.expires_at > now()`,
      [scopeId, x.id],
    )
    if (!r.rows[0]) throw notFound()
    await roleForItem(q, scopeId, r.rows[0].folder_id, member(actor, 'editor'))
    if (!r.rows[0].for_all) throw fromDepartment()
  }
  const n = await q.query<{ n: number }>('SELECT count(*)::int AS n FROM client_page_item WHERE scope_id = $1 AND page_id = $2', [scopeId, pageId])
  if (n.rows[0]!.n >= PAGE_ITEMS) throw conflict('page_full', `A client page can hold ${PAGE_ITEMS} things. Take one off first.`)
  await q.query(
    'INSERT INTO client_page_item (scope_id, page_id, delivery_id, request_id) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
    [scopeId, pageId, x.kind === 'delivery' ? x.id : null, x.kind === 'request' ? x.id : null],
  )
}

export const clientPageRoutes =
  ({ db, store, config }: Deps): FastifyPluginAsync =>
  async (app) => {
    type S = { scopeId: string }
    type P = S & { pageId: string }
    const ALL = '/scopes/:scopeId/client-pages'

    async function load(q: Queryable, scopeId: string, pageId: string) {
      if (!z.uuid().safeParse(pageId).success) throw notFound()
      const r = await q.query<Row>(`${PAGES} WHERE p.scope_id = $1 AND p.id = $2 AND ${PAGE_LIVE}`, [scopeId, pageId])
      if (!r.rows[0]) throw notFound()
      const blocked = await blockedIn(q, scopeId, 'client', [pageId])
      return toPage(r.rows[0], await itemsOf(q, scopeId, [pageId]), await withoutLogo(q, r.rows), blocked.get(pageId))
    }

    app.get<{ Params: S }>(ALL, async (req) => {
      const { scopeId } = req.params
      return db.tx(async (q) => {
        await requireEditor(q, actorOf(req), scopeId, 'read')
        const r = await q.query<Row>(`${PAGES} WHERE p.scope_id = $1 AND ${PAGE_LIVE} ORDER BY p.created_at DESC, p.id DESC LIMIT ${LIVE_PAGES}`, [scopeId])
        const ids = r.rows.map((p) => p.id)
        const items = await itemsOf(q, scopeId, ids)
        const blocked = await blockedIn(q, scopeId, 'client', ids)
        const hidden = await withoutLogo(q, r.rows)
        return { items: r.rows.map((p) => toPage(p, items, hidden, blocked.get(p.id))) }
      })
    })

    app.post<{ Params: S }>(ALL, async (req, reply) => {
      const actor = actorOf(req)
      const { password, ...body } = parse(NewPage, req.body)
      const { scopeId } = req.params
      // Slow on purpose, so before the tree is locked, and only for someone who may share.
      if (password) await db.tx((q) => requireSharing(q, actor, scopeId))
      const hash = password ? await hashPassword(password) : null
      const out = await db.tx(async (q) => {
        await requireSharing(q, actor, scopeId)
        // The receipt keeps a digest of the request, which must not help to guess the password.
        return once(q, actor, scopeId, 'client-page.create', req.headers['idempotency-key'], { ...body, password: !!password }, async () => {
          await lockTree(q, scopeId)
          const n = await q.query<{ n: number }>(`SELECT count(*)::int AS n FROM client_page p WHERE p.scope_id = $1 AND ${PAGE_LIVE}`, [scopeId])
          if (n.rows[0]!.n >= LIVE_PAGES) throw conflict('too_many_pages', `A workspace can have ${LIVE_PAGES} client pages at once. End one you no longer need.`)
          if (body.logo) await checkLogo(q, actor, scopeId, body.logo)
          const p = await q.query<{ id: string }>(
            `INSERT INTO client_page (scope_id, token, name, sender, message, logo_file_id, logo_version_id, password_hash, created_by, expires_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now() + make_interval(days => $10::int)) RETURNING id`,
            [
              scopeId,
              randomBytes(18).toString('base64url'),
              body.name,
              body.sender,
              body.message || null,
              body.logo?.itemId ?? null,
              body.logo?.versionId ?? null,
              hash,
              actor.principalId,
              body.days,
            ],
          )
          const id = p.rows[0]!.id
          for (const x of body.items) await addItem(q, actor, scopeId, id, x)
          await noteActivity(q, scopeId, actor.principalId, 'client.opened', null, { days: body.days }, body.name)
          return { status: 201, body: await load(q, scopeId, id) }
        })
      })
      return reply.code(out.status).send(out.body)
    })

    app.patch<{ Params: P }>(`${ALL}/:pageId`, async (req) => {
      const actor = actorOf(req)
      const body = parse(Change, req.body)
      const { scopeId, pageId } = req.params
      if (body.password) await db.tx((q) => requireSharing(q, actor, scopeId))
      const hash = body.password ? await hashPassword(body.password) : null
      return db.tx(async (q) => {
        await requireSharing(q, actor, scopeId)
        await lockTree(q, scopeId)
        await load(q, scopeId, pageId)
        await refuseTarget(q, scopeId, 'client', pageId)
        if (body.logo) await checkLogo(q, actor, scopeId, body.logo)
        await q.query(
          `UPDATE client_page p SET
             name = coalesce($3, p.name),
             sender = coalesce($4, p.sender),
             message = CASE WHEN $5 THEN $6 ELSE p.message END,
             password_hash = CASE WHEN $7 THEN $8 ELSE p.password_hash END,
             pass_key = CASE WHEN $7 THEN gen_random_uuid()::text || gen_random_uuid()::text ELSE p.pass_key END,
             logo_file_id = CASE WHEN $9 THEN $10::uuid ELSE p.logo_file_id END,
             logo_version_id = CASE WHEN $9 THEN $11::uuid ELSE p.logo_version_id END,
             expires_at = CASE WHEN $12::int IS NULL THEN p.expires_at ELSE now() + make_interval(days => $12::int) END
           WHERE p.scope_id = $1 AND p.id = $2`,
          [
            scopeId,
            pageId,
            body.name ?? null,
            body.sender ?? null,
            body.message !== undefined,
            body.message || null,
            body.password !== undefined,
            hash,
            body.logo !== undefined,
            body.logo?.itemId ?? null,
            body.logo?.versionId ?? null,
            body.days ?? null,
          ],
        )
        return load(q, scopeId, pageId)
      })
    })

    app.post<{ Params: P }>(`${ALL}/:pageId/items`, async (req) => {
      const actor = actorOf(req)
      const body = parse(Item, req.body)
      const { scopeId, pageId } = req.params
      return db.tx(async (q) => {
        await requireSharing(q, actor, scopeId)
        await lockTree(q, scopeId)
        await load(q, scopeId, pageId)
        await refuseTarget(q, scopeId, 'client', pageId)
        await addItem(q, actor, scopeId, pageId, body)
        return load(q, scopeId, pageId)
      })
    })

    // Taking away needs less than sharing: an editor whose team no longer lets them share can.
    app.delete<{ Params: P & { linkedId: string } }>(`${ALL}/:pageId/items/:linkedId`, async (req, reply) => {
      const { scopeId, pageId, linkedId } = req.params
      if (!z.uuid().safeParse(linkedId).success) throw notFound()
      await db.tx(async (q) => {
        await requireEditor(q, actorOf(req), scopeId)
        await lockTree(q, scopeId)
        await load(q, scopeId, pageId)
        await q.query('DELETE FROM client_page_item WHERE scope_id = $1 AND page_id = $2 AND $3::uuid IN (delivery_id, request_id)', [scopeId, pageId, linkedId])
      })
      return reply.code(204).send()
    })

    app.delete<{ Params: P }>(`${ALL}/:pageId`, async (req, reply) => {
      const actor = actorOf(req)
      const { scopeId, pageId } = req.params
      if (!z.uuid().safeParse(pageId).success) throw notFound()
      await db.tx(async (q) => {
        await requireEditor(q, actor, scopeId)
        await lockTree(q, scopeId)
        const was = await q.query<{ name: string }>(
          'UPDATE client_page SET revoked_at = now() WHERE scope_id = $1 AND id = $2 AND revoked_at IS NULL RETURNING name',
          [scopeId, pageId],
        )
        if (was.rows[0]) await noteActivity(q, scopeId, actor.principalId, 'client.ended', null, {}, was.rows[0].name)
        else if (!(await q.query('SELECT 1 FROM client_page WHERE scope_id = $1 AND id = $2', [scopeId, pageId])).rowCount) throw notFound()
      })
      return reply.code(204).send()
    })

    // From here on: anyone with the link.
    const secure = config.authMode !== 'dev'
    const triesHere = new RateLimiter(db, 'client-password', 10, 10 * 60_000)
    const triesAll = new RateLimiter(db, 'client-password-all', 200, 3600_000)
    type T = { token: string }

    app.post<{ Params: T }>('/links/client/:token/unlock', async (req, reply) => {
      const { password } = parse(UnlockBody, req.body)
      const p = await findClientPage(db, req.params.token)
      if (p.password_hash) {
        await enforce(triesHere, `${p.id}:${clientIp(req, config.clientIpHeader)}`)
        await enforce(triesAll, p.id)
        if (!(await passwordMatches(password, p.password_hash))) throw new ApiError(403, 'password_wrong', 'That password is not right.')
        rememberPassword(reply, pagePass(p), secure)
      }
      return reply.code(204).send()
    })

    app.get<{ Params: T }>('/links/client/:token', async (req) => {
      const p = await resolveClientPage(db, req, req.params.token)
      const { sent, asked } = await openFor(db, p)
      return {
        name: p.name,
        sender: p.sender,
        ...(p.message ? { message: p.message } : {}),
        logo: !!(await pageLogo(db, p)),
        expiresAt: iso(p.expires_at),
        deliveries: sent.map((d) => ({
          token: d.token,
          title: d.title,
          sentAt: iso(d.created_at),
          expiresAt: iso(d.expires_at),
          files: d.files,
          answers: d.answers,
          ...(d.answers && d.answer ? { lastAnswer: d.answer } : {}),
        })),
        requests: asked.map((r) => ({ token: r.token, title: r.title, expiresAt: iso(r.expires_at) })),
      }
    })

    app.get<{ Params: T }>('/links/client/:token/logo', async (req, reply) => {
      const p = await resolveClientPage(db, req, req.params.token)
      const logo = await pageLogo(db, p)
      if (!logo) throw notFound()
      await publicTraffic(db, config, p.scope_id)
      const usage = { scopeId: p.scope_id, kind: 'links' as const }
      const small = await smallPicture(db, p.scope_id, logo.id, LOGO_WIDTH).catch((e) => {
        if (e instanceof ApiError && (e.code === 'no_size' || e.code === 'preview_pending')) return null
        throw e
      })
      if (small) return sendPicture(req, reply, store, small, usage)
      if (Number(logo.byte_length) > LOGO_BYTES) throw noSize()
      return sendVersion(req, reply, store, logo, 'logo', usage, true)
    })
  }
