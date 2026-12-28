import { randomUUID } from 'node:crypto'
import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { carryAbout } from '../about.ts'
import { noteActivity } from '../activity.ts'
import { actorOf, parse, type Deps } from '../app.ts'
import { requireEditor, requireRole, requireSharing, type Actor } from '../auth.ts'
import { EXPIRED, TRASH_PLAN, trashDays, trashDaysNow } from '../cleanup.ts'
import type { Db, Queryable } from '../db.ts'
import { closeToOthers, member, roleFor, type Member } from '../departments.ts'
import { ENTRY_COLUMNS, ENTRY_FROM, liveEntry, lockTree, requireFolder, toEntry, type EntryRow } from '../entries.ts'
import { endedSharing, endSharing, forgetEnded } from '../ended.ts'
import { ApiError, badRequest, conflict, notFound } from '../errors.ts'
import { affected, emit } from '../events.ts'
import { assertNotHeld, heldBelow } from '../holds.ts'
import { once, type Outcome } from '../idempotency.ts'
import { cleanName } from '../names.ts'
import { commit } from '../quota.ts'
import { assertSafe, type Safety } from '../safety.ts'
import { closeSensitive, labelOf } from '../sensitive.ts'
import { cutAbove, newlyReached, rejoin } from '../shares.ts'
import { accountsOf, storeOf, type BlobStore } from '../storage.ts'
import { assertNameFree } from './items.ts'
import { toRevision, VERSION_SELECT, type VersionRow } from './versions.ts'

const Change = z
  .object({ name: z.string().min(1).max(255).optional(), parentId: z.uuid().nullable().optional(), tags: z.array(z.string()).optional(), expiresAt: z.null().optional() })
  .strict()
  .refine((c) => Object.keys(c).length > 0, 'Send at least one change.')

const RestoreBody = z.object({ name: z.string().min(1).max(255).optional() }).strict()

type ItemParams = { scopeId: string; itemId: string }

/** If-Match carries the quoted revision the client last saw, for example "7". */
function ifMatch(req: FastifyRequest): number {
  const h = req.headers['if-match']
  if (h === undefined) throw new ApiError(428, 'revision_required', 'Send If-Match with the revision you last saw.')
  const m = typeof h === 'string' ? /^"([1-9][0-9]*)"$/.exec(h) : null
  if (!m) throw badRequest('invalid_revision', 'If-Match must be a quoted revision, for example "7".')
  return Number(m[1])
}
export function checkRevision(e: EntryRow, expected: number) {
  if (e.revision !== expected) throw new ApiError(412, 'stale_revision', 'This item changed since you opened it.')
}

async function reload(q: Queryable, scopeId: string, id: string) {
  const r = await q.query<EntryRow>(`SELECT ${ENTRY_COLUMNS} FROM ${ENTRY_FROM} WHERE e.scope_id = $1 AND e.id = $2`, [scopeId, id])
  return r.rows[0]!
}

/** A trashed item whose ancestors are all still active, so it can be restored or purged. */
async function trashedRoot(q: Queryable, scopeId: string, id: string, who: Member): Promise<EntryRow> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound()
  const r = await q.query<EntryRow & { dead: number }>(
    `WITH RECURSIVE up AS (
       SELECT scope_id, parent_id FROM entry WHERE scope_id = $1 AND id = $2
       UNION ALL
       SELECT p.scope_id, p.parent_id FROM entry p JOIN up ON p.scope_id = up.scope_id AND p.id = up.parent_id
     )
     SELECT ${ENTRY_COLUMNS},
       (SELECT count(*)::int FROM up JOIN entry a ON a.scope_id = up.scope_id AND a.id = up.parent_id WHERE a.state <> 'active') AS dead
     FROM ${ENTRY_FROM} WHERE e.scope_id = $1 AND e.id = $2 AND e.state = 'trashed'`,
    [scopeId, id],
  )
  const row = r.rows[0]
  if (!row || row.dead > 0) throw notFound()
  row.role = await roleFor(q, scopeId, row.department_id, who)
  return row
}

/** An item and every active item below it, itself first. */
async function activeBelow(q: Queryable, scopeId: string, id: string): Promise<string[]> {
  const r = await q.query<{ id: string }>(
    `WITH RECURSIVE down AS (
       SELECT id FROM entry WHERE scope_id = $1 AND id = $2
       UNION ALL
       SELECT c.id FROM entry c JOIN down ON c.scope_id = $1 AND c.parent_id = down.id WHERE c.state = 'active'
     ) SELECT id FROM down`,
    [scopeId, id],
  )
  return r.rows.map((x) => x.id)
}

/** Suggest a free sibling name such as "Report (2).pdf". */
async function freeName(q: Queryable, scopeId: string, parentId: string | null, display: string) {
  const dot = display.lastIndexOf('.')
  const [stem, ext] = dot > 0 ? [display.slice(0, dot), display.slice(dot)] : [display, '']
  for (let n = 2; n < 1000; n++) {
    const candidate = `${stem} (${n})${ext}`
    const r = await q.query(
      `SELECT 1 FROM entry WHERE scope_id = $1 AND parent_id IS NOT DISTINCT FROM $2::uuid AND normalized_name = $3 AND state = 'active'`,
      [scopeId, parentId, candidate.toLowerCase()],
    )
    if (r.rowCount === 0) return candidate
  }
  return `${stem} (${randomUUID().slice(0, 8)})${ext}`
}

/** A department's own folder is changed by the managers. */
function managesDepartment(item: EntryRow, who: Member | null) {
  if (item.department_id === item.id && (!who || item.role !== 'owner'))
    throw new ApiError(403, 'managers_only', 'Only a manager of this workspace can change a department’s folder.')
}

/**
 * Rename or move a live item, with its revision checked and the tree locked. `mayShare` refuses when
 * the move would show the item to people a folder above its new place is shared with. `who` is the
 * member who asks, or null for someone it is shared with, whose folders are already checked.
 */
export async function changeItem(
  q: Queryable,
  actor: Actor,
  scopeId: string,
  item: EntryRow,
  change: { name?: string; parentId?: string | null; expiresAt?: null },
  mayShare: () => Promise<unknown>,
  who: Member | null,
): Promise<EntryRow> {
  managesDepartment(item, who)
  const name = change.name === undefined ? { display: item.display_name, normalized: item.normalized_name } : cleanName(change.name)
  let parentId = item.parent_id
  if (change.parentId !== undefined) {
    if (item.department_id === item.id && change.parentId) throw conflict('department_folder', 'A department stays at the top of the workspace.')
    parentId = await requireFolder(q, scopeId, change.parentId, who)
    if (parentId) {
      // Refuse moving a folder into itself or anything below it.
      const cycle = await q.query(
        `WITH RECURSIVE up AS (
           SELECT id, parent_id FROM entry WHERE scope_id = $1 AND id = $2
           UNION ALL
           SELECT p.id, p.parent_id FROM entry p JOIN up ON p.scope_id = $1 AND p.id = up.parent_id
         ) SELECT 1 FROM up WHERE id = $3`,
        [scopeId, parentId, item.id],
      )
      if (cycle.rowCount > 0) throw conflict('cycle', 'A folder cannot move inside itself.')
    }
  }
  if (name.normalized !== item.normalized_name || parentId !== item.parent_id)
    await assertNameFree(q, scopeId, parentId, name.normalized, item.id)
  if (parentId !== item.parent_id) {
    const shown = await newlyReached(q, scopeId, item.id, parentId)
    if (shown.length) {
      await mayShare()
      await rejoin(q, scopeId, item.id, shown)
    }
  }
  await q.query(
    `UPDATE entry SET display_name = $3, normalized_name = $4, parent_id = $5,
       expires_at = CASE WHEN $6 THEN NULL ELSE expires_at END, revision = revision + 1, modified_at = now()
     WHERE scope_id = $1 AND id = $2`,
    [scopeId, item.id, name.display, name.normalized, parentId, change.expiresAt === null],
  )
  if (parentId !== item.parent_id) {
    const label = await labelOf(q, scopeId, item.id)
    if (label && !item.sensitive) {
      await closeSensitive(q, scopeId, item.id)
      await noteActivity(q, scopeId, actor.principalId, 'item.labelled', item.id, { kind: label.kind })
    }
    // Out of a labelled folder: the label stays on it. Taking it off is a decision of its own.
    if (!label && item.sensitive)
      await q.query('UPDATE entry SET sensitivity = $3 WHERE scope_id = $1 AND id = $2', [scopeId, item.id, item.sensitive.kind])
  }
  const e = await reload(q, scopeId, item.id)
  // Into a department: colleagues who are not in it lose their own links and shares to it.
  if (e.department_id && e.department_id !== item.department_id) await closeToOthers(q, scopeId, e.department_id)
  if (name.display !== item.display_name)
    await noteActivity(q, scopeId, actor.principalId, 'item.renamed', item.id, { from: item.display_name })
  if (parentId !== item.parent_id) await noteActivity(q, scopeId, actor.principalId, 'item.moved', item.id)
  await emit(q, scopeId, 'entry.updated', e.id)
  return e
}

export const lifecycleRoutes =
  ({ db, config, store }: Deps): FastifyPluginAsync =>
  async (app) => {
    /** Shared shape of the revision-checked commands below. */
    const command = (
      op: string,
      run: (q: Queryable, actor: Actor, req: FastifyRequest<{ Params: ItemParams }>, expected: number) => Promise<Outcome>,
    ) =>
      async (req: FastifyRequest<{ Params: ItemParams }>, reply: import('fastify').FastifyReply) => {
        const actor = actorOf(req)
        const expected = ifMatch(req)
        const { scopeId, itemId } = req.params
        const out = await db.tx(async (q) => {
          await requireEditor(q, actor, scopeId)
          return once(q, actor, scopeId, op, req.headers['idempotency-key'], { itemId, expected, body: req.body ?? null }, async () => {
            await lockTree(q, scopeId)
            return run(q, actor, req, expected)
          })
        })
        const body = out.body as { revision?: number }
        if (body?.revision) reply.header('ETag', `"${body.revision}"`)
        return reply.code(out.status).send(out.body)
      }

    app.patch<{ Params: ItemParams }>(
      '/scopes/:scopeId/items/:itemId',
      command('updateItem', async (q, actor, req, expected) => {
        const change = parse(Change, req.body)
        if (change.tags) throw badRequest('tags_unsupported', 'Tags are not available yet.')
        const { scopeId, itemId } = req.params
        const item = await liveEntry(q, scopeId, itemId, member(actor, 'editor'))
        checkRevision(item, expected)
        const e = await changeItem(q, actor, scopeId, item, change, () => requireSharing(q, actor, scopeId), member(actor, 'editor'))
        return { status: 200, body: toEntry(e, 'editor') }
      }),
    )

    app.post<{ Params: ItemParams }>(
      '/scopes/:scopeId/items/:itemId/trash',
      command('trashItem', async (q, actor, req, expected) => {
        const { scopeId, itemId } = req.params
        const item = await liveEntry(q, scopeId, itemId, member(actor, 'editor'))
        checkRevision(item, expected)
        managesDepartment(item, member(actor, 'editor'))
        // Marking the root hides the whole subtree at once. All sharing ends: restoring brings the
        // files back to this workspace only.
        const below = await activeBelow(q, scopeId, item.id)
        await endSharing(q, scopeId, below)
        await q.query(
          `UPDATE entry SET state = 'trashed', trashed_at = now(), trash_days = $3, revision = revision + 1, modified_at = now()
           WHERE scope_id = $1 AND id = $2`,
          [scopeId, item.id, await trashDaysNow(q, config, scopeId)],
        )
        await q.query('UPDATE storage_scope SET policy_generation = policy_generation + 1 WHERE id = $1', [scopeId])
        const e = await reload(q, scopeId, item.id)
        await noteActivity(q, scopeId, actor.principalId, 'item.trashed', item.id)
        await emit(q, scopeId, 'entry.trashed', e.id, affected(below))
        return { status: 200, body: toEntry(e, 'editor') }
      }),
    )

    app.post<{ Params: ItemParams }>(
      '/scopes/:scopeId/items/:itemId/restore',
      command('restoreItem', async (q, actor, req, expected) => {
        const { scopeId, itemId } = req.params
        const item = await trashedRoot(q, scopeId, itemId, member(actor, 'editor'))
        checkRevision(item, expected)
        managesDepartment(item, member(actor, 'editor'))
        // An optional new name lets an item come back next to a newer one with its old name.
        const body = parse(RestoreBody, req.body ?? {})
        const name = body.name ? cleanName(body.name) : { display: item.display_name, normalized: item.normalized_name }
        const taken = await q.query(
          `SELECT 1 FROM entry WHERE scope_id = $1 AND parent_id IS NOT DISTINCT FROM $2::uuid AND normalized_name = $3 AND state = 'active'`,
          [scopeId, item.parent_id, name.normalized],
        )
        if (taken.rowCount > 0) {
          const suggestion = await freeName(q, scopeId, item.parent_id, name.display)
          throw conflict('name_taken', `An item with this name is already here. Restore it with another name, such as "${suggestion}".`)
        }
        await q.query(
          `UPDATE entry SET state = 'active', trashed_at = NULL, trash_days = NULL,
             -- Bringing back a temporary file whose time is over means keeping it.
             expires_at = CASE WHEN expires_at <= now() THEN NULL ELSE expires_at END, display_name = $3, normalized_name = $4,
             revision = revision + 1, modified_at = now()
           WHERE scope_id = $1 AND id = $2`,
          [scopeId, item.id, name.display, name.normalized],
        )
        // Folders above it may be shared, perhaps only since: this item stays out of that.
        await cutAbove(q, scopeId, item.id)
        const e = await reload(q, scopeId, item.id)
        await noteActivity(q, scopeId, actor.principalId, 'item.restored', item.id)
        await emit(q, scopeId, 'entry.restored', e.id, affected(await activeBelow(q, scopeId, item.id)))
        return { status: 200, body: toEntry(e, 'editor') }
      }),
    )

    // What an item was shared as before it went to Trash, to offer sharing it again.
    app.get<{ Params: ItemParams }>('/scopes/:scopeId/items/:itemId/ended-sharing', async (req) => {
      const actor = actorOf(req)
      const { scopeId, itemId } = req.params
      return db.tx(async (q) => {
        await requireEditor(q, actor, scopeId, 'read')
        await liveEntry(q, scopeId, itemId, member(actor, 'editor'))
        return { items: await endedSharing(q, scopeId, itemId) }
      })
    })
    app.delete<{ Params: ItemParams }>('/scopes/:scopeId/items/:itemId/ended-sharing', async (req, reply) => {
      const actor = actorOf(req)
      const { scopeId, itemId } = req.params
      await db.tx(async (q) => {
        await requireEditor(q, actor, scopeId)
        await liveEntry(q, scopeId, itemId, member(actor, 'editor'))
        await forgetEnded(q, scopeId, itemId)
      })
      return reply.code(204).send()
    })

    app.delete<{ Params: ItemParams }>('/scopes/:scopeId/items/:itemId', async (req, reply) => {
      const actor = actorOf(req)
      const expected = ifMatch(req)
      const { scopeId, itemId } = req.params
      const out = await db.tx(async (q) => {
        await requireRole(q, actor, scopeId, 'owner')
        return once(q, actor, scopeId, 'purgeItem', req.headers['idempotency-key'], { itemId, expected }, async () => {
          await lockTree(q, scopeId)
          const item = await trashedRoot(q, scopeId, itemId, member(actor, 'owner'))
          checkRevision(item, expected)
          await assertNotHeld(q, scopeId, item.id)
          await noteActivity(q, scopeId, actor.principalId, 'item.purged', item.id)
          await purgeTree(q, scopeId, item.id, 'owner')
          return { status: 202, body: toEntry(await reload(q, scopeId, item.id), 'owner') }
        })
      })
      // Remove the bytes after the commit. A failure leaves a retired placement for the sweep.
      await removeRetired(db, store, scopeId).catch((e) => req.log.error(e))
      const body = out.body as { revision?: number }
      if (body?.revision) reply.header('ETag', `"${body.revision}"`)
      return reply.code(out.status).send(out.body)
    })

    app.post<{ Params: ItemParams & { versionId: string } }>(
      '/scopes/:scopeId/items/:itemId/versions/:versionId/restore',
      async (req, reply) => {
        const actor = actorOf(req)
        const expected = ifMatch(req)
        const { scopeId, itemId, versionId } = req.params
        const out = await db.tx(async (q) => {
          await requireEditor(q, actor, scopeId)
          return once(q, actor, scopeId, 'restoreVersion', req.headers['idempotency-key'], { itemId, versionId, expected }, async () => {
            const file = await liveEntry(q, scopeId, itemId, member(actor, 'editor'), true)
            if (file.kind !== 'file' || !/^[0-9a-f-]{36}$/i.test(versionId)) throw notFound()
            checkRevision(file, expected)
            const old = await q.query<{ content_id: string; byte_length: number; safety: Safety }>(
              `SELECT v.content_id, c.byte_length, c.safety FROM file_version v JOIN content c ON c.scope_id = v.scope_id AND c.id = v.content_id
               WHERE v.scope_id = $1 AND v.file_id = $2 AND v.id = $3 AND v.removed_at IS NULL`,
              [scopeId, file.id, versionId],
            )
            if (!old.rows[0]) throw notFound()
            assertSafe(old.rows[0].safety)
            const v = await q.query<{ id: string; created_at: Date }>(
              `INSERT INTO file_version (scope_id, file_id, sequence, content_id, created_by, restored_from)
               VALUES ($1, $2, (SELECT max(sequence) + 1 FROM file_version WHERE scope_id = $1 AND file_id = $2), $3, $4, $5)
               RETURNING id, created_at`,
              [scopeId, file.id, old.rows[0].content_id, actor.principalId, versionId],
            )
            await carryAbout(q, scopeId, versionId, v.rows[0]!.id)
            // The content is already retained in this file, so this charges nothing.
            await commit(q, scopeId, file.id, old.rows[0].content_id, old.rows[0].byte_length, 0, randomUUID())
            await q.query(
              `UPDATE entry SET current_version_id = $3, revision = revision + 1, modified_at = now() WHERE scope_id = $1 AND id = $2`,
              [scopeId, file.id, v.rows[0]!.id],
            )
            await noteActivity(q, scopeId, actor.principalId, 'version.restored', file.id)
            await emit(q, scopeId, 'version.restored', file.id, { versionId: v.rows[0]!.id, restoredFrom: versionId })
            const row = await q.query<VersionRow>(`${VERSION_SELECT} WHERE v.scope_id = $1 AND v.id = $2`, [scopeId, v.rows[0]!.id])
            return { status: 201, body: toRevision(row.rows[0]!) }
          })
        })
        const rev = await db.query<{ revision: number }>('SELECT revision FROM entry WHERE scope_id = $1 AND id = $2', [scopeId, itemId])
        if (rev.rows[0]) reply.header('ETag', `"${rev.rows[0].revision}"`)
        return reply.code(out.status).send(out.body)
      },
    )
  }

/**
 * Purge a trashed root and everything below it, inside the caller's transaction (tree locked):
 * free its space once per retained content, retire its placements and mark the entries purged.
 * The bytes go after commit (removeRetired).
 */
async function purgeTree(q: Queryable, scopeId: string, rootId: string, reason: 'owner' | 'retention' | 'expired') {
  // Everything below the trashed root goes with it.
  const subtree = (
    await q.query<{ id: string }>(
      `WITH RECURSIVE down AS (
         SELECT id FROM entry WHERE scope_id = $1 AND id = $2
         UNION ALL
         SELECT c.id FROM entry c JOIN down ON c.scope_id = $1 AND c.parent_id = down.id WHERE c.state <> 'purged'
       ) SELECT id FROM down`,
      [scopeId, rootId],
    )
  ).rows.map((r) => r.id)
  const bytes = await purgeEntries(q, scopeId, subtree)
  await emit(q, scopeId, 'entry.purged', rootId, { ...affected(subtree), bytes, reason })
}

/** Purge exactly these entries, with the tree locked. Answers the bytes freed. */
export async function purgeEntries(q: Queryable, scopeId: string, subtree: string[]): Promise<number> {
  const opId = randomUUID()
  // Release each retained content once per file, then retire its placements.
  const freed = await q.query<{ bytes: number }>(
    `UPDATE file_content_ref r SET ref_count = 0 FROM content c
     WHERE r.scope_id = $1 AND r.file_id = ANY($2::uuid[]) AND r.ref_count > 0
       AND c.scope_id = r.scope_id AND c.id = r.content_id
     RETURNING c.byte_length AS bytes`,
    [scopeId, subtree],
  )
  const bytes = freed.rows.reduce((n, r) => n + r.bytes, 0)
  await q.query(
    `INSERT INTO usage_entry (scope_id, action, operation_id, logical_delta) VALUES ($1, 'purge', $2, $3)`,
    [scopeId, opId, -bytes],
  )
  await q.query(`UPDATE quota SET committed_bytes = committed_bytes - $2, updated_at = now() WHERE scope_id = $1`, [scopeId, bytes])
  await q.query(
    `UPDATE placement p SET status = 'retired', preferred = false FROM file_version v
     WHERE v.scope_id = $1 AND v.file_id = ANY($2::uuid[]) AND p.scope_id = v.scope_id AND p.content_id = v.content_id
       AND p.status <> 'retired'
       -- A copy elsewhere still uses these bytes.
       AND NOT EXISTS (SELECT 1 FROM file_content_ref r WHERE r.scope_id = p.scope_id AND r.content_id = p.content_id
         AND r.ref_count > 0 AND NOT (r.file_id = ANY($2::uuid[])))`,
    [scopeId, subtree],
  )
  // Its words go now, not with the next sweep.
  await q.query(
    `DELETE FROM content_text t USING file_version v WHERE v.scope_id = $1 AND v.file_id = ANY($2::uuid[]) AND t.scope_id = v.scope_id AND t.content_id = v.content_id
       AND NOT EXISTS (SELECT 1 FROM placement p WHERE p.scope_id = t.scope_id AND p.content_id = t.content_id AND p.status <> 'retired')`,
    [scopeId, subtree],
  )
  await q.query(`DELETE FROM ended_share WHERE scope_id = $1 AND file_id = ANY($2::uuid[])`, [scopeId, subtree])
  // What was said about its versions, the comments on them and clients' answers go with the file.
  await q.query(
    `DELETE FROM version_about a USING file_version v
     WHERE v.scope_id = $1 AND v.file_id = ANY($2::uuid[]) AND a.scope_id = v.scope_id AND a.version_id = v.id`,
    [scopeId, subtree],
  )
  await q.query(`DELETE FROM comment_thread WHERE scope_id = $1 AND file_id = ANY($2::uuid[])`, [scopeId, subtree])
  await q.query(`DELETE FROM link_answer WHERE scope_id = $1 AND file_id = ANY($2::uuid[])`, [scopeId, subtree])
  const items = await q.query(`DELETE FROM delivery_answer_item WHERE scope_id = $1 AND file_id = ANY($2::uuid[])`, [scopeId, subtree])
  if (items.rowCount)
    await q.query(
      `DELETE FROM delivery_answer a WHERE a.scope_id = $1
         AND NOT EXISTS (SELECT 1 FROM delivery_answer_item i WHERE i.scope_id = a.scope_id AND i.answer_id = a.id)`,
      [scopeId],
    )
  await q.query(
    `UPDATE entry SET state = 'purged', trashed_at = NULL, revision = revision + 1, modified_at = now()
     WHERE scope_id = $1 AND id = ANY($2::uuid[])`,
    [scopeId, subtree],
  )
  return bytes
}

/** For entry e: a row when a folder above it is in Trash or gone. */
const DEAD_ABOVE = `WITH RECURSIVE up AS (
    SELECT p.scope_id, p.parent_id, p.state FROM entry p WHERE p.scope_id = e.scope_id AND p.id = e.parent_id
    UNION ALL
    SELECT p.scope_id, p.parent_id, p.state FROM entry p JOIN up ON p.scope_id = up.scope_id AND p.id = up.parent_id
  ) SELECT 1 FROM up WHERE up.state <> 'active'`

/**
 * Empty trash automatically: purge trashed roots (items trashed directly, under live folders) whose
 * time is over: `days`, unless their plan or the day they were trashed says otherwise (trashDays).
 * Each runs in its own transaction and rechecks the item under the tree lock, so a restore or a
 * hold that wins the race keeps the item.
 */
export async function emptyExpiredTrash(db: Db, store: BlobStore, days: number, limit = 50) {
  const DUE = `e.state = 'trashed' AND e.trashed_at < now() - make_interval(days => ${trashDays('$1')})
       AND NOT EXISTS (${DEAD_ABOVE}) AND NOT ${heldBelow('e.scope_id', 'e.id')}`
  const due = await db.query<{ scope_id: string; id: string }>(
    `SELECT e.scope_id, e.id FROM entry e ${TRASH_PLAN} WHERE ${DUE} ORDER BY e.trashed_at LIMIT $2`,
    [days, limit],
  )
  let purged = 0
  for (const { scope_id: scopeId, id } of due.rows) {
    const done = await db.tx(async (q) => {
      await lockTree(q, scopeId)
      const still = await q.query(
        `SELECT 1 FROM entry e ${TRASH_PLAN} WHERE e.scope_id = $2 AND e.id = $3 AND ${DUE}`,
        [days, scopeId, id],
      )
      if (still.rowCount === 0) return false
      await purgeTree(q, scopeId, id, 'retention')
      return true
    })
    if (done) purged++
  }
  if (purged) await removeRetired(db, store)
  return purged
}

/**
 * Delete the temporary files of apps whose time is over (docs/31-apps.md). The app that stored them
 * said how long they stay, so they skip Trash.
 */
export async function removeExpiredFiles(db: Db, store: BlobStore, limit = 100) {
  // Inside a trashed folder a file waits for that folder.
  const due = await db.query<{ scope_id: string; id: string }>(
    `SELECT e.scope_id, e.id FROM entry e WHERE ${EXPIRED} AND NOT EXISTS (${DEAD_ABOVE}) ORDER BY e.expires_at LIMIT $1`,
    [limit],
  )
  let removed = 0
  for (const { scope_id: scopeId, id } of due.rows)
    removed += await db.tx(async (q) => {
      await lockTree(q, scopeId)
      const still = await q.query(`SELECT 1 FROM entry e WHERE e.scope_id = $1 AND e.id = $2 AND ${EXPIRED} AND NOT EXISTS (${DEAD_ABOVE})`, [
        scopeId,
        id,
      ])
      if (!still.rowCount) return 0
      // Nothing live is left to end, but unfinished galleries may name the file.
      await endSharing(q, scopeId, [id])
      await purgeTree(q, scopeId, id, 'expired')
      return 1
    })
  if (removed) await removeRetired(db, store)
  return removed
}

/** Delete the bytes of retired placements in a scope. Safe to repeat. */
export async function removeRetired(db: Db, store: BlobStore, scopeId?: string) {
  const r = await db.query<{ scope_id: string; id: string; account_id: string; locator: string }>(
    `SELECT scope_id, id, account_id, locator FROM placement WHERE status = 'retired' AND account_id = ANY($1::text[]) AND ($2::uuid IS NULL OR scope_id = $2::uuid)
     LIMIT 500`,
    [accountsOf(store), scopeId ?? null],
  )
  for (const p of r.rows) {
    await storeOf(store, p.account_id).remove(p.locator)
    await db.query(`DELETE FROM placement WHERE scope_id = $1 AND id = $2 AND status = 'retired'`, [p.scope_id, p.id])
  }
  return r.rows.length
}
