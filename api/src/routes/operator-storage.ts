import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { parse, type Deps } from '../app.ts'
import type { Queryable } from '../db.ts'
import { ApiError, badRequest, conflict, notFound } from '../errors.ts'
import { damagedCopies } from '../reread.ts'
import { activeStores } from '../storage.ts'
import { planMoves } from '../store-moves.ts'

const Account = z.string().min(1).max(100)
const RuleBody = z
  .object({
    id: z.uuid(),
    name: z.string().trim().min(1).max(80),
    storage: Account,
    secondCopy: Account.nullable(),
    what: z.enum(['files', 'previews']),
    workspaceId: z.uuid().nullable(),
    workspaceKind: z.enum(['personal', 'organization', 'application']).nullable(),
    planId: z.uuid().nullable(),
    media: z.enum(['image', 'video', 'audio', 'other']).nullable(),
    minBytes: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).nullable(),
    state: z.enum(['current', 'old', 'trash']).nullable(),
    publicOnly: z.boolean(),
    minAgeDays: z.number().int().min(1).max(36500).nullable(),
  })
  .strict()
const RulesBody = z.object({ revision: z.number().int().min(1), rules: z.array(RuleBody).max(50) }).strict()
const CopyId = z.object({ workspaceId: z.uuid(), copyId: z.uuid() })
const MovingBody = z.object({ revision: z.number().int().min(1), moving: z.boolean() }).strict()

const RULES = `SELECT id, name, account_id AS storage, second_account_id AS "secondCopy", what, scope_id AS "workspaceId",
  scope_kind AS "workspaceKind", plan_id AS "planId", media, min_bytes AS "minBytes", state, public AS "publicOnly",
  min_age_days AS "minAgeDays" FROM storage_rule ORDER BY position`

/** Which storage keeps which files. Registered with the operator-only routes, so their check applies. */
export function storageRuleRoutes(
  own: FastifyInstance,
  { db, store }: Deps,
  audit: (q: Queryable, req: FastifyRequest, action: string, target: string | null, scopeId?: string | null) => Promise<unknown>,
) {
  const stores = activeStores(store)
  const read = async () => {
    const [setting, rules, plan, copies, problems] = await Promise.all([
      db.query<{ moving: boolean; revision: number }>(`SELECT moving, revision FROM storage_setting`),
      db.query<z.infer<typeof RuleBody>>(RULES),
      planMoves(db, store),
      db.query<{ second: number; second_bytes: number; behind: number; behind_bytes: number }>(
        `SELECT count(*) FILTER (WHERE p.retire_after IS NULL)::int AS second,
           coalesce(sum(c.byte_length) FILTER (WHERE p.retire_after IS NULL), 0)::bigint AS second_bytes,
           count(*) FILTER (WHERE p.retire_after IS NOT NULL)::int AS behind,
           coalesce(sum(c.byte_length) FILTER (WHERE p.retire_after IS NOT NULL), 0)::bigint AS behind_bytes
         FROM placement p JOIN content c ON c.scope_id = p.scope_id AND c.id = p.content_id
         WHERE NOT p.preferred AND p.status = 'verified' AND (p.purpose = 'replica' OR p.retire_after IS NOT NULL)
           AND NOT EXISTS (SELECT 1 FROM storage_damage d WHERE d.scope_id = p.scope_id AND d.placement_id = p.id)`,
      ),
      db.query<{ reason: string; count: number }>(
        `SELECT reason, count(*)::int AS count FROM storage_problem GROUP BY reason ORDER BY count DESC, reason LIMIT 20`,
      ),
    ])
    const c = copies.rows[0]!
    return {
      ...setting.rows[0]!,
      stores: stores.map((s) => ({ id: s.account, adapter: s.adapter, main: s === store })),
      rules: rules.rows,
      toDo: plan,
      secondCopies: { files: c.second, bytes: c.second_bytes },
      leftBehind: { files: c.behind, bytes: c.behind_bytes },
      problems: problems.rows,
    }
  }
  const current = async (q: Queryable, revision: number) => {
    const r = await q.query<{ revision: number }>('SELECT revision FROM storage_setting FOR UPDATE')
    if (r.rows[0]!.revision !== revision)
      throw new ApiError(412, 'stale_revision', 'Someone else changed the storage rules. Read them again first.')
  }

  own.get('/operator/storage', read)

  const damaged = async () => ({
    items: (await damagedCopies(db, 100)).map((d) => ({
      workspaceId: d.scope_id,
      copyId: d.id,
      storage: d.account_id,
      key: d.locator,
      bytes: d.byte_length,
      found: d.found,
      foundAt: new Date(d.first_found_at).toISOString(),
      served: d.preferred,
      others: d.others,
      ...(d.repaired_at ? { repairedAt: new Date(d.repaired_at).toISOString() } : {}),
      deleting: !!d.remove_asked_at,
    })),
  })
  own.get('/operator/storage/damage', damaged)

  // Only asks: the job remove-damaged-copies reads the good copy again before anything goes.
  own.post('/operator/storage/damage/:workspaceId/:copyId/delete', async (req) => {
    const { workspaceId, copyId } = parse(CopyId, req.params)
    await db.tx(async (q) => {
      const r = await q.query<{ preferred: boolean; good: boolean }>(
        `SELECT p.preferred, EXISTS (SELECT 1 FROM placement s WHERE s.scope_id = p.scope_id AND s.content_id = p.content_id AND s.preferred
             AND s.status = 'verified' AND NOT EXISTS (SELECT 1 FROM storage_damage e WHERE e.scope_id = s.scope_id AND e.placement_id = s.id)) AS good
         FROM placement p JOIN storage_damage d ON d.scope_id = p.scope_id AND d.placement_id = p.id
         WHERE p.scope_id = $1 AND p.id = $2 AND p.status = 'verified' FOR UPDATE OF d`,
        [workspaceId, copyId],
      )
      const copy = r.rows[0]
      if (!copy) throw notFound()
      if (copy.preferred || !copy.good) throw conflict('no_good_copy', 'No good copy of this file is in use, so the damaged one stays.')
      await q.query(`UPDATE storage_damage SET remove_asked_at = coalesce(remove_asked_at, now()) WHERE scope_id = $1 AND placement_id = $2`, [workspaceId, copyId])
      await audit(q, req, 'storage.delete-damaged', copyId, workspaceId)
    })
    return damaged()
  })

  // The whole list at once, so the order never passes through a state nobody chose.
  own.put('/operator/storage/rules', async (req) => {
    const { revision, rules } = parse(RulesBody, req.body)
    const names = new Set(stores.map((s) => s.account))
    for (const r of rules) {
      if (!names.has(r.storage) || (r.secondCopy && !names.has(r.secondCopy)))
        throw badRequest('unknown_storage', `“${r.name}” names a storage that is not set up.`)
      if (r.secondCopy === r.storage) throw badRequest('same_storage', `“${r.name}” keeps both copies in one storage.`)
      if (r.what === 'previews' && (r.secondCopy || r.media || r.minBytes || r.state || r.publicOnly || r.minAgeDays))
        throw badRequest('previews_only', `“${r.name}” is for previews, which can only be chosen by workspace or plan.`)
    }
    if (new Set(rules.map((r) => r.id)).size !== rules.length) throw badRequest('same_rule', 'A rule is in the list twice.')
    await db.tx(async (q) => {
      await current(q, revision)
      const missing = async (table: 'storage_scope' | 'plan', ids: (string | null)[]) => {
        const wanted = [...new Set(ids.filter((x) => x !== null))]
        const r = await q.query(`SELECT id FROM ${table} WHERE id = ANY($1::uuid[]) FOR SHARE`, [wanted])
        return r.rowCount !== wanted.length
      }
      if (await missing('storage_scope', rules.map((r) => r.workspaceId))) throw badRequest('unknown_workspace', 'A rule names a workspace that does not exist.')
      if (await missing('plan', rules.map((r) => r.planId))) throw badRequest('unknown_plan', 'A rule names a plan that does not exist.')
      await q.query('DELETE FROM storage_rule')
      for (const [i, r] of rules.entries())
        await q.query(
          `INSERT INTO storage_rule (id, position, name, account_id, second_account_id, what, scope_id, scope_kind, plan_id, media, min_bytes, state, public, min_age_days)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
          [r.id, i + 1, r.name, r.storage, r.secondCopy, r.what, r.workspaceId, r.workspaceKind, r.planId, r.media, r.minBytes, r.state, r.publicOnly, r.minAgeDays],
        )
      // Changed rules never start moving files by themselves: what they would move is shown first.
      await q.query('UPDATE storage_setting SET moving = false, revision = revision + 1, next_look_at = now()')
      await audit(q, req, 'storage.rules', null)
    })
    return read()
  })

  own.put('/operator/storage/moving', async (req) => {
    const { revision, moving } = parse(MovingBody, req.body)
    await db.tx(async (q) => {
      await current(q, revision)
      await q.query('UPDATE storage_setting SET moving = $1, revision = revision + 1, next_look_at = now()', [moving])
      await q.query('UPDATE storage_problem SET next_attempt_at = now()')
      await audit(q, req, moving ? 'storage.move' : 'storage.stop', null)
    })
    return read()
  })
}
