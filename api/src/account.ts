import type { Config } from './config.ts'
import type { Db, Queryable } from './db.ts'
import { queueAccountNotice } from './email.ts'
import { lockTree } from './entries.ts'
import { ApiError, conflict } from './errors.ts'
import { emit, endHandoffs } from './events.ts'
import { heldFile } from './holds.ts'
import { mediaTakedown, revokeAppKey } from './media-addresses.ts'
import { purgeEntries, removeRetired } from './routes/lifecycle.ts'
import type { BlobStore } from './storage.ts'
import { endMembership } from './teams.ts'

/*
 * Closing a DonLoft account (docs/closing-an-account.md). Asking starts a waiting time in which the
 * person's own storage can be read and copied out, nobody else can open it, and they can change their
 * mind. After it the account closes in one step, and what it held is deleted, except files that must be
 * kept. Team files belong to the organization and stay. The AccessLobby account is not DonLoft's.
 *
 * A new table that names a person, or holds something of a workspace, must be cleared here.
 */

/** Scopes that are the person's own: their workspace and the storage of apps they connected. */
const OWN = `SELECT s.id FROM storage_scope s JOIN scope_binding b ON b.scope_id = s.id
  WHERE b.principal_id = $1 AND b.role = 'owner' AND s.kind IN ('personal', 'application')`

const audit = (q: Queryable, principalId: string, action: string, actorId: string | null, requestId?: string) =>
  q.query(`INSERT INTO audit_event (actor_id, action, target_id, decision, request_id) VALUES ($1, $2, $3, 'allowed', $4)`, [
    actorId,
    action,
    principalId,
    requestId ?? null,
  ])

/** One change of one person's account at a time. */
const lockPerson = (q: Queryable, principalId: string) =>
  q.query<{ status: string }>('SELECT status FROM principal WHERE id = $1 FOR NO KEY UPDATE', [principalId])

/**
 * Media addresses of these workspaces stop, at the media edge too, which does not ask the database. The
 * public ones end for good; publishing again makes new ones (docs/29-media.md).
 */
async function endMedia(q: Queryable, scopeIds: string[]) {
  for (const s of scopeIds) await mediaTakedown(q, s, 'workspace', s)
  const keys = await q.query<{ kid: string; app_scope: string }>(
    'SELECT kid, app_scope FROM media_key WHERE app_scope = ANY($1::uuid[]) AND revoked_at IS NULL',
    [scopeIds],
  )
  for (const k of keys.rows) await revokeAppKey(q, k.app_scope, k.kid)
}

/** What closing would end, and whether it is under way. */
export async function describeAccount(q: Queryable, principalId: string, waitDays: number) {
  const own = await q.query<{ kind: string; name: string; app: 'on' | 'off' | null; files: number; bytes: number }>(
    `SELECT s.kind, s.label AS name, a.state AS app, u.committed_bytes AS bytes,
       (SELECT count(*)::int FROM entry e WHERE e.scope_id = s.id AND e.kind = 'file' AND e.state <> 'purged') AS files
     FROM storage_scope s JOIN quota u ON u.scope_id = s.id
       LEFT JOIN app_space x ON x.scope_id = s.id LEFT JOIN connected_app a ON a.scope_id = coalesce(x.app_scope_id, s.id)
     WHERE s.id IN (${OWN}) AND s.state <> 'closed' ORDER BY lower(s.label), s.id`,
    [principalId],
  )
  const teams = await q.query<{ name: string }>(
    `SELECT s.label AS name FROM storage_scope s JOIN scope_binding b ON b.scope_id = s.id
     WHERE b.principal_id = $1 AND b.status = 'active' AND s.kind = 'organization' AND s.state <> 'closed' ORDER BY lower(s.label), s.id`,
    [principalId],
  )
  const c = await q.query<{ requested_at: Date; closes_at: Date }>('SELECT requested_at, closes_at FROM account_closing WHERE principal_id = $1', [
    principalId,
  ])
  const mine = own.rows.find((s) => s.kind === 'personal')
  return {
    waitDays,
    files: mine?.files ?? 0,
    bytes: mine?.bytes ?? 0,
    teams: teams.rows,
    apps: own.rows.filter((s) => s.kind === 'application').map((s) => ({ name: s.name, on: s.app === 'on', files: s.files, bytes: s.bytes })),
    ...(c.rows[0] ? { closing: { requestedAt: c.rows[0].requested_at.toISOString(), closesAt: c.rows[0].closes_at.toISOString() } } : {}),
  }
}

/** With email switched on, the address to tell: of the session that asks, or for staff the person's newest one. */
async function addressOf(q: Queryable, principalId: string, given?: string) {
  if (given) return given
  const r = await q.query<{ email: string }>(
    `SELECT verified_email AS email FROM browser_session WHERE principal_id = $1 AND verified_email IS NOT NULL ORDER BY created_at DESC LIMIT 1`,
    [principalId],
  )
  return r.rows[0]?.email ?? null
}

/**
 * Start the waiting time, and tell the person by email. Asking again changes nothing, so the date stays.
 * `accessLobbyClosedAt` is given when nobody asked, but the person's AccessLobby account closed then.
 */
export async function startClosing(
  q: Queryable,
  config: Pick<Config, 'accountClosingDays' | 'email'>,
  principalId: string,
  by: { actorId: string | null; requestId?: string; email?: string; accessLobbyClosedAt?: string },
) {
  await lockPerson(q, principalId)
  const on = await q.query(`SELECT 1 FROM connected_app WHERE state = 'on' AND scope_id IN (${OWN})`, [principalId])
  if (on.rowCount)
    throw conflict('apps_on', 'An app you connected is still on. Turn it off on the Developers page first: its files are deleted with your account.')
  const email = config.email ? await addressOf(q, principalId, by.email) : null
  const made = await q.query<{ closes_at: Date }>(
    `INSERT INTO account_closing (principal_id, closes_at, email, accesslobby_closed_at) VALUES ($1, now() + make_interval(days => $2), $3, $4)
     ON CONFLICT DO NOTHING RETURNING closes_at`,
    [principalId, config.accountClosingDays, email, by.accessLobbyClosedAt ?? null],
  )
  if (!made.rows[0]) return
  if (email) await queueAccountNotice(q, 'account_closing', principalId, email, made.rows[0].closes_at, !!by.accessLobbyClosedAt)
  const own = await q.query<{ id: string }>(
    `UPDATE storage_scope SET state = 'closing', policy_generation = policy_generation + 1 WHERE state = 'active' AND id IN (${OWN}) RETURNING id`,
    [principalId],
  )
  await endMedia(q, own.rows.map((s) => s.id))
  await audit(q, principalId, 'account.close', by.actorId, by.requestId)
}

/**
 * The person changed their mind: everything is as it was, sharing included. `undone` means that nobody
 * decided this here: AccessLobby no longer says that the person's account there is closed.
 */
export async function keepAccount(q: Queryable, principalId: string, by: { actorId: string | null; requestId?: string; undone?: true }) {
  await lockPerson(q, principalId)
  const r = await q.query<{ was: Date | null }>(
    'DELETE FROM account_closing WHERE principal_id = $1 AND closed_at IS NULL RETURNING accesslobby_closed_at AS was',
    [principalId],
  )
  if (!r.rows[0]) return
  if (r.rows[0].was && !by.undone)
    await q.query(
      `INSERT INTO person_standing (principal_id, kept_closed_at) VALUES ($1, $2) ON CONFLICT (principal_id) DO UPDATE SET kept_closed_at = $2`,
      [principalId, r.rows[0].was],
    )
  const own = await q.query<{ id: string }>(
    `UPDATE storage_scope SET state = 'active', policy_generation = policy_generation + 1 WHERE state = 'closing' AND id IN (${OWN}) RETURNING id`,
    [principalId],
  )
  for (const s of own.rows) await mediaTakedown(q, s.id, 'workspace', s.id, true)
  await q.query(
    `UPDATE email_message SET state = 'cancelled', data = '{}', finished_at = now() WHERE kind = 'account_closing' AND ref_id = $1 AND state = 'pending'`,
    [principalId],
  )
  await audit(q, principalId, 'account.keep', by.actorId, by.requestId)
}

/** For what would add to an account that is about to end. Call with the person locked. */
export async function refuseWhileClosing(q: Queryable, principalId: string) {
  const r = await q.query('SELECT 1 FROM account_closing WHERE principal_id = $1', [principalId])
  if (r.rowCount) throw new ApiError(403, 'account_closing', 'Your account is closing. Keep your account to go on.')
}

/** Staff lifted a suspension: the workspace opens again, unless its owner is closing their account. Answers whether it is open. */
export async function liftSuspension(q: Queryable, scopeId: string): Promise<boolean> {
  await q.query(
    `UPDATE storage_scope s SET state = CASE WHEN s.kind <> 'organization' AND EXISTS (
         SELECT 1 FROM scope_binding b JOIN account_closing c ON c.principal_id = b.principal_id WHERE b.scope_id = s.id AND b.role = 'owner'
       ) THEN 'closing' ELSE 'active' END
     WHERE s.id = $1 AND s.state = 'suspended'`,
    [scopeId],
  )
  const r = await q.query<{ state: string }>('SELECT state FROM storage_scope WHERE id = $1', [scopeId])
  return r.rows[0]?.state === 'active'
}

/**
 * A copy to the person's own storage that is still running finishes first; it asks for new keys after 7 days.
 * When AccessLobby's word started it, AccessLobby must have said it again after the waiting time, and just now.
 */
const DUE = `p.kind = 'person' AND c.finished_at IS NULL AND (p.status = 'disabled' OR c.closed_at IS NOT NULL OR (c.closes_at <= now()
  AND (c.accesslobby_closed_at IS NULL OR (c.confirmed_at >= c.closes_at AND c.confirmed_at > now() - interval '2 hours'))
  AND NOT EXISTS (SELECT 1 FROM export_job j WHERE j.created_by = p.id AND j.state = 'running')))`

/**
 * Close the accounts whose waiting time is over, and go on deleting what had to be kept until now. A
 * disabled person without a closing row, or with an unfinished one, came back with a restored backup.
 */
export async function closeDueAccounts(db: Db, store: BlobStore, config: Pick<Config, 'email'>, limit = 20) {
  const due = await db.query<{ id: string }>(
    `SELECT p.id FROM principal p LEFT JOIN account_closing c ON c.principal_id = p.id
     WHERE ${DUE} ORDER BY c.closed_at NULLS FIRST, random() LIMIT $1`,
    [limit],
  )
  let finished = 0
  for (const { id } of due.rows) {
    if (!(await db.tx((q) => shut(q, config, id)))) continue
    const own = await db.query<{ id: string }>(OWN, [id])
    let left = false
    for (const s of own.rows) {
      if (!(await db.tx((q) => erase(q, s.id)))) left = true
      await removeRetired(db, store, s.id)
    }
    if (left) continue
    await db.query('UPDATE account_closing SET finished_at = now() WHERE principal_id = $1 AND finished_at IS NULL', [id])
    finished++
  }
  return finished
}

/**
 * The account ends: nobody can use it, its access ends everywhere, and what names the person goes. The
 * bare row stays, because team files and records point at it. Signing in again makes a new account.
 */
async function shut(q: Queryable, config: Pick<Config, 'email'>, id: string): Promise<boolean> {
  await lockPerson(q, id)
  const p = await q.query<{ name: string | null; shut: boolean; email: string | null; lobby: boolean }>(
    // Someone already disabled closed before, and came back with a backup: they were told then.
    `SELECT p.display_name AS name, c.closed_at IS NOT NULL AS shut, CASE WHEN p.status = 'active' THEN c.email END AS email,
       c.accesslobby_closed_at IS NOT NULL AS lobby FROM principal p LEFT JOIN account_closing c ON c.principal_id = p.id
     WHERE p.id = $1 AND ${DUE}`,
    [id],
  )
  // They changed their mind meanwhile.
  if (!p.rows[0]) return false
  if (p.rows[0].shut) return true

  const teams = await q.query<{ scope_id: string }>(
    `SELECT b.scope_id FROM scope_binding b JOIN storage_scope s ON s.id = b.scope_id
     WHERE b.principal_id = $1 AND s.kind = 'organization' ORDER BY b.scope_id`,
    [id],
  )
  for (const t of teams.rows) {
    await lockTree(q, t.scope_id)
    await endMembership(q, t.scope_id, id, 'removed')
  }
  // The team's history says who joined and left, by name.
  if (p.rows[0].name)
    await q.query(
      `UPDATE activity SET item_name = 'Someone' WHERE scope_id = ANY($1::uuid[]) AND action LIKE 'member.%' AND item_name = $2`,
      [teams.rows.map((t) => t.scope_id), p.rows[0].name],
    )

  const grants = await q.query<{ scope_id: string; id: string; file_id: string }>(
    `UPDATE access_grant SET revoked_at = now() WHERE principal_id = $1 AND revoked_at IS NULL RETURNING scope_id, id, file_id`,
    [id],
  )
  for (const g of grants.rows) await emit(q, g.scope_id, 'grant.revoked', g.file_id, { accessId: g.id })
  // Whoever invited them typed a name or an address.
  await q.query(`UPDATE access_invite SET label = 'Someone', email = NULL WHERE claimed_by = $1`, [id])
  for (const table of ['access_request', 'waiting_seen', 'waiting_seen_delivery', 'ended_share', 'entry_mark', 'team_membership', 'identity_link', 'browser_session', 'command_receipt', 'person_standing'])
    await q.query(`DELETE FROM ${table} WHERE principal_id = $1`, [id])

  // An app's place in AccessLobby is free again for whoever connects it next.
  await endHandoffs(q, `h.app_scope_id IN (${OWN})`, [id])
  await q.query(`UPDATE connected_app SET state = 'off', website = NULL, accesslobby_id = gen_random_uuid() WHERE scope_id IN (${OWN})`, [id])
  await q.query(
    `UPDATE principal SET display_name = NULL, status = 'disabled' WHERE id IN (SELECT principal_id FROM connected_app WHERE scope_id IN (${OWN}))`,
    [id],
  )
  // The app's own names for its shops or customers.
  await q.query(`DELETE FROM app_space WHERE scope_id IN (${OWN})`, [id])
  await endMedia(q, (await q.query<{ id: string }>(OWN, [id])).rows.map((s) => s.id))
  await q.query(
    `UPDATE storage_scope SET state = 'closed', label = 'Closed', owner_ref = 'closed:' || $1::text, policy_generation = policy_generation + 1
     WHERE id IN (${OWN})`,
    [id],
  )
  await q.query(`UPDATE principal SET status = 'disabled', display_name = NULL, person_ref = 'closed:' || $1::text WHERE id = $1::uuid`, [id])
  await q.query(
    `INSERT INTO account_closing (principal_id, closes_at, closed_at) VALUES ($1, now(), now())
     ON CONFLICT (principal_id) DO UPDATE SET closed_at = now(), email = NULL`,
    [id],
  )
  if (config.email && p.rows[0].email) await queueAccountNotice(q, 'account_closed', id, p.rows[0].email, new Date(), p.rows[0].lobby)
  await audit(q, id, 'account.closed', null)
  return true
}

/**
 * Delete what a closed workspace holds. Kept until later: held files, files with an open report, and
 * everything in a workspace that staff suspended. Answers whether nothing is left.
 */
async function erase(q: Queryable, scopeId: string): Promise<boolean> {
  await lockTree(q, scopeId)
  // The upload sweep gives back their space and removes their parts. An upload being checked gets an hour.
  await q.query(
    `UPDATE upload SET expires_at = now() - interval '1 day' WHERE scope_id = $1 AND stage IN ('created', 'uploading', 'verifying') AND expires_at > now()`,
    [scopeId],
  )
  await q.query('DELETE FROM export_job WHERE scope_id = $1', [scopeId])

  await q.query('UPDATE access_grant SET revoked_at = now() WHERE scope_id = $1 AND revoked_at IS NULL', [scopeId])
  await q.query('DELETE FROM shared_copy WHERE scope_id = $1', [scopeId])
  await q.query(`UPDATE access_invite SET revoked_at = coalesce(revoked_at, now()), label = 'Deleted', email = NULL WHERE scope_id = $1`, [scopeId])
  await q.query(
    `UPDATE file_link SET revoked_at = coalesce(revoked_at, now()), name = 'Deleted', label = NULL, password_hash = NULL WHERE scope_id = $1`,
    [scopeId],
  )
  await q.query(
    `UPDATE delivery SET revoked_at = coalesce(revoked_at, now()), title = 'Deleted', message = NULL, password_hash = NULL WHERE scope_id = $1`,
    [scopeId],
  )
  await q.query(`UPDATE delivery_item SET removed_at = coalesce(removed_at, now()), name = 'Deleted', folder = '' WHERE scope_id = $1`, [scopeId])
  await q.query('DELETE FROM client_page_item WHERE scope_id = $1', [scopeId])
  await q.query('DELETE FROM client_page WHERE scope_id = $1', [scopeId])
  await endHandoffs(q, 'h.scope_id = $1', [scopeId])
  await q.query('UPDATE file_handoff SET note = NULL WHERE scope_id = $1 AND note IS NOT NULL', [scopeId])
  await q.query('DELETE FROM file_pick WHERE app_scope_id = $1', [scopeId])
  await q.query('DELETE FROM file_reference WHERE app_scope_id = $1', [scopeId])

  const gone = await q.query<{ id: string }>(
    `WITH RECURSIVE kept AS (
       SELECT e.id, e.parent_id FROM entry e WHERE e.scope_id = $1 AND e.state <> 'purged' AND (
         (e.kind = 'file' AND ${heldFile('e.scope_id', 'e.id')})
         OR EXISTS (SELECT 1 FROM abuse_report r WHERE r.scope_id = $1 AND r.target_kind = 'file' AND r.target_id = e.id AND r.state = 'open')
         OR EXISTS (SELECT 1 FROM takedown t WHERE t.scope_id = $1 AND t.target_kind = 'workspace' AND t.lifted_at IS NULL))
       UNION
       SELECT p.id, p.parent_id FROM kept k JOIN entry p ON p.scope_id = $1 AND p.id = k.parent_id
     ) SELECT id FROM entry WHERE scope_id = $1 AND state <> 'purged' AND id NOT IN (SELECT id FROM kept)`,
    [scopeId],
  )
  if (gone.rows.length) await purgeEntries(q, scopeId, gone.rows.map((e) => e.id))

  for (const table of ['access_request', 'waiting_seen', 'waiting_seen_delivery', 'share_cut', 'activity', 'entry_mark', 'ended_share', 'collection', 'file_request', 'webhook_endpoint', 'version_rule', 'public_page', 'page_view', 'command_receipt'])
    await q.query(`DELETE FROM ${table} WHERE scope_id = $1`, [scopeId])
  // The last message, that the account has closed, goes once it is sent (src/email.ts).
  await q.query(`DELETE FROM email_message WHERE scope_id = $1 AND kind <> 'account_closed'`, [scopeId])
  await q.query(`UPDATE entry SET display_name = 'Deleted', normalized_name = 'deleted' WHERE scope_id = $1 AND state = 'purged' AND display_name <> 'Deleted'`, [scopeId])
  // Whoever has a file could otherwise tell from its fingerprint that it was here.
  await q.query(
    `UPDATE content c SET sha256 = decode(md5(gen_random_uuid()::text) || md5(gen_random_uuid()::text), 'hex'), media_type = 'application/x-deleted'
     WHERE c.scope_id = $1 AND c.media_type <> 'application/x-deleted' AND NOT EXISTS (
       SELECT 1 FROM placement p WHERE p.scope_id = c.scope_id AND p.content_id = c.id AND p.status <> 'retired')`,
    [scopeId],
  )
  await q.query(`UPDATE upload SET display_name = NULL, declared_sha256 = NULL WHERE scope_id = $1 AND stage NOT IN ('created', 'uploading', 'verifying')`, [scopeId])
  await q.query(
    `DELETE FROM upload_part p USING upload u WHERE p.scope_id = $1 AND u.scope_id = p.scope_id AND u.id = p.upload_id
       AND u.stage NOT IN ('created', 'uploading', 'verifying')`,
    [scopeId],
  )
  // Copies in storage and photo sizes go first, by their own jobs; then what is written about them.
  await q.query('DELETE FROM media_public WHERE scope_id = $1 AND removed_at IS NOT NULL', [scopeId])
  await q.query('DELETE FROM media_profile p WHERE p.owner_scope = $1 AND NOT EXISTS (SELECT 1 FROM rendition r WHERE r.profile = p.name)', [scopeId])
  const left = await q.query(
    `SELECT 1 FROM entry WHERE scope_id = $1 AND state <> 'purged'
     UNION ALL SELECT 1 FROM upload WHERE scope_id = $1 AND stage IN ('created', 'uploading', 'verifying')
     UNION ALL SELECT 1 FROM media_public WHERE scope_id = $1
     UNION ALL SELECT 1 FROM media_profile WHERE owner_scope = $1 LIMIT 1`,
    [scopeId],
  )
  return !left.rowCount
}
