import { category } from './model'
import { latest, type Item } from './types'

export const mediaKinds = ['All media', 'Images', 'Video', 'Audio']
export const mediaScopes = ['All usage', 'In apps', 'Published', 'No active uses', 'Starred']
export const mediaSorts = ['Newest', 'Oldest', 'Largest', 'Name']
export type MediaRow = {
  file: Item
  linked: boolean
  published: boolean
  shared: boolean
  keywords: string[]
}

// Search only items in the current workspace. The owner can inspect usage.
// Incoming files have no owner-side data in this catalogue.
export function mediaRows(
  rows: MediaRow[],
  query: string,
  kind: string,
  scope: string,
  sort: string,
) {
  const terms = query.trim().toLowerCase().split(/\s+/)
  return rows
    .filter(({ file, linked, published, shared, keywords }) => {
      const type = category(file)
      if (file.folder || file.from || file.trash || !mediaKinds.slice(1).includes(type))
        return false
      if (kind !== 'All media' && kind !== type) return false
      if (scope === 'In apps' && !linked) return false
      if (scope === 'Published' && !published) return false
      if (scope === 'No active uses' && (published || linked || shared)) return false
      if (scope === 'Starred' && !file.star) return false
      const text = [file.name, type, latest(file)?.mime, ...(file.tags || []), ...keywords]
        .join(' ')
        .toLowerCase()
      return terms.every((t) => text.includes(t))
    })
    .sort(({ file: a }, { file: b }) => {
      if (sort === 'Name') return a.name.localeCompare(b.name, undefined, { numeric: true })
      if (sort === 'Largest') return (latest(b)?.size || 0) - (latest(a)?.size || 0)
      return (sort === 'Oldest' ? 1 : -1) * (a.date - b.date)
    })
}

// Scale down by the longer edge. Never enlarge a small original.
export function fitImage(w: number, h: number, edge: number) {
  if (![w, h, edge].every((v) => Number.isSafeInteger(v) && v > 0))
    throw Error('Unsupported image dimensions.')
  const scale = Math.min(1, edge / Math.max(w, h))
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) }
}

// A delivery rehearsal never grants permission or changes a real publication.
export type Trial = 'Idle' | 'Processing' | 'Interrupted' | 'Ready' | 'Withdrawn'
export function advanceTrial(
  state: Trial,
  action: 'start' | 'interrupt' | 'complete' | 'withdraw',
): Trial {
  if (action === 'withdraw') return 'Withdrawn'
  if (action === 'start' && (state === 'Idle' || state === 'Interrupted')) return 'Processing'
  if (state === 'Processing' && action === 'complete') return 'Ready'
  if (state === 'Processing' && action === 'interrupt') return 'Interrupted'
  return state
}
