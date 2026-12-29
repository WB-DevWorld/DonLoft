import { Item, latest, uid, type ReviewMode } from './types'

// A withdrawn publication never automatically reactivates a review on a later publication.
export function reviewedVersion(x: Item) {
  switch (x.reviewMode) {
    case 'approved':
      return x.reviewPublication && x.publicId === x.reviewPublication
        ? publication(x)?.versions[0]
        : undefined
    case 'pinned':
      return x.versions.find((v) => v.id === x.reviewVersion)
    case 'latest':
    case undefined: // Existing 0.2 links explicitly followed edits.
      return latest(x)
    default:
      return undefined
  }
}

export function liveReview(x: Item, now = Date.now()): boolean {
  return (
    !!x.link && !x.trash && !x.folder && !x.from && Number(x.expires) > now && !!reviewedVersion(x)
  )
}

export function reviewLabel(x: Item) {
  if (x.reviewMode === 'latest' || x.reviewMode === undefined) return 'Latest version'
  return x.reviewMode === 'approved' ? 'Latest published version' : 'Fixed version'
}

export function createReview(
  x: Item,
  days: number,
  mode: ReviewMode = 'pinned',
  now = Date.now(),
  comments = false,
): Partial<Item> {
  if (
    x.trash ||
    x.folder ||
    x.from ||
    !latest(x) ||
    ![1, 7, 30].includes(days) ||
    !['latest', 'approved', 'pinned'].includes(mode)
  )
    throw Error('Choose a file you own and a valid review period.')
  if (mode === 'approved' && !publication(x))
    throw Error('Publish a version before creating this link.')
  return {
    link: uid(),
    expires: now + days * 86400000,
    reviewMode: mode,
    reviewRoom: mode === 'pinned' && comments ? uid() : undefined,
    reviewName: x.name,
    reviewVersion: mode === 'pinned' ? latest(x)!.id : undefined,
    reviewPublication: mode === 'approved' ? x.publicId : undefined,
  }
}

export function endReview(): Partial<Item> {
  return {
    link: undefined,
    expires: undefined,
    reviewMode: undefined,
    reviewRoom: undefined,
    reviewName: undefined,
    reviewVersion: undefined,
    reviewPublication: undefined,
  }
}

export function sharedByMe(x: Item, now = Date.now()) {
  return !x.trash && (!!x.grants?.length || !!x.sent || liveReview(x, now))
}

// Keep thumbnail, sort fields, inline preview and downloads on the exact same revision.
// If a publication is withdrawn or its revision is unavailable, never fall back to a draft.
export function publication(x: Item) {
  if (x.trash || x.folder || x.from || !x.publicId || !x.publishedVersion) return
  const v = x.versions.find((v) => v.id === x.publishedVersion)
  if (v) return { ...x, name: x.publishedName || x.name, date: v.date, versions: [v] }
}

export function linkItem(items: Item[], token: string, review: boolean, now = Date.now()) {
  if (!token) return
  const match = items.find(
    (x) => !x.trash && (review ? x.link === token && liveReview(x, now) : x.publicId === token),
  )
  if (!match) return
  const v = review ? reviewedVersion(match) : publication(match)?.versions[0]
  if (!v) return
  // Recipient routes do not need owner tags, notes, grants or other link tokens.
  const { id, space } = match
  const name =
    (!review || match.reviewMode === 'approved' ? match.publishedName : match.reviewName) ||
    match.name
  return {
    id,
    name,
    space,
    parent: null,
    date: v.date,
    versions: [v],
    ...(review ? { reviewLabel: reviewLabel(match) } : {}),
  } satisfies Item
}
