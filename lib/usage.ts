import { Item, latest, uid, versionNumber, type AppUse } from './types'
import { endReview, liveReview } from './access'

// In the browser-only preview, app use records model explicit consent and nothing leaves this browser.
// On a real server they are the handoffs it lists (lib/remote.ts).
export const purposes = {
  MindMesh: 'Draft a file summary',
  ResearchFlow: 'Add a source to a study',
  POII: 'Reference evidence for a decision',
  'AIM PIM': 'Attach an asset to a product',
  Records: 'Attach evidence to a record',
  Matlao: 'Add media to a draft post',
}
export const targets = {
  MindMesh: 'New conversation',
  ResearchFlow: 'New study',
  POII: 'New decision',
  'AIM PIM': 'Product draft',
  Records: 'New record',
  Matlao: 'Post draft',
}
export type Peer = keyof typeof purposes
export function isPeer(name?: string): name is Peer {
  return !!name && Object.hasOwn(purposes, name)
}

export function appUses(
  x: Item,
  now = Date.now(),
): (AppUse & { status: 'Expired' | 'Unavailable' | 'Active' })[] {
  if (x.trash || x.folder || x.from) return []
  return (x.apps || []).map((entry) => {
    const data = x.appUses?.find((use) => use.entry === entry)
    if (data) {
      const available = data.live || x.versions.some((v) => v.id === data.versionId)
      return {
        ...data,
        status: !available ? 'Unavailable' : data.expires > now ? 'Active' : 'Expired',
      }
    }
    // Initial previews stored display names only. Never infer a new right from missing metadata.
    const match = entry.match(/^(.+) v(\d+)(?: · (.*))?$/)
    const revision = Number(match?.[2]) || 0
    return {
      entry,
      id: entry,
      app: match?.[1] || entry,
      revision,
      versionId: x.versions[revision - 1]?.id || '',
      purpose: match?.[3] || 'Earlier preview',
      target: 'Unspecified',
      expires: 0,
      status: 'Unavailable',
    }
  })
}
export function hasActiveUse(x: Item, now = Date.now()) {
  return appUses(x, now).some((a) => a.status === 'Active')
}
const norm = (s: string) => s.trim().replace(/\s+/g, ' ').normalize('NFC')
function sameTarget(a: string, b: string) {
  return norm(a).toLowerCase() === norm(b).toLowerCase()
}

export function hasHandoff(x: Item, app: string, target?: string, now = Date.now()) {
  return appUses(x, now).some(
    (use) =>
      use.app === app &&
      use.versionId === latest(x)?.id &&
      (!use.expires || (use.status === 'Active' && (!target || sameTarget(use.target, target)))),
  )
}

export function handoffPatch(
  x: Item,
  app: string,
  target?: string,
  days = 7,
  now = Date.now(),
): Partial<Item> {
  const v = latest(x)
  if (!isPeer(app) || x.folder || x.from || x.trash || !v)
    throw Error('Choose an available file you own and a destination app.')
  const label = norm(target ?? targets[app])
  if (!label || label.length > 80 || ![1, 7, 30, 90].includes(days))
    throw Error('Choose a destination and an expiry.')
  if (hasHandoff(x, app, label, now))
    throw Error('This destination already has access to this version.')
  const revision = versionNumber(x)
  const entry = app + ' v' + revision + ' · ' + purposes[app] + ' · ' + label
  const record: AppUse = {
    id: uid(),
    entry,
    app,
    target: label,
    purpose: purposes[app],
    revision,
    versionId: v.id,
    expires: now + days * 86400000,
  }
  return {
    apps: [...(x.apps || []).filter((a) => a !== entry), entry],
    appUses: [...(x.appUses || []).filter((a) => a.entry !== entry), record],
  }
}

export function revokeHandoff(x: Item, idOrEntry: string): Partial<Item> {
  // Use immutable IDs for current grants. Historical versions used display strings.
  const entry = x.appUses?.find((a) => a.id === idOrEntry)?.entry ?? idOrEntry
  return {
    apps: (x.apps || []).filter((grant) => grant !== entry),
    appUses: (x.appUses || []).filter((a) => a.entry !== entry),
  }
}

export function pinnedNumber(x: Item) {
  if (!x.publicId || !x.publishedVersion || x.trash) return 0
  return versionNumber(x, x.publishedVersion)
}

export function clearAccess(): Partial<Item> {
  return {
    grants: [],
    ...endReview(),
    publicId: undefined,
    publishedVersion: undefined,
    publishedName: undefined,
    apps: [],
    appUses: [],
    sent: undefined,
  }
}

export function audience(x: Item, now = Date.now()) {
  if (x.trash) return []
  const people = x.grants?.length || 0
  const apps = appUses(x, now).filter((a) => a.status === 'Active').length
  return [
    people ? people + (people === 1 ? ' person' : ' people') : '',
    x.sent ? (x.sent === 1 ? 'Link' : x.sent + ' links') : '',
    liveReview(x, now) ? 'Review link' : '',
    x.publicId ? (pinnedNumber(x) ? 'Public v' + pinnedNumber(x) : 'Publication unavailable') : '',
    apps ? apps + (apps === 1 ? ' app use' : ' app uses') : '',
  ].filter(Boolean)
}
