import { Item, latest } from './types'
import { liveReview } from './access'

// A handoff is a local record, never a credential. Each app has a single purpose in this preview.
export const purposes = {
  MindMesh: 'Draft a file summary',
  ResearchFlow: 'Add a source to a study',
  POII: 'Reference evidence for a decision',
  'AIM PIM': 'Attach an asset to a product',
  Records: 'Attach evidence to a record',
  Matlao: 'Add media to a draft post',
}

export type Peer = keyof typeof purposes
export function isPeer(name?: string): name is Peer {
  return !!name && Object.hasOwn(purposes, name)
}

// Version history is append-only. Even a restore appends a new, distinct numbered revision.
// Support the original review's shorter entries, which predate the recorded purpose.
export function hasHandoff(x: Item, app: string) {
  const version = app + ' v' + x.versions.length
  return !!x.apps?.some((entry) => entry === version || entry.startsWith(version + ' · '))
}
export function handoffPatch(x: Item, app: string): Partial<Item> {
  if (!isPeer(app) || x.folder || x.from || x.trash || !latest(x))
    throw Error('Choose an available file you own and a destination app.')
  if (hasHandoff(x, app)) throw Error('This app already has a preview for this version.')
  const entry = app + ' v' + x.versions.length + ' · ' + purposes[app]
  return { apps: [...(x.apps || []), entry] }
}

export function revokeHandoff(x: Item, entry: string): Partial<Item> {
  return { apps: (x.apps || []).filter((grant) => grant !== entry) }
}

export function pinnedNumber(x: Item) {
  if (!x.publicId || !x.publishedVersion || x.trash) return 0
  return x.versions.findIndex((y) => y.id === x.publishedVersion) + 1
}

export function clearAccess(): Partial<Item> {
  return {
    grants: [],
    link: undefined,
    expires: undefined,
    publicId: undefined,
    publishedVersion: undefined,
    apps: [],
  }
}

export function audience(x: Item, now = Date.now()) {
  if (x.trash) return []
  const people = x.grants?.length || 0
  const apps = x.apps?.length || 0
  return [
    people ? people + (people === 1 ? ' person' : ' people') : '',
    liveReview(x, now) ? 'Review link' : '',
    x.publicId ? (pinnedNumber(x) ? 'Public v' + pinnedNumber(x) : 'Publication unavailable') : '',
    apps ? apps + (apps === 1 ? ' app use' : ' app uses') : '',
  ].filter(Boolean)
}
