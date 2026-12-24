// Server commands named by the action the person took, instead of guessed afterwards by comparing
// the item list before and after (plan() in lib/remote.ts, kept for actions not converted yet).
// Each function takes the list before the action and the list the model produced after it, and
// returns exactly the commands that action means. Trash, restore and delete act on the top items
// of a selection only: the server carries their contents along.
import type { Item, Version } from './types'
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

/** Create a new, empty folder. */
export const newFolderIntent = (x: Item): Op[] => [
  { kind: 'folder', id: x.id, name: x.name, parent: x.parent, color: x.color },
]

/** Replace one item's tags. */
export const tagsIntent = (before: Item, tags: string[]): Op[] => [marks({ ...before, tags })]

/**
 * Copy a selection: every item the copy created, parents first. Copied folders are created empty;
 * copied files carry the original's stored contents. Returns a reason when a file is not stored on
 * the server.
 */
export function copyIntent(prev: Item[], next: Item[]): Op[] | string {
  const before = new Set(prev.map((x) => x.id))
  const ops: Op[] = []
  for (const x of next) {
    if (before.has(x.id)) continue
    if (x.folder) {
      ops.push(...newFolderIntent(x))
      continue
    }
    const src = x.versions.at(-1)?.src ?? ''
    if (!src.startsWith('api:')) return 'This change is not available on the server yet.'
    ops.push({
      kind: 'copy',
      id: x.id,
      source: src.slice(4).split('/')[0]!,
      name: x.name,
      parent: x.parent,
    })
  }
  return ops
}

/** Make an earlier version the newest again. The server copies the first version with its bytes. */
export function restoreVersionIntent(before: Item, v: Version): Op[] {
  const source = before.versions.find((y) => y.src === v.src) ?? v
  return [{ kind: 'version', id: before.id, versionId: source.id }]
}

/** Create the review link that createReview() made for this file, replacing any earlier one. */
export function reviewIntent(before: Item, made: Partial<Item>, days: number): Op[] {
  const mode = made.reviewMode ?? 'pinned'
  return [
    {
      kind: 'review',
      id: before.id,
      mode,
      days: days as 1 | 7 | 30,
      versionId: mode === 'pinned' ? made.reviewVersion : undefined,
      comments: !!made.reviewRoom,
    },
  ]
}

/** End a file's review link. */
export const endReviewIntent = (before: Item): Op[] => [{ kind: 'endReview', id: before.id }]

/** Show one version on the file's public page, under the file's name now. */
export const publishIntent = (before: Item, versionId: string): Op[] => [
  { kind: 'publish', id: before.id, versionId, name: before.name },
]

/** Take the public page down. A review link that follows it ends first, so it never outlives it. */
export const unpublishIntent = (before: Item): Op[] => [
  ...(before.link && before.reviewMode === 'approved' ? endReviewIntent(before) : []),
  { kind: 'unpublish', id: before.id },
]

/** Stop one app from downloading a file it was given. */
export const endHandoffIntent = (before: Item, handoff: string): Op[] => [
  { kind: 'endHandoff', id: before.id, handoff },
]

/**
 * Make a file private: links first, then the public page, then people and apps (revokeAll). Those
 * are always asked for: an invitation nobody has accepted yet is not in the file list, but it must
 * end as well.
 */
export const clearAccessIntent = (before: Item): Op[] => [
  ...(before.link ? endReviewIntent(before) : []),
  ...(before.publicId ? [{ kind: 'unpublish', id: before.id } as const] : []),
  { kind: 'revokeAll', id: before.id },
]
