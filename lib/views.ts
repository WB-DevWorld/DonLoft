import { Item, Space, latest, versionNumber } from './types'
import { liveReview, reviewedVersion } from './access'
import { appUses } from './usage'
export type SavedView = {
  id: string
  name: string
  space: Space
  search: string
  filter: string
  scope: string
  time: string
  sort: string
  asc: boolean
  list: boolean
  compact: boolean
  extra: string
  minSize: string
}
export const starts = [
  'Home',
  'Private',
  'Recent',
  'Media',
  'Collections',
  'Shared',
  'Starred',
  'Offline',
]
export function startPage(s: string) {
  return starts.includes(s) ? s.toLowerCase() : 'home'
}
export function matchesExtra(
  x: Item,
  mode: string,
  size: string,
  now: number,
  collections: number,
) {
  const amount = latest(x)?.size
  if (
    size !== 'Any size' &&
    (amount === undefined ||
      (size === 'Under 1 MB' ? amount >= 1048576 : amount < parseInt(size) * 1048576))
  )
    return false
  if (mode === 'Any access') return true
  if (x.folder) return false
  if (mode === 'Multiple versions') return x.versions.length > 1
  const active = appUses(x, now).filter((a) => a.status === 'Active')
  const review = liveReview(x, now)
  const used = !!(collections || x.publicId || active.length || x.grants?.length || review)
  switch (mode) {
    case 'Only me':
      return !used && !x.from
    case 'Active link':
      return review || !!x.publicId
    case 'Expiring soon':
      return (
        (review && x.expires! <= now + 604800000) ||
        active.some((a) => a.expires <= now + 604800000)
      )
    case 'In collection':
      return !!collections
    case 'In apps':
      return !!active.length
    case 'No app access':
      return !x.from && !active.length
    default:
      return active.some((a) => a.app === mode)
  }
}
export function attention(items: Item[], now = Date.now()) {
  return items.flatMap((x) => {
    if (x.trash || x.from || x.folder) return []
    const n = versionNumber(x)
    const pending: string[] = []
    if (matchesExtra(x, 'Expiring soon', 'Any size', now, 0))
      pending.push('Access expires within 7 days')
    if (x.publicId && latest(x)?.id !== x.publishedVersion)
      pending.push('A newer version is private')
    if (liveReview(x, now) && reviewedVersion(x)?.id !== latest(x)?.id)
      pending.push('Reviewer sees an earlier version')
    if (appUses(x, now).some((a) => a.status === 'Active' && a.revision < n))
      pending.push('App uses an earlier version')
    return pending.length ? [{ file: x, note: pending.join(' · ') }] : []
  })
}
