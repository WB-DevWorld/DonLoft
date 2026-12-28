import type { Actor } from './auth.ts'
import type { Queryable } from './db.ts'
import { dropFromDeliveries } from './delivery-ends.ts'
import { BELOW, dropPins } from './ended.ts'
import { LABEL, type EntryRow, type Label, type Sensitivity } from './entries.ts'
import { ApiError } from './errors.ts'
import { emit } from './events.ts'
import { withdrawMedia } from './media-addresses.ts'

/**
 * Identity, money and legal files (docs/sensitive-files.md). The label is on a file or a folder, and
 * a folder's label covers everything in it. What is labelled:
 * - never opens for someone who is not signed in: no review links, public pages, galleries or addresses
 *   that work by themselves;
 * - is shared with named people only, for a limited time;
 * - is not shown to people a folder above it is shared with (REACHES in src/shares.ts);
 * - leaves a line in audit_event when somebody opens it.
 */
/** How long someone keeps access when nobody says otherwise, and the longest that can be chosen. */
export const SHARE_DAYS = 7
export const MAX_SHARE_DAYS = 30
/** How long an invitation waits, and an app may download. */
export const INVITE_DAYS = 7
export const HANDOFF_DAYS = 7

const NAMES: Record<Sensitivity, string> = { identity: 'an identity document', money: 'a money document', legal: 'a legal document' }

/** Before anything that lets people in without signing in. */
export function refuseSensitive(e: Pick<EntryRow, 'sensitive'>) {
  if (e.sensitive)
    throw new ApiError(
      403,
      'sensitive_item',
      `This is marked as ${NAMES[e.sensitive.kind]}, so it can't have a link or be public. Share it with people by name instead.`,
    )
}

/** The label that covers an item: its own, or that of the nearest folder above it. */
export async function labelOf(q: Queryable, scopeId: string, itemId: string): Promise<Label | null> {
  const r = await q.query<{ sensitive: Label | null }>(`SELECT ${LABEL} AS sensitive FROM entry e WHERE e.scope_id = $1 AND e.id = $2`, [scopeId, itemId])
  return r.rows[0]?.sensitive ?? null
}

/**
 * An item is covered by a label from now on: end every way in that is not for a named person, and give
 * the others an end. Nothing of it comes back when the label is taken off. Call with the tree locked.
 */
export async function closeSensitive(q: Queryable, scopeId: string, itemId: string) {
  const ids = (await q.query<{ id: string }>(`${BELOW} SELECT id FROM down`, [scopeId, itemId])).rows.map((x) => x.id)
  const args = [scopeId, ids]
  const mine = 'scope_id = $1 AND file_id = ANY($2::uuid[])'
  const links = await q.query<{ file_id: string; kind: 'review' | 'public' }>(
    `UPDATE file_link SET revoked_at = now() WHERE ${mine} AND revoked_at IS NULL RETURNING file_id, kind`,
    args,
  )
  for (const key of new Set(links.rows.map((l) => `${l.kind} ${l.file_id}`))) {
    const [kind, id] = key.split(' ') as ['review' | 'public', string]
    await emit(q, scopeId, kind === 'public' ? 'page.withdrawn' : 'review.ended', id)
  }
  await withdrawMedia(q, scopeId, ids)
  await dropPins(q, scopeId, ids)
  await dropFromDeliveries(q, scopeId, ids)
  // Whoever has the link could use it.
  await q.query(`UPDATE access_invite SET revoked_at = now() WHERE ${mine} AND revoked_at IS NULL AND claimed_at IS NULL AND email IS NULL`, args)
  await q.query(
    `UPDATE access_invite SET expires_at = least(expires_at, now() + make_interval(days => $3::int))
     WHERE ${mine} AND revoked_at IS NULL AND claimed_at IS NULL`,
    [...args, INVITE_DAYS],
  )
  await q.query(
    `UPDATE access_grant SET expires_at = least(expires_at, now() + make_interval(days => $3::int)) WHERE ${mine} AND revoked_at IS NULL`,
    [...args, MAX_SHARE_DAYS],
  )
  await q.query(
    `UPDATE file_handoff SET expires_at = least(expires_at, now() + make_interval(days => $3::int)) WHERE ${mine} AND ended_at IS NULL`,
    [...args, HANDOFF_DAYS],
  )
}

/** The end of access to a labelled item: what was asked for, never past the longest allowed. */
export function shareEnd(asked: string | Date | null | undefined, now = Date.now()) {
  const day = 86_400_000
  const longest = now + MAX_SHARE_DAYS * day
  return new Date(Math.min(asked ? new Date(asked).getTime() : now + SHARE_DAYS * day, longest)).toISOString()
}

/**
 * Somebody opens a labelled file: one line an hour for the same person, version and way, so a video
 * played in parts does not fill the log, and asking for a part does not avoid it.
 */
export async function noteOpened(
  q: Queryable,
  actor: Actor,
  file: Pick<EntryRow, 'scope_id' | 'id' | 'sensitive'>,
  versionId: string,
  how: 'download' | 'look',
  requestId: string,
) {
  if (!file.sensitive) return
  await q.query(
    `INSERT INTO audit_event (scope_id, actor_id, action, target_id, decision, request_id, detail)
     SELECT $1::uuid, $2::uuid, 'sensitive.open', $3::uuid, 'allowed', $4::uuid, $5::jsonb
     WHERE NOT EXISTS (SELECT 1 FROM audit_event a WHERE a.target_id = $3 AND a.at > now() - interval '1 hour'
       AND a.scope_id = $1 AND a.actor_id = $2 AND a.action = 'sensitive.open' AND a.detail = $5::jsonb)`,
    [file.scope_id, actor.principalId, file.id, requestId, JSON.stringify({ versionId, how })],
  )
}
