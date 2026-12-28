import { answersWhere, toAnswer } from './answers.ts'
import type { FastifyReply, FastifyRequest } from 'fastify'
import type { Queryable } from './db.ts'
import { rememberSeen, wasSeen } from './linkpass.ts'

/**
 * The receipt of something sent through a link (docs/receipts.md, migration 0081): sent, opened,
 * downloaded, answered and ended. It says when and how often, never who. Not the sign-in receipts of
 * src/receipts.ts.
 */
type When = Date | string | null
interface Counts {
  opens: number | null
  first_opened_at: When
  last_opened_at: When
  downloads: number
  first_download_at: When
  last_download_at: When
}
const iso = (d: Date | string) => new Date(d).toISOString()
const at = (name: string, d: When) => (d ? { [name]: iso(d) } : {})

/** Without `count` nobody counted: the link is older than the counting. */
const counts = (c: Counts) => ({
  opened: { ...(c.opens === null ? {} : { count: c.opens }), ...at('firstAt', c.first_opened_at), ...at('lastAt', c.last_opened_at) },
  downloaded: { count: c.downloads, ...at('firstAt', c.first_download_at), ...at('lastAt', c.last_download_at) },
})

/**
 * Somebody opened the page of a link or a delivery. One browser counts once an hour, so the page can
 * read itself again. A check that asks only for the headers is not a person.
 */
export async function noteOpening(
  q: Queryable,
  req: FastifyRequest,
  reply: FastifyReply,
  secure: boolean,
  x: { table: 'file_link' | 'delivery'; scopeId: string; id: string; pass: Parameters<typeof wasSeen>[1] },
) {
  if (req.method === 'HEAD' || wasSeen(req, x.pass)) return
  await q.query(
    `UPDATE ${x.table} SET opens = opens + 1, first_opened_at = coalesce(first_opened_at, now()), last_opened_at = now()
     WHERE scope_id = $1 AND id = $2`,
    [x.scopeId, x.id],
  )
  rememberSeen(reply, x.pass, secure)
}

/** The last 50 review links of a file, those that ended included. */
export async function linkReceipts(q: Queryable, scopeId: string, fileId: string) {
  const r = await q.query<
    Counts & {
      id: string
      mode: 'pinned' | 'latest' | 'approved'
      name: string
      label: string | null
      answers: boolean
      created_at: Date
      expires_at: Date
      revoked_at: When
      version_id: string | null
      sequence: number | string | null
      sha256: string | null
      by_id: string
      by_name: string | null
    }
  >(
    `SELECT l.id, l.mode, l.name, l.label, l.answers, l.created_at, l.expires_at, l.revoked_at, l.version_id, v.sequence,
       encode(c.sha256, 'hex') AS sha256, p.id AS by_id, p.display_name AS by_name,
       l.opens, l.first_opened_at, l.last_opened_at, l.downloads, l.first_download_at, l.last_download_at
     FROM file_link l JOIN principal p ON p.id = l.created_by
     LEFT JOIN file_version v ON v.scope_id = l.scope_id AND v.id = l.version_id
     LEFT JOIN content c ON c.scope_id = v.scope_id AND c.id = v.content_id
     WHERE l.scope_id = $1 AND l.file_id = $2 AND l.kind = 'review' ORDER BY l.created_at DESC, l.id LIMIT 50`,
    [scopeId, fileId],
  )
  if (!r.rows.length) return []
  const answers = (await answersWhere(q, scopeId, 'a.file_id = $2', [fileId])).map(toAnswer)
  return r.rows.map((l) => ({
    linkId: l.id,
    name: l.name,
    ...(l.label ? { label: l.label } : {}),
    mode: l.mode,
    ...(l.version_id ? { version: { id: l.version_id, number: Number(l.sequence), sha256: l.sha256! } } : {}),
    sentAt: iso(l.created_at),
    by: { id: l.by_id, name: l.by_name ?? '' },
    ...ends(l),
    asksForApproval: l.answers,
    ...counts(l),
    answers: answers.filter((a) => a.linkId === l.id),
  }))
}

/** A link ended when it was withdrawn or when its time was over, whichever came first. */
function ends(x: { expires_at: Date | string; revoked_at: When }) {
  const over = new Date(x.expires_at).getTime()
  const withdrawn = x.revoked_at ? new Date(x.revoked_at).getTime() : Infinity
  const state = withdrawn < over ? ('ended' as const) : over <= Date.now() ? ('expired' as const) : ('live' as const)
  return { state, expiresAt: iso(x.expires_at), ...(state === 'ended' ? { endedAt: iso(x.revoked_at!) } : {}) }
}

interface AnswerRow {
  id: string
  answer: 'approved' | 'changes'
  name: string
  note: string | null
  created_at: Date | string
}
/** Answers about one delivery, newest first, each with the files it was about. */
export async function deliveryAnswers(q: Queryable, scopeId: string, deliveryId: string) {
  const r = await q.query<AnswerRow & { files: { itemId: string; versionId: string; sha256: string; name: string }[] }>(
    `SELECT a.id, a.answer, a.name, a.note, a.created_at,
       (SELECT json_agg(json_build_object('itemId', i.file_id, 'versionId', i.version_id, 'sha256', encode(i.sha256, 'hex'), 'name', i.name) ORDER BY i.name, i.file_id)
        FROM delivery_answer_item i WHERE i.scope_id = a.scope_id AND i.answer_id = a.id) AS files
     FROM delivery_answer a WHERE a.scope_id = $1 AND a.delivery_id = $2 ORDER BY a.created_at DESC, a.id`,
    [scopeId, deliveryId],
  )
  return r.rows.map((a) => ({
    id: a.id,
    answer: a.answer,
    name: a.name,
    ...(a.note ? { note: a.note } : {}),
    createdAt: iso(a.created_at),
    files: a.files ?? [],
  }))
}

/** What the receipt adds to a delivery. The caller has checked that the person may see it. */
export async function deliveryReceipt(q: Queryable, scopeId: string, deliveryId: string) {
  const r = await q.query<Counts & { answers: boolean; expires_at: Date; revoked_at: When }>(
    `SELECT answers, expires_at, revoked_at, opens, first_opened_at, last_opened_at, downloads, first_download_at, last_download_at
     FROM delivery WHERE scope_id = $1 AND id = $2`,
    [scopeId, deliveryId],
  )
  const digests = await q.query<{ version_id: string; sha256: string; sequence: number | string }>(
    `SELECT i.version_id, v.sequence, encode(c.sha256, 'hex') AS sha256 FROM delivery_item i JOIN file_version v ON v.scope_id = i.scope_id AND v.id = i.version_id
     JOIN content c ON c.scope_id = v.scope_id AND c.id = v.content_id WHERE i.scope_id = $1 AND i.delivery_id = $2`,
    [scopeId, deliveryId],
  )
  return {
    counts: counts(r.rows[0]!),
    ends: ends(r.rows[0]!),
    asksForApproval: r.rows[0]!.answers,
    digests: new Map(digests.rows.map((d) => [d.version_id, { sha256: d.sha256, versionNumber: Number(d.sequence) }])),
    answers: await deliveryAnswers(q, scopeId, deliveryId),
  }
}
