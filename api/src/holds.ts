import type { Queryable } from './db.ts'
import { lockTree } from './entries.ts'
import { ApiError, badRequest, conflict, notFound } from './errors.ts'
import { emit } from './events.ts'

/*
 * Files that may not be deleted for good (migration 0033, docs/32-evidence.md). Every deletion that
 * runs by itself must choose with these expressions and ask again after lockTree; placing a hold takes
 * the same lock, so the two never cross. A database trigger refuses whatever slips through.
 */

const OPEN = `held_.released_at IS NULL AND (held_.retain_until IS NULL OR held_.retain_until > now())`

/** SQL: true while this file may not be deleted for good. The arguments are SQL, such as 'e.scope_id'. */
export const heldFile = (scope: string, file: string) =>
  `EXISTS (SELECT 1 FROM file_hold held_ WHERE held_.scope_id = ${scope} AND held_.file_id = ${file} AND ${OPEN})`

/** SQL: the same for one version. A hold covers every version of its file, whichever is the current one. */
export const heldVersion = (scope: string, file: string, _version: string) => heldFile(scope, file)

/** SQL: true while this item, or any file at any depth inside it, may not be deleted for good. */
export const heldBelow = (scope: string, entry: string) =>
  `EXISTS (WITH RECURSIVE below_ AS (
      SELECT held_root_.id FROM entry held_root_ WHERE held_root_.scope_id = ${scope} AND held_root_.id = ${entry}
      UNION ALL
      SELECT held_child_.id FROM entry held_child_ JOIN below_ ON held_child_.scope_id = ${scope} AND held_child_.parent_id = below_.id
      WHERE held_child_.state <> 'purged'
    ) SELECT 1 FROM file_hold held_ JOIN below_ ON below_.id = held_.file_id WHERE held_.scope_id = ${scope} AND ${OPEN})`

const day = (d: Date | string) =>
  new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

/** Refuse to delete an item for good while it, or anything in it, is held. Call with the tree locked. */
export async function assertNotHeld(q: Queryable, scopeId: string, itemId: string) {
  const r = await q.query<{ name: string; self: boolean; until: Date | string | null }>(
    `WITH RECURSIVE below AS (
       SELECT id FROM entry WHERE scope_id = $1 AND id = $2
       UNION ALL
       SELECT c.id FROM entry c JOIN below b ON c.scope_id = $1 AND c.parent_id = b.id WHERE c.state <> 'purged'
     )
     SELECT e.display_name AS name, e.id = $2 AS self,
       CASE WHEN bool_and(held_.retain_until IS NOT NULL) THEN max(held_.retain_until) END AS until
     FROM file_hold held_ JOIN below ON below.id = held_.file_id JOIN entry e ON e.scope_id = held_.scope_id AND e.id = held_.file_id
     WHERE held_.scope_id = $1 AND ${OPEN} GROUP BY e.id, e.display_name
     ORDER BY until DESC NULLS FIRST LIMIT 1`,
    [scopeId, itemId],
  )
  const h = r.rows[0]
  if (!h) return
  const when = h.until ? `until ${day(h.until)}` : 'as evidence, without an end date yet'
  // A name can be 255 characters, and a message no longer than 512.
  const what = h.self ? 'This file' : `“${h.name.slice(0, 100)}” in this folder`
  throw conflict('file_held', `${what} must be kept ${when}, so it can’t be deleted for good. It can stay in Trash.`)
}

export interface HoldRow {
  scope_id: string
  id: string
  file_id: string
  kind: 'retention' | 'legal_hold'
  mode: 'governance' | 'compliance' | null
  retain_until: Date | string | null
  placed_as: 'app' | 'operator'
  reason: string
  reference: string | null
  placed_by: string
  placed_at: Date | string
  released_at: Date | string | null
  release_reason: string | null
}

export interface NewHold {
  scopeId: string
  fileId: string
  kind: 'retention' | 'legal_hold'
  /** Retention only: the day it ends, and whether it may be ended early ('governance', the default). */
  until?: Date
  mode?: 'governance' | 'compliance'
  reason: string
  /** What it belongs to, such as a case number. releaseHolds finds it by this. */
  reference?: string
  actorId: string
  /** 'operator' (the default) is DonLoft's own decision; an app cannot end those. */
  as?: 'app' | 'operator'
}

const YEAR = 365.25 * 86400_000
/** A date past this is taken for a mistake: a compliance hold cannot be taken back. */
const MAX_YEARS = 30
function checkUntil(until: Date) {
  const ms = until.getTime() - Date.now()
  if (!(ms > 0)) throw badRequest('invalid_until', 'Choose a time in the future.')
  if (ms > MAX_YEARS * YEAR) throw badRequest('invalid_until', `Files can be kept for up to ${MAX_YEARS} years.`)
}

const audit = (q: Queryable, h: HoldRow, actorId: string, action: string) =>
  q.query(`INSERT INTO audit_event (scope_id, actor_id, action, target_id, decision) VALUES ($1, $2, $3, $4, 'allowed')`, [
    h.scope_id,
    actorId,
    action,
    h.id,
  ])
const tell = (q: Queryable, h: HoldRow, change: 'placed' | 'extended' | 'shortened' | 'ended') =>
  emit(q, h.scope_id, 'retention.changed', h.file_id, {
    holdId: h.id,
    kind: h.kind,
    change,
    ...(h.retain_until ? { until: new Date(h.retain_until).toISOString() } : {}),
  })

/** Hold one file, live or in Trash, inside the caller's transaction. */
export async function placeHold(q: Queryable, h: NewHold): Promise<HoldRow> {
  await lockTree(q, h.scopeId)
  const file = await q.query(`SELECT 1 FROM entry WHERE scope_id = $1 AND id = $2 AND kind = 'file' AND state <> 'purged'`, [h.scopeId, h.fileId])
  if (!file.rowCount) throw notFound()
  if (h.kind === 'retention') {
    if (!h.until) throw badRequest('until_required', 'Say until when the file must be kept.')
    checkUntil(h.until)
  } else if (h.until || h.mode) throw badRequest('legal_hold_has_no_end', 'A legal hold lasts until it is ended. Leave out until and mode.')
  const r = await q.query<HoldRow>(
    `INSERT INTO file_hold (scope_id, file_id, kind, mode, retain_until, placed_as, reason, reference, placed_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
    [
      h.scopeId,
      h.fileId,
      h.kind,
      h.kind === 'retention' ? (h.mode ?? 'governance') : null,
      h.until ?? null,
      h.as ?? 'operator',
      h.reason,
      h.reference ?? null,
      h.actorId,
    ],
  )
  const made = r.rows[0]!
  await audit(q, made, h.actorId, 'hold.place')
  await tell(q, made, 'placed')
  return made
}

/** One hold that is still open, locked. `as` leaves out holds the caller may not touch. */
async function openHold(q: Queryable, scopeId: string, holdId: string, as?: 'app') {
  const r = await q.query<HoldRow>(
    `SELECT * FROM file_hold held_ WHERE scope_id = $1 AND id = $2 AND ${OPEN} AND ($3::text IS NULL OR placed_as = $3) FOR UPDATE`,
    [scopeId, holdId, as ?? null],
  )
  if (!r.rows[0]) throw notFound()
  return r.rows[0]
}

/** Move the end of a retention. Compliance only ever moves later. */
export async function moveHold(q: Queryable, scopeId: string, holdId: string, until: Date, actorId: string, as?: 'app') {
  await lockTree(q, scopeId)
  const h = await openHold(q, scopeId, holdId, as)
  if (h.kind !== 'retention') throw badRequest('legal_hold_has_no_end', 'A legal hold has no date to change.')
  checkUntil(until)
  const later = until >= new Date(h.retain_until!)
  if (!later && h.mode === 'compliance') throw conflict('compliance_hold', 'This date can only be moved later.')
  const r = await q.query<HoldRow>(`UPDATE file_hold SET retain_until = $3 WHERE scope_id = $1 AND id = $2 RETURNING *`, [scopeId, holdId, until])
  await audit(q, r.rows[0]!, actorId, later ? 'hold.extend' : 'hold.shorten')
  await tell(q, r.rows[0]!, later ? 'extended' : 'shortened')
  return r.rows[0]!
}

async function release(q: Queryable, h: HoldRow, actorId: string, reason: string) {
  if (h.mode === 'compliance') throw conflict('compliance_hold', 'Nobody can end this before its date.')
  const r = await q.query<HoldRow>(
    `UPDATE file_hold SET released_at = now(), released_by = $3, release_reason = $4 WHERE scope_id = $1 AND id = $2 RETURNING *`,
    [h.scope_id, h.id, actorId, reason],
  )
  await audit(q, h, actorId, 'hold.release')
  await tell(q, h, 'ended')
  return r.rows[0]!
}

export async function releaseHold(q: Queryable, scopeId: string, holdId: string, actorId: string, reason: string, as?: 'app') {
  await lockTree(q, scopeId)
  return release(q, await openHold(q, scopeId, holdId, as), actorId, reason)
}

/** End every open hold of DonLoft's own with this reference in a workspace. Answers how many there were. */
export async function releaseHolds(q: Queryable, h: { scopeId: string; reference: string; actorId: string; reason: string }) {
  await lockTree(q, h.scopeId)
  const r = await q.query<HoldRow>(
    `SELECT * FROM file_hold held_ WHERE scope_id = $1 AND reference = $2 AND placed_as = 'operator' AND ${OPEN} ORDER BY id FOR UPDATE`,
    [h.scopeId, h.reference],
  )
  for (const x of r.rows) await release(q, x, h.actorId, h.reason)
  return r.rows.length
}

/** The database's own refusals (migration 0033), as an answer. */
export function heldError(e: unknown) {
  const code = (e as { code?: string } | null)?.code
  if (code === 'DL001') return new ApiError(409, 'file_held', 'A file here must be kept, so it can’t be deleted for good yet.')
  if (code === 'DL002') return new ApiError(409, 'hold_fixed', 'This hold can’t be changed like that.')
  return null
}
