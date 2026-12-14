import { Item, latest } from './types'

export function liveReview(x: Item, now = Date.now()): boolean {
  return !!x.link && !x.trash && Number(x.expires) > now
}

export function sharedByMe(x: Item, now = Date.now()) {
  return !x.trash && (!!x.grants?.length || liveReview(x, now))
}

// Keep thumbnail, sort fields, inline preview and downloads on the exact same revision.
// If a publication is withdrawn or its revision is unavailable, never fall back to a draft.
export function publication(x: Item) {
  if (x.trash || !x.publicId || !x.publishedVersion) return
  const v = x.versions.find((v) => v.id === x.publishedVersion)
  if (v) return { ...x, date: v.date, versions: [v] }
}

export function linkItem(items: Item[], token: string, review: boolean, now = Date.now()) {
  if (!token) return
  const match = items.find(
    (x) => !x.trash && (review ? x.link === token && liveReview(x, now) : x.publicId === token),
  )
  if (!match) return
  const v = review ? latest(match) : publication(match)?.versions[0]
  if (!v) return
  // Recipient routes do not need owner tags, notes, grants or other link tokens.
  const { id, name, space } = match
  return { id, name, space, parent: null, date: v.date, versions: [v] } satisfies Item
}
