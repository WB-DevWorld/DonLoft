import type { FastifyInstance } from 'fastify'
import type { Db } from './db.ts'

/**
 * What left DonLoft, counted for the workspace that owns the file (docs/31-usage-and-plans.md):
 * files: a member's own reads; previews: smaller photo sizes; shared: people it was shared with
 * and apps it was handed to;
 * links: review links, public pages and galleries; export: workspace exports; media: signed and
 * public media addresses (docs/29-media.md), whoever signed them.
 */
export const TRANSFER_KINDS = ['files', 'previews', 'shared', 'links', 'export', 'media'] as const
export type TransferKind = (typeof TRANSFER_KINDS)[number]
export interface Transfer {
  scopeId: string
  kind: TransferKind
  /** What the whole answer holds. An answer cut short counts what was sent. */
  bytes: number
}

/** One opening of a public page. */
export interface View {
  token: string
  scopeId: string
  /** Inside another website. */
  embed: boolean
}

declare module 'fastify' {
  interface FastifyRequest {
    /** Set by a route that sends file contents. */
    transfer: Transfer | null
  }
}

/**
 * Counts in memory and writes in batches, so a page of thumbnails is not a page of writes to one
 * row. A copy of the API that crashes loses what it counted since the last write (seconds).
 */
export class Meter {
  private waiting = new Map<string, Transfer & { day: string; requests: number }>()
  private seen = new Map<string, { token: string; scopeId: string; day: string; views: number; embeds: number }>()
  private writing: Promise<void> = Promise.resolve()
  constructor(private db: Db) {}

  add(t: Transfer, now = new Date()) {
    this.keep({ ...t, day: now.toISOString().slice(0, 10), requests: 1 })
  }
  private keep(t: Transfer & { day: string; requests: number }) {
    const key = `${t.scopeId} ${t.day} ${t.kind}`
    const had = this.waiting.get(key)
    if (had) {
      had.bytes += t.bytes
      had.requests += t.requests
    } else this.waiting.set(key, { ...t })
  }

  view(v: View, now = new Date()) {
    this.keepView({ token: v.token, scopeId: v.scopeId, day: now.toISOString().slice(0, 10), views: v.embed ? 0 : 1, embeds: v.embed ? 1 : 0 })
  }
  private keepView(v: { token: string; scopeId: string; day: string; views: number; embeds: number }) {
    const key = `${v.token} ${v.day}`
    const had = this.seen.get(key)
    if (had) {
      had.views += v.views
      had.embeds += v.embeds
    } else this.seen.set(key, { ...v })
  }

  /** Write what is waiting. After a failure it waits for the next try. */
  flush(): Promise<void> {
    const next = this.writing.catch(() => {}).then(() => Promise.all([this.write(), this.writeViews()])).then(() => {})
    this.writing = next
    return next
  }
  private async writeViews() {
    if (!this.seen.size) return
    const rows = [...this.seen].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, v]) => v)
    this.seen = new Map()
    try {
      await this.db.query(
        `INSERT INTO page_view (token, day, scope_id, views, embeds)
         SELECT * FROM unnest($1::text[], $2::date[], $3::uuid[], $4::bigint[], $5::bigint[])
         ON CONFLICT (token, day) DO UPDATE SET views = page_view.views + EXCLUDED.views, embeds = page_view.embeds + EXCLUDED.embeds`,
        [rows.map((r) => r.token), rows.map((r) => r.day), rows.map((r) => r.scopeId), rows.map((r) => r.views), rows.map((r) => r.embeds)],
      )
    } catch (e) {
      for (const r of rows) this.keepView(r)
      throw e
    }
  }
  private async write() {
    if (!this.waiting.size) return
    // One order for every copy, so two copies writing the same rows cannot block each other.
    const rows = [...this.waiting].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, t]) => t)
    this.waiting = new Map()
    try {
      await this.db.query(
        `INSERT INTO usage_transfer (scope_id, day, kind, bytes, requests)
         SELECT * FROM unnest($1::uuid[], $2::date[], $3::text[], $4::bigint[], $5::bigint[])
         ON CONFLICT (scope_id, day, kind) DO UPDATE
         SET bytes = usage_transfer.bytes + EXCLUDED.bytes, requests = usage_transfer.requests + EXCLUDED.requests`,
        [
          rows.map((r) => r.scopeId),
          rows.map((r) => r.day),
          rows.map((r) => r.kind),
          rows.map((r) => r.bytes),
          rows.map((r) => r.requests),
        ],
      )
    } catch (e) {
      for (const r of rows) this.keep(r)
      throw e
    }
  }
}

/** Count each answer that carried file contents, once, when it ends. */
export function meterTransfers(app: FastifyInstance, meter: Meter) {
  app.decorateRequest('transfer', null)
  app.addHook('onRequest', async (req, reply) => {
    const socket = req.raw.socket
    const before = socket?.bytesWritten ?? 0
    let seen = false
    const done = (whole: boolean) => {
      if (seen) return
      seen = true
      const t = req.transfer
      if (!t || req.method === 'HEAD' || reply.statusCode >= 400) return
      const sent = whole ? t.bytes : Math.min(t.bytes, Math.max(0, (socket?.bytesWritten ?? 0) - before))
      if (whole || sent) meter.add({ ...t, bytes: sent })
    }
    reply.raw.once('finish', () => done(true))
    reply.raw.once('close', () => done(false))
  })
}
