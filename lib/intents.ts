// Server commands named by the action the person took, instead of guessed afterwards by comparing
// the item list before and after (plan() in lib/remote.ts, kept for actions not converted yet).
// Each function takes the list before the action and the list the model produced after it, and
// returns exactly the commands that action means. Trash, restore and delete act on the top items
// of a selection only: the server carries their contents along.
import type { Item } from './types'
import type { Op } from './remote'

/** The chosen items that are not inside another chosen item. */
function tops(items: Item[], ids: string[]) {
  const chosen = new Set(ids)
  const byId = new Map(items.map((x) => [x.id, x]))
  return ids.filter((id) => {
    for (let p = byId.get(id)?.parent, seen = 0; p && seen < 10000; seen++) {
      if (chosen.has(p)) return false
      p = byId.get(p)?.parent
    }
    return byId.has(id)
  })
}

const marks = (x: Item, color = x.color): Op => ({
  kind: 'marks',
  id: x.id,
  starred: !!x.star,
  color: color ?? null,
  tags: x.tags ?? [],
})

/** Rename one item; a folder's colour can change in the same dialog. */
export function renameIntent(before: Item, name: string, color?: string): Op[] {
  const ops: Op[] = []
  if (name !== before.name) ops.push({ kind: 'rename', id: before.id, name })
  if (before.folder && (color ?? null) !== (before.color ?? null)) ops.push(marks(before, color))
  return ops
}

/** Star or unstar one item. */
export const starIntent = (before: Item): Op[] => [marks({ ...before, star: !before.star })]

/** Move a selection into a folder (null = top level). A clash gives the moved item a free name. */
export function moveIntent(prev: Item[], next: Item[], ids: string[], dest: string | null): Op[] {
  const after = new Map(next.map((x) => [x.id, x]))
  const before = new Map(prev.map((x) => [x.id, x]))
  const ops: Op[] = []
  for (const id of tops(prev, ids)) {
    const was = before.get(id)!,
      now = after.get(id)
    if (!now) continue
    if (now.name !== was.name) ops.push({ kind: 'rename', id, name: now.name })
    if (was.parent !== dest) ops.push({ kind: 'move', id, parent: dest })
  }
  return ops
}

/** Move a selection to the trash, bring it back, or delete it for good. */
export function lifecycleIntent(
  prev: Item[],
  ids: string[],
  action: 'trash' | 'restore' | 'purge',
): Op[] {
  return tops(prev, ids).map((id) => ({ kind: action, id }))
}
