import { type Item, type Space, uid } from './types'

// Display names are pinned too. Renaming a private original never changes public copy.
export type Pin = { itemId: string; versionId: string; name: string }
export type Edition = { title: string; description: string; pins: Pin[] }
export type Collection = {
  id: string
  space: Space
  updatedAt: number
  draft?: Edition
  published?: Edition & { token: string; date: number }
  takenDown?: import('./api').Blocked
}

export function eligible(x: Item, space: Space) {
  return x.space === space && !x.folder && x.from === undefined && !x.trash && !!x.versions.length
}

export function pinnedItems(pins: Pin[], space: Space, items: Item[]): Item[] {
  const owned = new Map(items.filter((x) => eligible(x, space)).map((x) => [x.id, x]))
  const result: Item[] = []
  for (const pin of pins) {
    const file = owned.get(pin.itemId)
    const version = file?.versions.find((v) => v.id === pin.versionId)
    if (!file || !version) continue
    result.push({
      id: file.id,
      parent: null,
      name: pin.name,
      space,
      date: version.date,
      versions: [
        {
          id: version.id,
          mime: version.mime,
          src: version.src,
          date: version.date,
          size: version.size,
          by: 'Publisher',
        },
      ],
    })
  }
  return result
}

export function writeEdition(
  id: string,
  space: Space,
  entry: Edition,
  items: Item[],
  publish: boolean,
  prior?: Collection,
): Collection {
  if (prior && (prior.space !== space || prior.id !== id))
    throw Error('Reopen this collection in its original workspace.')
  const title = entry.title.trim(),
    description = entry.description.trim()
  if (!title || title.length > 80 || description.length > 420)
    throw Error('Enter a title of up to 80 characters and a description of up to 420.')
  const pins = entry.pins.map((p) => ({ itemId: p.itemId, versionId: p.versionId, name: p.name }))
  if (publish && !pins.length) throw Error('Choose at least one file to publish.')
  if (
    new Set(pins.map((x) => x.itemId)).size !== pins.length ||
    pinnedItems(pins, space, items).length !== pins.length
  )
    throw Error('Your selection has changed. Remove any unavailable files and try again.')
  const updatedAt = Date.now()
  const edition = { title, description, pins }
  return publish
    ? {
        id,
        space,
        updatedAt,
        published: { ...edition, token: prior?.published?.token || uid(), date: updatedAt },
      }
    : { id, space, updatedAt, draft: edition, published: prior?.published }
}

export function withdraw(c: Collection): Collection {
  const source = c.draft || c.published
  if (!source) throw Error('No saved collection.')
  const { title, description, pins } = source
  return { id: c.id, space: c.space, updatedAt: Date.now(), draft: { title, description, pins } }
}

// Revocations must be persisted *with* the file mutation. A restore cannot revive a pin.
export function reconcileCollections(
  collections: Collection[],
  items: Item[],
  withdrawIds: string[] = [],
): Collection[] {
  if (!collections.length) return collections
  const removed = new Set(withdrawIds)
  const current = new Map(items.map((x) => [x.id, x]))
  return collections.map((c) => {
    function keep(pin: Pin) {
      const x = current.get(pin.itemId)
      return (
        !!x &&
        eligible(x, c.space) &&
        !removed.has(x.id) &&
        x.versions.some((v) => v.id === pin.versionId)
      )
    }
    const draft = c.draft && { ...c.draft, pins: c.draft.pins.filter(keep) }
    const published = c.published && { ...c.published, pins: c.published.pins.filter(keep) }
    if (published && !published.pins.length) return withdraw({ ...c, draft, published })
    if (
      published?.pins.length === c.published?.pins.length &&
      draft?.pins.length === c.draft?.pins.length
    )
      return c
    return { ...c, draft, published, updatedAt: Date.now() }
  })
}

export function collectionUses(collections: Collection[], id: string) {
  return collections.flatMap((c) => {
    const p = c.published
    const pin = p?.pins.find((y) => y.itemId === id)
    return p && pin ? [{ id: c.id, title: p.title, token: p.token, versionId: pin.versionId }] : []
  })
}

export function galleryFor(collections: Collection[], items: Item[], token: string) {
  if (!token) return
  const c = collections.find((c) => c.published?.token === token)
  if (!c?.published) return
  const { title, description, pins } = c.published
  const files = pinnedItems(pins, c.space, items)
  if (files.length) return { title, description, files }
}
