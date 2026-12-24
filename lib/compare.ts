import { createReview } from './access'
import { publishIntent, restoreVersionIntent, reviewIntent } from './intents'
import { latest, uid, versionNumber, type Item, type Version } from './types'

export type Pair = [string, string]
export type CompareAction = 'restore' | 'share' | 'publish'

export function canCompare(item: Item, readOnly = false) {
  return !readOnly && !item.from && !item.folder && !item.trash && item.versions.length >= 2
}
export function initialPair(item: Item, selected?: string): Pair | undefined {
  if (!canCompare(item)) return
  const current = latest(item)!
  const left = selected && selected !== current.id ? selected : item.versions.at(-2)!.id
  return resolvePair(item, [left, current.id]) ? [left, current.id] : undefined
}
export function resolvePair(item: Item, ids: Pair): [Version, Version] | undefined {
  if (!canCompare(item) || !ids[0] || !ids[1] || ids[0] === ids[1]) return
  const [a, b] = ids.map((id) => item.versions.filter((x) => x.id === id))
  if (a.length === 1 && b.length === 1) return [a[0], b[0]]
}
export function switchSide(pair: Pair, side: 0 | 1, id: string): Pair {
  if (pair[1 - side] === id) return [pair[1], pair[0]]
  return side === 0 ? [id, pair[1]] : [pair[0], id]
}
export function comparisonChange(
  item: Item,
  expected: Item,
  pair: Pair,
  target: string,
  kind: CompareAction,
  days = 7,
  now = Date.now(),
  comments = false,
) {
  if (
    item.id !== expected.id ||
    item.space !== expected.space ||
    JSON.stringify(item) !== JSON.stringify(expected)
  )
    throw Error('This file changed. Review the latest versions before trying again.')
  const v = resolvePair(item, pair)?.find((x) => x.id === target)
  if (!v) throw Error('The selected version is unavailable.')
  const number = versionNumber(item, v.id)
  const label = 'v' + number + ' of ' + item.name
  switch (kind) {
    case 'restore': {
      if (v.id === latest(item)?.id) throw Error('This version is already current.')
      const copy = { ...v, id: uid(), n: undefined, date: now, by: 'You' }
      return {
        patch: { date: now, versions: [...item.versions, copy] } as Partial<Item>,
        message: 'Restored ' + label + ' as v' + (versionNumber(item) + 1),
        intents: restoreVersionIntent(item, v),
      }
    }
    case 'share': {
      // Only a fixed, one-revision review can be created here. Grants to people remain file-wide.
      const patch = createReview({ ...item, versions: [v] }, days, 'pinned', now, comments)
      return {
        patch,
        message: 'Created a fixed review link for ' + label,
        intents: reviewIntent(item, patch, days),
      }
    }
    case 'publish':
      return {
        patch: {
          publicId: item.publicId || uid(),
          publishedVersion: v.id,
          publishedName: item.name,
        } as Partial<Item>,
        message: 'Published ' + label,
        intents: publishIntent(item, v.id),
      }
    default:
      throw Error('Choose a version action.')
  }
}
export type CommitComparison = (
  snapshot: Item,
  pair: Pair,
  target: string,
  kind: CompareAction,
  days: number,
  comments?: boolean,
) => Item | Promise<Item>

// Compare bytes in bounded chunks. Selected revisions can share a blob after restore.
export async function sameBytes(a: Blob, b: Blob, signal?: AbortSignal) {
  if (a.size !== b.size) return false
  if (a === b) return true
  const step = 256 * 1024
  for (let offset = 0; offset < a.size; offset += step) {
    signal?.throwIfAborted()
    const [left, right] = await Promise.all(
      [a, b].map(
        async (blob) => new Uint8Array(await blob.slice(offset, offset + step).arrayBuffer()),
      ),
    )
    if (left.length !== right.length) return false
    for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return false
  }
  return true
}
export function revisionName(name: string, n: number) {
  const split = name.lastIndexOf('.')
  return split > 0 ? name.slice(0, split) + '-v' + n + name.slice(split) : name + '-v' + n
}
