import type { Item, Space } from './types'

// All examples below use synthetic references. No authorization is issued.
export const samples = {
  Matlao: {
    target: 'post-014',
    appId: '48c10e0e-e1a6-4d18-826b-000000000001',
    purpose: 'Display an approved feed image',
    action: 'preview',
    resource: '720 px image',
  },
  'AIM PIM': {
    target: 'product-022',
    appId: '48c10e0e-e1a6-4d18-826b-000000000002',
    purpose: 'Review a product photograph',
    action: 'preview',
    resource: 'Catalogue thumbnail',
  },
  Records: {
    target: 'record-039',
    appId: '48c10e0e-e1a6-4d18-826b-000000000003',
    purpose: 'Attach a document as evidence',
    action: 'download',
    resource: 'Restricted attachment',
  },
} as const
export type Client = keyof typeof samples
// Matches the NewHandoff body without revealing a local filename or workspace identifiers.
export function exampleBody(client: Client, now = Date.now()) {
  const sample = samples[client]
  return {
    applicationId: sample.appId,
    externalRef: sample.target,
    purpose: sample.purpose,
    versionId: crypto.randomUUID(),
    action: sample.action,
    expiresAt: new Date(now + 7 * 86400000).toISOString(),
  }
}
export function fixtures(items: Item[], space: Space, client: Client) {
  return items.filter(
    (x) =>
      x.space === space &&
      !x.folder &&
      !x.trash &&
      !x.from &&
      x.versions.length > 0 &&
      (client === 'Records'
        ? /^(text\/|application\/pdf)/.test(x.versions.at(-1)!.mime)
        : x.versions.at(-1)!.mime.startsWith('image/')),
  )
}
export type DeliveryStatus = 'Pending' | 'Ready' | 'Withdrawn'
export type Signal = { revision: number; type: 'ready' | 'withdraw' }
export type RecordState = { revision: number; status: DeliveryStatus }
export function acceptSignal(state: RecordState, signal: Signal) {
  if (signal.revision < state.revision) return { state, result: 'Stale' as const }
  const status = signal.type === 'withdraw' ? 'Withdrawn' : 'Ready'
  if (signal.revision === state.revision)
    return {
      state,
      result: state.status === status ? ('Duplicate' as const) : ('Conflict' as const),
    }
  if (state.status === 'Withdrawn') return { state, result: 'Blocked' as const }
  const next: RecordState = { revision: signal.revision, status }
  return { state: next, result: 'Applied' as const }
}
export const roles = ['Owner', 'Manager', 'Contributor', 'Viewer', 'Suspended'] as const
export type Role = (typeof roles)[number]
export type Policy = { guests: boolean; publish: boolean; apps: boolean }
export const initialPolicy: Policy = { guests: false, publish: true, apps: false }
export function entitlements(role: Role, policy: Policy) {
  const owner = role === 'Owner'
  const manage = owner || role === 'Manager'
  return {
    'Read assigned files': role !== 'Suspended',
    'Add a revision': manage || role === 'Contributor',
    'Create a guest link': manage && policy.guests,
    'Publish a revision': manage && policy.publish,
    'Approve app access': manage && policy.apps,
    'Manage team policy': owner,
  }
}

export const origins = ['Private store', 'Delivery A', 'Delivery B'] as const
export type Origin = (typeof origins)[number]
export type Scenario = {
  route: 'Delivery A' | 'Delivery B'
  down: Origin[]
  replica: boolean
  withdrawn: boolean
}
export const initialRoute: Scenario = {
  route: 'Delivery A',
  down: [],
  replica: false,
  withdrawn: false,
}
export function simulateRoute(s: Scenario, kind: 'private' | 'public' | 'restricted') {
  if (kind !== 'public') {
    if (kind === 'restricted')
      return {
        served: false,
        source: 'Access denied',
        description: 'No grant for this visitor. No provider contacted.',
      }
    return s.down.includes('Private store')
      ? {
          served: false,
          source: 'Retry later',
          description: 'The private store is offline. Public copies cannot replace originals.',
        }
      : {
          served: true,
          source: 'Private store',
          description: 'The owner can retrieve the original through a scoped request.',
        }
  }
  if (s.withdrawn)
    return {
      served: false,
      source: 'Withdrawn',
      description: 'The publication has been withdrawn. Both routes deny new requests.',
    }
  const ready = (o: Origin) => !s.down.includes(o) && (o === 'Delivery A' || s.replica)
  const alternative = s.route === 'Delivery A' ? 'Delivery B' : 'Delivery A'
  if (ready(s.route))
    return {
      served: true,
      source: s.route,
      description: 'Serving the approved rendition through the selected route.',
    }
  return ready(alternative)
    ? {
        served: true,
        source: alternative,
        description: 'Fallback to a verified copy of the same public revision.',
      }
    : {
        served: false,
        source: 'Unavailable',
        description: 'No verified public copy online. Never substitute the private original.',
      }
}

export function transition(s: Scenario, operation: 'verify' | 'switch' | 'withdraw') {
  if (operation === 'withdraw') return { ...s, withdrawn: true }
  if (operation === 'verify')
    return !s.withdrawn && !s.down.includes('Delivery A') && !s.down.includes('Delivery B')
      ? { ...s, replica: true }
      : s
  if (s.withdrawn) return s
  const route = s.route === 'Delivery A' ? ('Delivery B' as const) : ('Delivery A' as const)
  return s.down.includes(route) || (route === 'Delivery B' && !s.replica) ? s : { ...s, route }
}
