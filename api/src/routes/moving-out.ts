import { randomUUID } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { noteActivity } from '../activity.ts'
import { actorOf, parse, type Deps } from '../app.ts'
import { requireRole, type Actor } from '../auth.ts'
import type { Queryable } from '../db.ts'
import { ApiError, conflict, notFound } from '../errors.ts'
import { once } from '../idempotency.ts'
import { countItems, KINDS, listItems, sealKeys, type JobRow } from '../moving-out.ts'
import { STARTED } from '../moving-out-manifest.ts'
import { enforce, RateLimiter } from '../ratelimit.ts'
import { sealerFor } from '../sealed.ts'
import { checkEndpoint, openTarget, TargetError, type Target, type TargetKeys } from '../target.ts'

const Keys = z.object({
  accessKeyId: z.string().trim().min(1).max(256).regex(/^[\x21-\x7e]+$/, 'has characters a key cannot have'),
  secretAccessKey: z.string().trim().min(1).max(512).regex(/^[\x21-\x7e]+$/, 'has characters a key cannot have'),
})
const Start = Keys.extend({
  endpoint: z.string().trim().min(1).max(300),
  region: z.string().trim().max(64).regex(/^[a-z0-9-]*$/i, 'has only letters, numbers and dashes').default(''),
  bucket: z.string().trim().regex(/^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$/i, 'is not a bucket name'),
  prefix: z
    .string()
    .trim()
    .max(200)
    .regex(/^[A-Za-z0-9 _.()/-]*$/, 'has only letters, numbers, spaces and - _ . ( ) /')
    .default(''),
  folderIds: z.array(z.uuid()).min(1).max(500).nullable().default(null),
  kinds: z.array(z.enum(KINDS)).min(1).nullable().default(null),
  versions: z.enum(['all', 'current']).default('all'),
  trash: z.boolean().default(false),
}).strict()
const Resume = Keys.strict()

const PROBLEMS = 100
const SAYS: Record<TargetError['problem'], string> = {
  refused: 'That storage refused the keys. Check them, the region, and that they may read and write in this bucket.',
  bucket: 'That storage has no such bucket. Check its name, the address and the region.',
  blocked: 'The address must be reachable from the public internet.',
  unreachable: 'That storage did not answer. Check the address and try again.',
  mismatch: 'That storage returned something else than DonLoft wrote. It cannot be used.',
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const iso = (d: Date | string) => new Date(d).toISOString()

async function toJob(q: Queryable, j: JobRow) {
  const counts = j.report ?? (await countItems(q, j.scope_id, j.id))
  return {
    id: j.id,
    state: j.state,
    ...(j.reason ? { reason: j.reason } : {}),
    // It is waiting to try a storage again that did not answer.
    ...(j.state === 'running' && j.attempts ? { waiting: true } : {}),
    target: j.target,
    selection: j.selection,
    createdAt: iso(j.created_at),
    ...(j.finished_at ? { finishedAt: iso(j.finished_at) } : {}),
    ...counts,
  }
}

/** Moving a workspace to the owner's own storage (docs/32-moving-out.md). Owners only. */
export const movingOutRoutes =
  ({ db, config }: Deps): FastifyPluginAsync =>
  async (app) => {
    const sealer = sealerFor(config.secretsKey)
    // Each start or resume makes DonLoft connect to an address someone typed.
    const tries = new RateLimiter(db, 'moving-out', 10, 60_000)
    type S = { scopeId: string }
    type J = S & { exportId: string }

    async function load(q: Queryable, p: J, lock = false) {
      if (!UUID.test(p.exportId)) throw notFound()
      const r = await q.query<JobRow>(`SELECT * FROM export_job WHERE scope_id = $1 AND id = $2${lock ? ' FOR UPDATE' : ''}`, [p.scopeId, p.exportId])
      if (!r.rows[0]) throw notFound()
      return r.rows[0]
    }
    const audit = (q: Queryable, scopeId: string, actor: Actor, action: string, id: string, requestId: string) =>
      q.query(
        `INSERT INTO audit_event (scope_id, actor_id, action, target_id, decision, request_id) VALUES ($1, $2, $3, $4, 'allowed', $5)`,
        [scopeId, actor.principalId, action, id, requestId],
      )
    /** Write and read back one small file with these keys. */
    async function tryOut(target: Target, keys: TargetKeys) {
      const t = openTarget(target, keys, { allowLocal: config.exportsAllowLocal, signal: AbortSignal.timeout(20_000) })
      try {
        await t.tryOut('README.txt', STARTED)
      } catch (e) {
        const problem = e instanceof TargetError ? e.problem : 'unreachable'
        throw new ApiError(422, `target_${problem}`, SAYS[problem])
      } finally {
        t.close()
      }
    }

    app.get<{ Params: S }>('/scopes/:scopeId/exports', async (req) => {
      const actor = actorOf(req)
      return db.tx(async (q) => {
        await requireRole(q, actor, req.params.scopeId, 'owner', 'read')
        const r = await q.query<JobRow>(`SELECT * FROM export_job WHERE scope_id = $1 ORDER BY created_at DESC, id LIMIT 10`, [req.params.scopeId])
        const items = []
        for (const j of r.rows) items.push(await toJob(q, j))
        return { items }
      })
    })

    app.post<{ Params: S }>('/scopes/:scopeId/exports', async (req, reply) => {
      const actor = actorOf(req)
      const { accessKeyId, secretAccessKey, endpoint, region, bucket, prefix, ...selection } = parse(Start, req.body)
      const { scopeId } = req.params
      await requireRole(db, actor, scopeId, 'owner', 'read')
      const key = req.headers['idempotency-key']
      // The secret is never part of what is remembered about the request.
      const asked = { accessKeyId, endpoint, region, bucket, prefix, ...selection }
      const done = async (q: Queryable) =>
        typeof key === 'string' &&
        (await q.query(`SELECT 1 FROM command_receipt WHERE scope_id = $1 AND principal_id = $2 AND operation = 'startExport' AND idempotency_key = $3`, [scopeId, actor.principalId, key])).rowCount
      const id = randomUUID()
      const folder = prefix.split('/').map((s) => s.trim()).filter((s) => s && s !== '.' && s !== '..')
      const target: Target = {
        endpoint: checkEndpoint(endpoint, config.exportsAllowLocal),
        region: region || 'us-east-1',
        bucket,
        // A new folder each time, so nothing already in the bucket is ever written over.
        folder: [...folder, `DonLoft ${new Date().toISOString().slice(0, 10)} ${id.slice(0, 8)}`].join('/') + '/',
      }
      const keys = { accessKeyId, secretAccessKey }
      const busy = () => conflict('export_active', 'This workspace is already being copied. Wait for it, or stop it first.')
      if (!(await done(db))) {
        if ((await db.query(`SELECT 1 FROM export_job WHERE scope_id = $1 AND state IN ('running', 'paused')`, [scopeId])).rowCount) throw busy()
        await enforce(tries, actor.principalId)
        await tryOut(target, keys)
      }
      const out = await db.tx(async (q) => {
        await requireRole(q, actor, scopeId, 'owner', 'read')
        return once(q, actor, scopeId, 'startExport', key, asked, async () => {
          await q.query('SELECT 1 FROM storage_scope WHERE id = $1 FOR NO KEY UPDATE', [scopeId])
          if ((await q.query(`SELECT 1 FROM export_job WHERE scope_id = $1 AND state IN ('running', 'paused')`, [scopeId])).rowCount) throw busy()
          await q.query(
            `INSERT INTO export_job (scope_id, id, created_by, selection, target, keys, key_id, keys_at) VALUES ($1, $2, $3, $4, $5, $6, $7, now())`,
            [scopeId, id, actor.principalId, JSON.stringify(selection), JSON.stringify(target), sealKeys(sealer, scopeId, id, keys), sealer.id],
          )
          await listItems(q, scopeId, id, selection)
          const job = await toJob(q, await load(q, { scopeId, exportId: id }))
          if (!job.versions) throw conflict('nothing_to_copy', 'There are no files in what you chose.')
          await audit(q, scopeId, actor, 'export.start', id, req.id)
          await noteActivity(q, scopeId, actor.principalId, 'export.started', null, { bucket })
          return { status: 201, body: job }
        })
      })
      return reply.code(out.status).send(out.body)
    })

    app.get<{ Params: J }>('/scopes/:scopeId/exports/:exportId', async (req) => {
      const actor = actorOf(req)
      return db.tx(async (q) => {
        await requireRole(q, actor, req.params.scopeId, 'owner', 'read')
        const j = await load(q, req.params)
        const problems = await q.query<{ path: string; state: string; reason: string }>(
          `SELECT path, state, reason FROM export_item WHERE scope_id = $1 AND job_id = $2 AND state IN ('failed', 'skipped') ORDER BY path LIMIT ${PROBLEMS}`,
          [j.scope_id, j.id],
        )
        return { ...(await toJob(q, j)), problems: problems.rows }
      })
    })

    // Go on with a paused copy, or try the files that failed again. The keys were deleted, so they are asked for again.
    app.post<{ Params: J }>('/scopes/:scopeId/exports/:exportId/resume', async (req) => {
      const actor = actorOf(req)
      const keys = parse(Resume, req.body)
      const { scopeId, exportId } = req.params
      await requireRole(db, actor, scopeId, 'owner', 'read')
      const found = await load(db, req.params)
      const may = (j: JobRow) => {
        if (j.state === 'paused') return
        if (j.state !== 'done' || !j.report?.failed) throw conflict('nothing_to_resume', 'This copy has nothing left to do.')
        if (Date.now() - new Date(j.finished_at!).getTime() > 29 * 24 * 3600_000)
          throw conflict('too_old', 'This copy is too old to continue. Start a new one.')
      }
      may(found)
      await enforce(tries, actor.principalId)
      await tryOut(found.target, keys)
      return db.tx(async (q) => {
        await requireRole(q, actor, scopeId, 'owner', 'read')
        may(await load(q, req.params, true))
        await q.query(
          // Whoever gives the keys now answers for the copy.
          `UPDATE export_job SET state = 'running', reason = NULL, created_by = $3, keys = $4, key_id = $5, keys_at = now(), attempts = 0,
             next_attempt_at = now(), finished_at = NULL, report = NULL WHERE scope_id = $1 AND id = $2`,
          [scopeId, exportId, actor.principalId, sealKeys(sealer, scopeId, found.id, keys), sealer.id],
        )
        await q.query(`UPDATE export_item SET state = 'pending', reason = NULL WHERE scope_id = $1 AND job_id = $2 AND state = 'failed'`, [scopeId, exportId])
        await audit(q, scopeId, actor, 'export.resume', found.id, req.id)
        return toJob(q, await load(q, req.params))
      })
    })

    app.post<{ Params: J }>('/scopes/:scopeId/exports/:exportId/cancel', async (req) => {
      const actor = actorOf(req)
      const { scopeId, exportId } = req.params
      return db.tx(async (q) => {
        await requireRole(q, actor, scopeId, 'owner', 'read')
        const j = await load(q, req.params, true)
        if (j.state === 'running' || j.state === 'paused') {
          await q.query(
            `UPDATE export_job SET state = 'cancelled', reason = 'asked', finished_at = now(), keys = NULL, key_id = NULL, keys_at = NULL,
               lease_token = NULL, lease_until = NULL, report = $3 WHERE scope_id = $1 AND id = $2`,
            [scopeId, exportId, JSON.stringify(await countItems(q, scopeId, j.id))],
          )
          await audit(q, scopeId, actor, 'export.cancel', j.id, req.id)
        }
        return toJob(q, await load(q, req.params))
      })
    })
  }
