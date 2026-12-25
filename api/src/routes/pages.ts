import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { actorOf, parse, type Deps } from '../app.ts'
import { requireEditor, requireRole, requireSharing, type Actor } from '../auth.ts'
import type { Queryable } from '../db.ts'
import { member, roleFor, roleForItem } from '../departments.ts'
import { ApiError, badRequest, notFound } from '../errors.ts'
import type { Meter } from '../meter.ts'
import { frameAncestors, goneHtml, pageHtml, pagePolicy, pageSettings, siteOrigin, type PublicPage, type Shown } from '../pages.ts'
import { PHOTO_PROFILE } from '../renditions.ts'
import { readObject } from '../storage.ts'
import { overTraffic, publicDailyLimit, publicTraffic, publicTrafficToday } from '../traffic.ts'
import { gallery } from './collections.ts'
import { resolveLink } from './links.ts'
import type { VersionRow } from './versions.ts'

/**
 * Public pages (migrations 0053 and 0057): what the owner chose for a published file or collection,
 * and the page itself as plain HTML at /p/{token}, and at /embed/{token} for other websites.
 */
const words = (max: number) => z.string().trim().max(max).nullable().default(null)
const SettingsBody = z
  .object({
    title: words(120),
    description: words(1000),
    alt: words(300),
    searchable: z.boolean(),
    embed: z.enum(['off', 'sites', 'anywhere']),
    sites: z.array(z.string().max(300)).max(20).default([]),
  })
  .strict()

/** Pictures every browser shows. Others are offered as a download only. */
const SHOWN = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'])
const SOURCES = { own: 'Made by the owner', ai: 'Made with AI', licensed: 'Used under a licence', creator: 'Given by its creator' }

async function livePage(q: Queryable, actor: Actor, scopeId: string, token: string) {
  const r = await q.query<{ kind: 'file' | 'gallery'; file_id: string | null }>(
    `SELECT 'file' AS kind, file_id FROM file_link WHERE token = $2 AND scope_id = $1 AND kind = 'public' AND revoked_at IS NULL
     UNION ALL SELECT 'gallery', NULL FROM collection WHERE token = $2 AND scope_id = $1 AND published IS NOT NULL`,
    [scopeId, token],
  )
  if (!r.rows[0]) throw notFound()
  const who = member(actor, 'editor')
  await (r.rows[0].file_id ? roleForItem(q, scopeId, r.rows[0].file_id, who) : roleFor(q, scopeId, null, who))
  return r.rows[0].kind
}

/** Which size of a picture a page shows; pages never load the original when a smaller copy exists. */
async function pictureOf(q: Queryable, scopeId: string, versionId: string, width: number) {
  const r = await q.query<{ media_type: string; byte_length: number; account_id: string; locator: string }>(
    `SELECT r.media_type, r.byte_length, r.account_id, r.locator FROM rendition r
     JOIN file_version v ON v.scope_id = r.scope_id AND v.content_id = r.content_id
     WHERE v.scope_id = $1 AND v.id = $2 AND r.profile = $3
     ORDER BY (r.width <= $4) DESC, CASE WHEN r.width <= $4 THEN -r.width ELSE r.width END LIMIT 1`,
    [scopeId, versionId, PHOTO_PROFILE, width],
  )
  return r.rows[0]
}

export const pageRoutes =
  ({ db, config }: Deps): FastifyPluginAsync =>
  async (app) => {
    type P = { scopeId: string; token: string }
    const PATH = '/scopes/:scopeId/pages/:token'
    async function managed(q: Queryable, actor: Actor, scopeId: string, token: string) {
      const kind = await livePage(q, actor, scopeId, token)
      const s = await pageSettings(q, token)
      const seen = await q.query<{ today: number; month: number; total: number; embeds: number }>(
        `SELECT coalesce(sum(views) FILTER (WHERE day = (now() AT TIME ZONE 'UTC')::date), 0)::int AS today,
           coalesce(sum(views) FILTER (WHERE day > (now() AT TIME ZONE 'UTC')::date - 30), 0)::int AS month,
           coalesce(sum(views), 0)::int AS total, coalesce(sum(embeds), 0)::int AS embeds
         FROM page_view WHERE token = $1`,
        [token],
      )
      const v = seen.rows[0]!
      const limit = await publicDailyLimit(q, config)
      return {
        token,
        kind,
        ...s,
        views: { today: v.today, last30Days: v.month, total: v.total, embedded: v.embeds },
        traffic: { bytesToday: await publicTrafficToday(q, scopeId), ...(limit ? { dailyLimit: limit } : {}) },
      }
    }
    app.get<{ Params: P }>(PATH, async (req) => {
      const actor = actorOf(req)
      return db.tx(async (q) => {
        await requireEditor(q, actor, req.params.scopeId)
        return managed(q, actor, req.params.scopeId, req.params.token)
      })
    })
    app.put<{ Params: P }>(PATH, async (req) => {
      const actor = actorOf(req)
      const body = parse(SettingsBody, req.body)
      const { scopeId, token } = req.params
      const sites = body.sites.map((s) => {
        const origin = siteOrigin(s)
        if (!origin) throw badRequest('invalid_site', `“${s.slice(0, 80)}” is not a website address. Write it like example.com.`)
        return origin
      })
      if (body.embed === 'sites' && !sites.length) throw badRequest('sites_required', 'Name at least one website that may show the page.')
      return db.tx(async (q) => {
        await requireSharing(q, actor, scopeId)
        const kind = await livePage(q, actor, scopeId, token)
        if (kind === 'gallery' && (body.title || body.description || body.alt))
          throw badRequest('set_in_collection', 'The title and description of a collection are changed in the collection.')
        await q.query(
          `INSERT INTO public_page (token, scope_id, title, description, alt, searchable, embed, sites)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (token) DO UPDATE SET title = $3, description = $4, alt = $5, searchable = $6, embed = $7, sites = $8, updated_at = now()`,
          [token, scopeId, body.title || null, body.description || null, body.alt || null, body.searchable, body.embed, [...new Set(sites)]],
        )
        return managed(q, actor, scopeId, token)
      })
    })
  }

/** Without /v1 in front, because people and search engines see these addresses. */
export const publicPageRoutes =
  ({ db, store, config }: Deps, meter: Meter): FastifyPluginAsync =>
  async (app) => {
    /** A published file or collection. A review link never becomes a page. */
    async function open(q: Queryable, req: FastifyRequest, token: string) {
      const isFile = await q.query(`SELECT 1 FROM file_link WHERE token = $1 AND kind = 'public'`, [token])
      if (!isFile.rowCount) {
        const g = await gallery(q, token)
        return { gallery: true, scopeId: g.scopeId, title: g.title, description: g.description, files: g.files.map((f) => ({ name: f.pin.name, version: f.version })) }
      }
      const { link, version, name } = await resolveLink(q, req, token)
      return { gallery: false, scopeId: link.scope_id, title: name, description: '', files: [{ name, version: version as VersionRow }] }
    }
    type Opened = Awaited<ReturnType<typeof open>>

    async function page(o: Opened, token: string): Promise<PublicPage & { settings: Awaited<ReturnType<typeof pageSettings>> }> {
      const s = await pageSettings(db, token)
      const files: Shown[] = []
      for (const { name, version: v } of o.files) {
        const about = v.about ?? undefined
        const picture = SHOWN.has(v.media_type) || !!(await pictureOf(db, o.scopeId, v.id, 720))
        files.push({
          name,
          mediaType: v.media_type,
          bytes: Number(v.byte_length),
          alt: (!o.gallery && s.alt) || about?.description || name,
          source: [about?.origin && SOURCES[about.origin], about?.credit && 'Credit: ' + about.credit, about?.licence].filter(Boolean).join(' · '),
          transcript: about?.transcript,
          content: o.gallery ? `/v1/links/gallery/${token}/files/${v.id}` : `/v1/links/${token}/content?version=${v.id}`,
          ...(picture ? { picture: `/p/${token}/picture/${v.id}` } : {}),
        })
      }
      return {
        token,
        settings: s,
        gallery: o.gallery,
        title: (!o.gallery && s.title) || o.title,
        description: (!o.gallery && (s.description || o.files[0]!.version.about?.description)) || o.description,
        files,
        searchable: s.searchable,
        resting: await overTraffic(db, config, o.scopeId),
      }
    }

    const html = (reply: FastifyReply, code: number, ancestors: string, body: string) =>
      reply.code(code).header('Content-Type', 'text/html; charset=utf-8').header('Content-Security-Policy', pagePolicy(ancestors)).send(body)

    async function show(req: FastifyRequest<{ Params: { token: string } }>, reply: FastifyReply, embed: boolean) {
      const { token } = req.params
      try {
        const o = await open(db, req, token)
        const p = await page(o, token)
        const ancestors = embed ? frameAncestors(p.settings) : "'none'"
        if (embed && p.settings.embed === 'off')
          return html(reply, 404, "'none'", goneHtml('Its owner does not let other websites show it.'))
        if (p.searchable && !embed) reply.header('X-Robots-Tag', 'index, follow')
        if (req.method !== 'HEAD') meter.view({ token, scopeId: o.scopeId, embed })
        return html(reply, 200, ancestors, pageHtml(p, config.siteUrl, embed))
      } catch (e) {
        // The file is still being checked for viruses, or did not pass. Visitors are not told which one failed.
        if (e instanceof ApiError && e.code === 'being_checked')
          return html(reply.header('Retry-After', '30'), 409, "'none'", goneHtml('This file is being checked for viruses. Try again in a minute.'))
        if (!(e instanceof ApiError) || (e.status !== 404 && e.code !== 'file_blocked')) throw e
        return html(reply, 404, "'none'", goneHtml('It may have been unpublished, or the address is mistyped.'))
      }
    }
    app.get<{ Params: { token: string } }>('/p/:token', (req, reply) => show(req, reply, false))
    app.get<{ Params: { token: string } }>('/embed/:token', (req, reply) => show(req, reply, true))

    app.get<{ Params: { token: string; versionId: string } }>('/p/:token/picture/:versionId', async (req, reply) => {
      const { token, versionId } = req.params
      const o = await open(db, req, token)
      const f = o.files.find((x) => x.version.id === versionId)
      if (!f) throw notFound()
      await publicTraffic(db, config, o.scopeId)
      const small = await pictureOf(db, o.scopeId, versionId, o.gallery ? 720 : 1600)
      if (!small && !SHOWN.has(f.version.media_type)) throw notFound()
      const from = small ?? (f.version as typeof f.version & { account_id: string; locator: string })
      if ((await pageSettings(db, token)).searchable) reply.header('X-Robots-Tag', 'all')
      reply.header('Content-Type', from.media_type)
      reply.header('Content-Length', String(from.byte_length))
      reply.header('Content-Security-Policy', "default-src 'none'; sandbox")
      req.transfer = { scopeId: o.scopeId, kind: 'links', bytes: Number(from.byte_length) }
      return reply.send(await readObject(store, from))
    })

    // Only pages whose owner let search engines in. Without a public address there is nothing to list.
    app.get('/p/sitemap.xml', async (_req, reply) => {
      if (!config.siteUrl) throw notFound()
      const r = await db.query<{ token: string; at: Date | string }>(
        `SELECT p.token, p.updated_at AS at FROM public_page p JOIN storage_scope s ON s.id = p.scope_id AND s.state = 'active'
         WHERE p.searchable AND (EXISTS (SELECT 1 FROM file_link l WHERE l.token = p.token AND l.kind = 'public' AND l.revoked_at IS NULL)
           OR EXISTS (SELECT 1 FROM collection c WHERE c.token = p.token AND c.published IS NOT NULL))
         ORDER BY p.updated_at DESC LIMIT 50000`,
      )
      reply.header('Content-Type', 'application/xml; charset=utf-8')
      return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${r.rows
        .map((x) => `<url><loc>${config.siteUrl}/p/${x.token}</loc><lastmod>${new Date(x.at).toISOString()}</lastmod></url>`)
        .join('')}</urlset>\n`
    })
  }
