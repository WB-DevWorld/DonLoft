import type { Actor } from './auth.ts'
import type { Queryable } from './db.ts'
import { endDeliveriesOf } from './delivery-ends.ts'
import { notFound } from './errors.ts'
import { emit, endHandoffs } from './events.ts'
import { rank, type Role } from './roles.ts'

/**
 * Department folders (docs/departments.md): a folder at the top of a team's workspace with its own
 * members. Inside it, their role there counts instead of their role in the workspace. Managers may do
 * everything in every department. For everybody else it does not exist.
 *
 * `entry.department_id` says which department an item is in; the database sets it (migration 0071).
 */

/** A member of the workspace, and what they need to be allowed to do with an item. */
export interface Member {
  actor: Actor
  need: Role
}
export const member = (actor: Actor, need: Role): Member => ({ actor, need })

/** SQL: whether this person is in the department, for `department` and `scope` as columns. */
export const inDepartment = (scope: string, department: string, person: string) =>
  `(${department} IS NULL OR EXISTS (SELECT 1 FROM scope_binding in_b LEFT JOIN department_member in_m
     ON in_m.scope_id = in_b.scope_id AND in_m.folder_id = ${department} AND in_m.principal_id = in_b.principal_id
     WHERE in_b.scope_id = ${scope} AND in_b.principal_id = ${person} AND in_b.status = 'active'
       AND (in_b.role = 'owner' OR in_m.principal_id IS NOT NULL)))`
/** SQL: the same for the item with this id, in a query that has no entry. True without an item. */
export const itemInDepartment = (scope: string, item: string, person: string) =>
  `(${item} IS NULL OR NOT EXISTS (SELECT 1 FROM entry in_e WHERE in_e.scope_id = ${scope} AND in_e.id = ${item}
     AND NOT ${inDepartment('in_e.scope_id', 'in_e.department_id', person)}))`

/** The delivery `d`: someone who is not in the department of one of its files does not see it. */
export const deliveryInDepartment = (person: string) =>
  `NOT EXISTS (SELECT 1 FROM delivery_item i WHERE i.scope_id = d.scope_id AND i.delivery_id = d.id
     AND NOT ${itemInDepartment('i.scope_id', 'i.file_id', person)})`

/** What a member may do with things in this department, or outside any. Throws "not found" when too little. */
export async function roleFor(q: Queryable, scopeId: string, departmentId: string | null, { actor, need }: Member): Promise<Role> {
  const r = await q.query<{ role: Role; here: Role | null }>(
    `SELECT b.role, m.role AS here FROM scope_binding b
     LEFT JOIN department_member m ON m.scope_id = b.scope_id AND m.principal_id = b.principal_id AND m.folder_id = $3
     WHERE b.scope_id = $1 AND b.principal_id = $2 AND b.status = 'active'`,
    [scopeId, actor.principalId, departmentId],
  )
  const b = r.rows[0]
  const role = !b ? null : b.role === 'owner' || !departmentId ? b.role : b.here
  if (!role || rank[role] < rank[need]) throw notFound()
  return role
}

/** The same for an item by its id, whatever state it is in. */
export async function roleForItem(q: Queryable, scopeId: string, itemId: string, who: Member): Promise<Role> {
  const e = await q.query<{ department_id: string | null }>('SELECT department_id FROM entry WHERE scope_id = $1 AND id::text = lower($2)', [scopeId, itemId])
  if (!e.rows[0]) throw notFound()
  return roleFor(q, scopeId, e.rows[0].department_id, who)
}

/** This person's role in each item of a list they may see. */
export async function rolesIn(q: Queryable, scopeId: string, actor: Actor, role: Role) {
  const r = await q.query<{ folder_id: string; role: Role }>('SELECT folder_id, role FROM department_member WHERE scope_id = $1 AND principal_id = $2', [
    scopeId,
    actor.principalId,
  ])
  const mine = new Map(r.rows.map((d) => [d.folder_id, d.role]))
  return (e: { department_id: string | null }): Role => (role === 'owner' || !e.department_id ? role : (mine.get(e.department_id) ?? 'viewer'))
}

/** SQL: whether an item is in the department $3 of the workspace $1. Always, when $3 is null. */
const here = (item: string) => `($3::uuid IS NULL OR ${item} IN (SELECT id FROM entry WHERE scope_id = $1 AND department_id = $3))`

/** Close the review links and deliveries these people made, in the workspace or only in one department. Answers how many. */
export async function endReviewLinks(q: Queryable, scopeId: string, people: string[], departmentId: string | null = null) {
  const links = await q.query<{ file_id: string }>(
    `UPDATE file_link SET revoked_at = now() WHERE scope_id = $1 AND created_by = ANY($2::uuid[]) AND kind = 'review' AND revoked_at IS NULL AND ${here('file_id')} RETURNING file_id`,
    [scopeId, people, departmentId],
  )
  for (const l of links.rows) await emit(q, scopeId, 'review.ended', l.file_id)
  await endDeliveriesOf(q, scopeId, people, departmentId)
  return links.rows.length
}

/**
 * End what could still let these people in after they lost their place: files shared with them,
 * invitations they made that nobody used, their review links and deliveries, files they handed to apps, and emails about
 * their file requests. Everywhere in the workspace, or only in one department.
 */
export async function endWaysIn(q: Queryable, scopeId: string, people: string[], departmentId: string | null = null) {
  if (!people.length) return
  const args = [scopeId, people, departmentId]
  const grants = await q.query<{ id: string; file_id: string; version_id: string | null }>(
    `UPDATE access_grant SET revoked_at = now() WHERE scope_id = $1 AND principal_id = ANY($2::uuid[]) AND revoked_at IS NULL AND ${here('file_id')} RETURNING id, file_id, version_id`,
    args,
  )
  for (const g of grants.rows) await emit(q, scopeId, 'grant.revoked', g.file_id, { accessId: g.id, ...(g.version_id ? { versionId: g.version_id } : {}) })
  await q.query(
    `UPDATE access_invite SET revoked_at = now() WHERE scope_id = $1 AND created_by = ANY($2::uuid[]) AND revoked_at IS NULL AND claimed_at IS NULL AND ${here('file_id')}`,
    args,
  )
  // Their file requests stay with the team, without telling them what arrives.
  await q.query(`UPDATE file_request SET notify_email = NULL WHERE scope_id = $1 AND created_by = ANY($2::uuid[]) AND ${here('folder_id')}`, args)
  await q.query(
    `UPDATE email_message m SET state = 'cancelled', data = '{}', finished_at = now() FROM file_request r
     WHERE m.scope_id = $1 AND m.kind = 'request_received' AND m.state = 'pending' AND r.scope_id = $1 AND r.id = m.ref_id
       AND r.created_by = ANY($2::uuid[]) AND ${here('r.folder_id')}`,
    args,
  )
  await endReviewLinks(q, scopeId, people, departmentId)
  await endHandoffs(q, `h.scope_id = $1 AND h.created_by = ANY($2::uuid[]) AND ${here('h.file_id')}`, args)
}

/** Something became part of a department: end what its other colleagues could still open it with. */
export async function closeToOthers(q: Queryable, scopeId: string, departmentId: string) {
  const r = await q.query<{ id: string }>(
    `SELECT b.principal_id AS id FROM scope_binding b WHERE b.scope_id = $1 AND b.status = 'active' AND b.role <> 'owner'
       AND NOT EXISTS (SELECT 1 FROM department_member m WHERE m.scope_id = $1 AND m.folder_id = $2 AND m.principal_id = b.principal_id)`,
    [scopeId, departmentId],
  )
  await endWaysIn(q, scopeId, r.rows.map((x) => x.id), departmentId)
}
