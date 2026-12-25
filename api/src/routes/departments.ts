import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { noteActivity } from '../activity.ts'
import { actorOf, parse, type Deps } from '../app.ts'
import { requireRole, type Actor, type Role } from '../auth.ts'
import type { Queryable } from '../db.ts'
import { closeToOthers, member } from '../departments.ts'
import { liveEntry, lockTree } from '../entries.ts'
import { badRequest, conflict, notFound } from '../errors.ts'
import { emit } from '../events.ts'
import { once } from '../idempotency.ts'
import { cleanName } from '../names.ts'
import { makeFolder } from './items.ts'

/**
 * Department folders of a team (docs/departments.md). Managers make them and choose who is in them and
 * whether they may edit there. src/departments.ts is where the rest of the API asks who may open what.
 */
const Members = z.array(z.object({ id: z.uuid(), access: z.enum(['viewer', 'editor']) }).strict()).max(1000)
const New = z.object({ name: z.string().min(1).max(255), members: Members }).strict()
const Save = z.object({ members: Members }).strict()

export const departmentRoutes =
  ({ db }: Deps): FastifyPluginAsync =>
  async (app) => {
    type S = { scopeId: string }
    type D = S & { folderId: string }

    // Managers see all of them, others only those they are in.
    app.get<{ Params: S }>('/scopes/:scopeId/departments', async (req) => {
      const actor = actorOf(req)
      const { scopeId } = req.params
      return db.tx(async (q) => {
        const role = await requireRole(q, actor, scopeId, 'viewer')
        await requireTeam(q, scopeId)
        return { items: await departments(q, actor, scopeId, role) }
      })
    })

    app.post<{ Params: S }>('/scopes/:scopeId/departments', async (req, reply) => {
      const actor = actorOf(req)
      const body = parse(New, req.body)
      const name = cleanName(body.name)
      const { scopeId } = req.params
      const out = await db.tx(async (q) => {
        const role = await requireRole(q, actor, scopeId, 'owner')
        return once(q, actor, scopeId, 'createDepartment', req.headers['idempotency-key'], body, async () => {
          await requireTeam(q, scopeId)
          await lockTree(q, scopeId)
          const folder = await makeFolder(q, actor, scopeId, null, name)
          await save(q, req, scopeId, folder.id, body.members)
          return { status: 201, body: (await departments(q, actor, scopeId, role, folder.id))[0] }
        })
      })
      return reply.code(out.status).send(out.body)
    })

    // Turn a folder into a department, or change who is in it. The list replaces the one before.
    app.put<{ Params: D }>('/scopes/:scopeId/departments/:folderId', async (req) => {
      const actor = actorOf(req)
      const body = parse(Save, req.body)
      const { scopeId, folderId } = req.params
      return db.tx(async (q) => {
        const role = await requireRole(q, actor, scopeId, 'owner')
        await requireTeam(q, scopeId)
        await lockTree(q, scopeId)
        const folder = await liveEntry(q, scopeId, folderId, member(actor, 'owner'))
        if (folder.kind !== 'folder') throw badRequest('not_a_folder', 'Only a folder can be a department.')
        if (folder.parent_id) throw conflict('not_at_top', 'Move this folder to the top of the workspace first.')
        await save(q, req, scopeId, folder.id, body.members)
        return (await departments(q, actor, scopeId, role, folder.id))[0]
      })
    })

    // From then on the folder is an ordinary one, open to the whole team.
    app.delete<{ Params: D }>('/scopes/:scopeId/departments/:folderId', async (req, reply) => {
      const actor = actorOf(req)
      const { scopeId, folderId } = req.params
      await db.tx(async (q) => {
        await requireRole(q, actor, scopeId, 'owner')
        await requireTeam(q, scopeId)
        await lockTree(q, scopeId)
        const folder = await liveEntry(q, scopeId, folderId, member(actor, 'owner'))
        if (folder.department_id !== folder.id) throw notFound()
        await q.query('DELETE FROM department WHERE scope_id = $1 AND folder_id = $2', [scopeId, folder.id])
        await mark(q, scopeId, folder.id)
        await noteActivity(q, scopeId, actor.principalId, 'department.opened', folder.id)
        await audit(q, req, scopeId, 'department.remove', folder.id)
      })
      return reply.code(204).send()
    })
  }

/** Only a team has departments. */
async function requireTeam(q: Queryable, scopeId: string) {
  const t = await q.query(`SELECT 1 FROM storage_scope WHERE id = $1 AND kind = 'organization'`, [scopeId])
  if (!t.rowCount) throw notFound()
}

/** Has the database work out again which department everything in the folder is in. */
async function mark(q: Queryable, scopeId: string, folderId: string) {
  await q.query('UPDATE entry SET department_id = NULL, revision = revision + 1 WHERE scope_id = $1 AND id = $2', [scopeId, folderId])
  await q.query('UPDATE storage_scope SET policy_generation = policy_generation + 1 WHERE id = $1', [scopeId])
  await emit(q, scopeId, 'entry.updated', folderId)
}

async function save(q: Queryable, req: FastifyRequest, scopeId: string, folderId: string, members: z.infer<typeof Members>) {
  const actor = actorOf(req)
  const ids = members.map((m) => m.id.toLowerCase())
  if (new Set(ids).size !== ids.length) throw badRequest('duplicate_member', 'Name each person once.')
  const known = await q.query<{ id: string; role: Role }>(
    `SELECT principal_id AS id, role FROM scope_binding WHERE scope_id = $1 AND principal_id = ANY($2::uuid[]) AND status = 'active' FOR SHARE`,
    [scopeId, ids],
  )
  if (known.rows.length !== ids.length) throw badRequest('not_a_member', 'Someone you chose is no longer in this workspace.')
  if (known.rows.some((m) => m.role === 'owner')) throw badRequest('manager_role', 'Managers are in every department already.')
  const made = await q.query(
    'INSERT INTO department (scope_id, folder_id, created_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
    [scopeId, folderId, actor.principalId],
  )
  await q.query('DELETE FROM department_member WHERE scope_id = $1 AND folder_id = $2 AND principal_id <> ALL($3::uuid[])', [scopeId, folderId, ids])
  await q.query(
    `INSERT INTO department_member AS m (scope_id, folder_id, principal_id, role)
     SELECT $1, $2, x.id, x.role FROM unnest($3::uuid[], $4::text[]) AS x (id, role)
     ON CONFLICT (scope_id, folder_id, principal_id) DO UPDATE SET role = EXCLUDED.role`,
    [scopeId, folderId, ids, members.map((m) => m.access)],
  )
  await mark(q, scopeId, folderId)
  // Colleagues outside the department keep no way back in, also those taken out just now.
  await closeToOthers(q, scopeId, folderId)
  await noteActivity(q, scopeId, actor.principalId, made.rowCount ? 'department.created' : 'department.changed', folderId)
  await audit(q, req, scopeId, made.rowCount ? 'department.create' : 'department.change', folderId)
}

async function departments(q: Queryable, actor: Actor, scopeId: string, role: Role, only: string | null = null) {
  const r = await q.query<{ id: string; name: string; mine: Role | null; members: { id: string; name: string; access: string }[] }>(
    `SELECT e.id, e.display_name AS name, (SELECT m.role FROM department_member m WHERE m.scope_id = $1 AND m.folder_id = d.folder_id AND m.principal_id = $2) AS mine,
       coalesce((SELECT json_agg(json_build_object('id', m.principal_id, 'name', coalesce(nullif(p.display_name, ''), 'Someone'), 'access', m.role)
           ORDER BY lower(p.display_name), m.principal_id)
         FROM department_member m JOIN principal p ON p.id = m.principal_id WHERE m.scope_id = $1 AND m.folder_id = d.folder_id), '[]') AS members
     FROM department d JOIN entry e ON e.scope_id = d.scope_id AND e.id = d.folder_id AND e.state = 'active'
     WHERE d.scope_id = $1 AND ($3::uuid IS NULL OR d.folder_id = $3) ORDER BY e.normalized_name, e.id`,
    [scopeId, actor.principalId, only],
  )
  return r.rows
    .filter((d) => role === 'owner' || d.mine)
    .map((d) => ({ folderId: d.id, name: d.name, access: role === 'owner' ? role : d.mine!, members: d.members }))
}

async function audit(q: Queryable, req: FastifyRequest, scopeId: string, action: string, target: string) {
  await q.query(`INSERT INTO audit_event (scope_id, actor_id, action, target_id, decision, request_id) VALUES ($1, $2, $3, $4, 'allowed', $5)`, [
    scopeId,
    actorOf(req).principalId,
    action,
    target,
    req.id,
  ])
}
