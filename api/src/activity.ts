import type { Queryable } from './db.ts'

/** Kinds of change the history page shows. The web app turns each into a sentence. */
export type ActivityAction =
  | 'folder.created'
  | 'file.uploaded'
  | 'file.updated'
  | 'file.copied'
  | 'item.renamed'
  | 'item.moved'
  | 'item.labelled'
  | 'item.unlabelled'
  | 'item.trashed'
  | 'item.restored'
  | 'item.purged'
  | 'version.restored'
  | 'version.described'
  | 'versions.removed'
  | 'cleanup.rule'
  | 'access.granted'
  | 'access.removed'
  | 'access.left'
  | 'invite.created'
  | 'invite.claimed'
  | 'review.created'
  | 'review.ended'
  | 'review.approved'
  | 'review.changes'
  | 'page.published'
  | 'page.withdrawn'
  | 'collection.published'
  | 'collection.withdrawn'
  | 'request.created'
  | 'request.closed'
  | 'request.received'
  | 'delivery.sent'
  | 'delivery.ended'
  | 'delivery.approved'
  | 'delivery.changes'
  | 'client.opened'
  | 'client.ended'
  | 'comment.added'
  | 'team.created'
  | 'team.settings'
  | 'member.joined'
  | 'member.left'
  | 'member.changed'
  | 'member.handover'
  | 'department.created'
  | 'department.changed'
  | 'department.opened'
  | 'handoff.created'
  | 'handoff.ended'
  | 'export.started'
  | 'export.finished'
  | 'staff.blocked'
  | 'staff.unblocked'

/** Record one change, inside the caller's transaction. The item's current name is kept with it. */
export async function noteActivity(
  q: Queryable,
  scopeId: string,
  actorId: string | null,
  action: ActivityAction,
  itemId: string | null,
  detail: Record<string, unknown> = {},
  name?: string,
) {
  await q.query(
    `INSERT INTO activity (scope_id, actor_id, action, item_id, item_name, detail)
     VALUES ($1, $2, $3, $4::uuid, COALESCE($5, (SELECT display_name FROM entry WHERE scope_id = $1 AND id = $4::uuid)), $6)`,
    [scopeId, actorId, action, itemId, name ?? null, JSON.stringify(detail)],
  )
}
