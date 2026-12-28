import { hasActiveUse } from './usage'
import { Item, Space } from './types'
import { capacity, occupied, unique } from './model'
import sizes from './sizes.json'

export const sessionKey = 'donloft.v033.preview'
export { WORKSPACE_KEY as workspaceKey } from './opening'
export const publicPages = [
  'welcome',
  'signin',
  'start',
  'plans',
  'help-center',
  'tour',
  'collection',
  'privacy',
  'product',
  'solutions',
  'integrations',
]
export function isRecipient(route: string) {
  const [kind, token] = route.split('/')
  return (
    ((kind === 'gallery' || kind === 'drop') && Boolean(token)) ||
    ((kind === 'delivery' || kind === 'client') && Boolean(token)) ||
    kind === 'review' ||
    (kind === 'public' && Boolean(token))
  )
}
export function destination(route: string, signed: boolean) {
  if (!route) return signed ? 'home' : 'welcome'
  if (isRecipient(route) || publicPages.includes(route.split('/')[0]) || signed) return route
  return 'signin'
}

const examples = [
  ['coast.jpg', 'Coastline.jpg', 'image/jpeg'],
  ['journey.mp4', 'Highlands.mp4', 'video/mp4'],
  ['brief.pdf', 'Creative brief.pdf', 'application/pdf'],
  ['studio.jpg', 'Studio Arch.jpg', 'image/jpeg'],
  ['drift.mp3', 'Drift.mp3', 'audio/mpeg'],
  ['hills.jpg', 'Morning light.jpg', 'image/jpeg'],
] as const
export const sampleFiles: Item[] = examples.map(([asset, name, mime], i) => ({
  name,
  id: 'example-' + i,
  space: 'personal',
  parent: null,
  date: 1796601600000,
  versions: [
    {
      src: '/media/' + asset,
      id: 'sample-v1-' + i,
      date: 1796601600000,
      by: 'Coast Studio',
      size: sizes[asset],
      mime,
    },
  ],
}))
export function saveSample(all: Item[], sampleId: string, space: Space, now = Date.now()) {
  const sample = sampleFiles.find((x) => x.id === sampleId)
  if (!sample) throw Error('This example is no longer available.')
  const v = sample.versions[0]
  const items = all.filter((x) => x.space === space)
  if (occupied(items) + v.size > capacity) throw Error('Free some space before saving a copy.')
  const name = unique(all, space, null, sample.name)
  const added: Item = {
    id: crypto.randomUUID(),
    name,
    space,
    parent: null,
    date: now,
    versions: [{ ...v, id: crypto.randomUUID(), date: now, by: 'You' }],
  }
  return [...all, added]
}

export function audienceMatch(x: Item, tab: string, sharedByOwner: boolean, now = Date.now()) {
  if (x.trash) return false
  if (tab === 'With apps') return hasActiveUse(x, now)
  if (tab === 'With me') return !!x.from
  if (tab === 'By me') return sharedByOwner
  return !!x.from || sharedByOwner || hasActiveUse(x, now)
}
