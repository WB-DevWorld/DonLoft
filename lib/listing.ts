// Which items a workspace page or a search shows, and in what order. Moved out of the main page (App.tsx)
// unchanged, so it can be tested on its own.
import { publication, sharedByMe } from './access'
import { collectionUses, type Collection } from './collections'
import { audienceMatch } from './journeys'
import { ancestry, category } from './model'
import { latest, type Item, type Page } from './types'
import { matchesExtra } from './views'

export type Listing = {
  /** The page shown when not searching. */
  page: Page
  searching: boolean
  /** Search settings: where to look, the words and the filters. */
  scope: string
  search: string
  filter: string
  time: string
  extra: string
  minSize: string
  /** The tab on the Shared page. */
  tab: string
  /** The open folder on the Private page (null = top level). */
  here: string | null
  sort: string
  asc: boolean
  collections: Collection[]
  now: number
}

/** Public pages and public searches show each item as its publication. */
export const isPublicView = (o: Pick<Listing, 'searching' | 'scope' | 'page'>) =>
  o.searching ? o.scope === 'Public' : o.page === 'Public'

export function shown(x: Item, publicView: boolean): Item {
  return publicView ? (publication(x) ?? { ...x, versions: [] }) : x
}

export function isVisible(x: Item, items: Item[], o: Listing) {
  const publicView = isPublicView(o)
  const display = (y: Item) => shown(y, publicView)
  const { collections, now } = o
  if (publicView && !publication(x)) return false
  if (o.searching) {
    if (
      x.trash ||
      !matchesExtra(display(x), o.extra, o.minSize, now, collectionUses(collections, x.id).length)
    )
      return false
    if (o.filter !== 'All types' && o.filter !== category(display(x))) return false
    if (o.time !== 'Any time' && now - display(x).date > parseInt(o.time) * 86400000) return false
    if (
      (o.scope === 'Starred' && !x.star) ||
      (o.scope === 'Offline' && !x.offline) ||
      (o.scope === 'Shared' && !audienceMatch(x, 'All', sharedByMe(x, now), now)) ||
      (o.scope === 'Public' && !x.publicId)
    )
      return false
    return o.search
      .toLowerCase()
      .trim()
      .split(/\s+/)
      .every((t) =>
        [
          x.name,
          x.note || '',
          latest(x)?.mime || '',
          latest(x)?.by || '',
          ...collectionUses(collections, x.id).map((c) => c.title),
          ...(x.tags || []),
          x.from || '',
          category(x),
          ...(x.apps || []),
          ...(x.grants || []).map((g) => g.email),
          ...ancestry(items, x.parent).map((y) => y.name),
        ]
          .join(' ')
          .toLowerCase()
          .includes(t),
      )
  }
  if (o.page === 'Trash') return x.trash && !items.some((y) => y.id === x.parent && y.trash)
  if (x.trash) return false
  switch (o.page) {
    case 'Private':
      return !x.from && x.parent === o.here
    case 'Recent':
      return !x.folder
    case 'Shared':
      return audienceMatch(x, o.tab, sharedByMe(x, now), now)
    case 'Public':
      return !!x.publicId
    case 'Starred':
      return !!x.star
    case 'Offline':
      return !!x.offline
    default:
      return false
  }
}

/** The visible items, sorted, with folders first in `ordered`. */
export function listItems(items: Item[], o: Listing) {
  const publicView = isPublicView(o)
  const display = (y: Item) => shown(y, publicView)
  const results = items
    .filter((x) => isVisible(x, items, o))
    .sort(
      (a, b) =>
        (o.asc ? 1 : -1) *
        (o.sort === 'Name'
          ? a.name.localeCompare(b.name, undefined, { numeric: true })
          : o.sort === 'Size'
            ? (latest(display(a))?.size || 0) - (latest(display(b))?.size || 0)
            : o.sort === 'Type'
              ? category(a).localeCompare(category(b))
              : (a.trash || display(a).date) - (b.trash || display(b).date)),
    )
  const folders = results.filter((x) => x.folder),
    files = results.filter((x) => !x.folder)
  return { results, folders, files, ordered: [...folders, ...files] }
}
