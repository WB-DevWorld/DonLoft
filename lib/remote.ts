// Connected mode: the main workspace reads and changes files on the DonLoft API instead of this
// browser. It is on when the build has an API address (NEXT_PUBLIC_API_URL); the demo build has
// none and keeps its sample data in the browser.
import {
  ApiProblem,
  apiClient,
  authSession,
  configuredApi,
  type Api,
  type Entry,
  type Revision,
  type SharedItem,
} from './api'
import { setRemoteBlobs } from './blobs'
import type { Item, Version } from './types'

export const connected = Boolean(configuredApi)

/** Test sign-in name on servers without AccessLobby (shared with the Server page). */
export const DEV_PERSON_KEY = 'donloft.server.person'

export type RemoteSession = {
  api: Api
  scope: string
  name: string
  mode: 'dev' | 'oidc'
  csrf?: string
}

/** How the server signs people in: 'oidc' (AccessLobby) or 'dev' (test names). */
export async function signInMode() {
  return (await authSession(configuredApi)).mode
}

/** The signed-in session, or null when nobody is signed in on this browser. */
export async function openSession(): Promise<RemoteSession | null> {
  const s = await authSession(configuredApi)
  let api: Api, csrf: string | undefined
  if (s.mode === 'oidc') {
    if (!s.signedIn) return null
    csrf = s.csrfToken
    api = apiClient({ base: configuredApi, csrf })
  } else {
    let person = ''
    try {
      person = localStorage.getItem(DEV_PERSON_KEY) ?? ''
    } catch {}
    if (!person) return null
    api = apiClient({ base: configuredApi, person })
  }
  const [me, scopes] = await Promise.all([api.me(), api.scopes()])
  const scope = scopes.find((x) => x.kind === 'personal') ?? scopes[0]
  if (!scope) throw new ApiProblem(403, 'no_scope', 'This account has no storage yet.')
  const session: RemoteSession = { api, scope: scope.id, name: me.name, mode: s.mode, csrf }
  bindBlobs(session)
  return session
}

// Version contents never change, so fetched bytes can be kept for this page's lifetime.
const cache = new Map<string, Promise<Blob>>()
let cached = 0
const CACHE_BYTES = 200 * 1024 * 1024
/** Thumbnails are drawn from originals only up to this size until renditions exist. */
export const THUMB_MAX_BYTES = 8 * 1024 * 1024
const sizes = new Map<string, number>()

export const fileSrc = (fileId: string, versionId: string) => `api:${fileId}/${versionId}`
export const sharedSrc = (accessId: string) => `shared:${accessId}`

let current: RemoteSession | null = null
function bindBlobs(session: RemoteSession | null) {
  current = session
}
/** Anyone with a review link or public page reads its version here, signed in or not. */
export async function linkContent(token: string) {
  const r = await fetch(`${configuredApi}/v1/links/${encodeURIComponent(token)}/content`)
  if (!r.ok) throw new ApiProblem(r.status, 'link_unavailable', 'This link has ended.')
  return r.blob()
}
if (connected)
  setRemoteBlobs(async (src, thumb) => {
    const session = current
    if (thumb && (sizes.get(src) ?? 0) > THUMB_MAX_BYTES) throw Error('Too large for a thumbnail')
    let p = cache.get(src)
    if (!p) {
      if (src.startsWith('link:')) {
        p = linkContent(src.slice(5))
      } else if (!session) {
        throw Error('Sign in to open this file')
      } else if (src.startsWith('api:')) {
        const [fileId, versionId] = src.slice(4).split('/')
        p = session.api.download(session.scope, fileId!, versionId!)
      } else if (src.startsWith('shared:')) {
        p = session.api.downloadShared(src.slice(7))
      } else throw Error('Unknown content')
      cache.set(src, p)
      p.then(
        (b) => {
          cached += b.size
          // Drop the oldest entries once the cache is over budget.
          for (const k of cache.keys()) {
            if (cached <= CACHE_BYTES) break
            if (k === src) continue
            cache.delete(k)
            cached -= sizes.get(k) ?? 0
          }
        },
        () => cache.delete(src),
      )
    }
    return p
  })

export type LinkInfo = {
  kind: 'review' | 'public'
  mode: 'pinned' | 'latest' | 'approved'
  name: string
  comments: boolean
  expiresAt?: string
  version: { id: string; bytes: number; mediaType: string; createdAt: string }
}
/** A review link or public page as a recipient sees it: one version, no owner details. */
export async function loadLink(token: string): Promise<Item> {
  const r = await fetch(`${configuredApi}/v1/links/${encodeURIComponent(token)}`)
  if (!r.ok) throw new ApiProblem(r.status, 'link_unavailable', 'This link has ended.')
  const l = (await r.json()) as LinkInfo
  const src = 'link:' + token
  sizes.set(src, l.version.bytes)
  const date = Date.parse(l.version.createdAt)
  return {
    id: 'link-' + token,
    space: 'personal',
    parent: null,
    name: l.name,
    date,
    versions: [
      { id: l.version.id, src, mime: l.version.mediaType, size: l.version.bytes, date, by: '' },
    ],
    ...(l.kind === 'review'
      ? {
          reviewLabel:
            l.mode === 'latest'
              ? 'Latest version'
              : l.mode === 'approved'
                ? 'Latest published version'
                : 'Fixed version',
        }
      : {}),
  }
}

export function versionOf(e: Entry): Version | undefined {
  if (e.kind !== 'file' || !e.versionId) return
  const src = fileSrc(e.id, e.versionId)
  sizes.set(src, e.bytes ?? 0)
  return {
    id: e.versionId,
    src,
    mime: e.mediaType || 'application/octet-stream',
    size: e.bytes ?? 0,
    date: Date.parse(e.updatedAt),
    by: 'You',
  }
}

export function itemOf(e: Entry, history?: Revision[]): Item {
  const current = versionOf(e)
  const versions: Version[] = history?.length
    ? [...history]
        .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
        .map((r) => {
          const src = fileSrc(e.id, r.id)
          sizes.set(src, r.bytes)
          return {
            id: r.id,
            src,
            mime: r.mediaType,
            size: r.bytes,
            date: Date.parse(r.createdAt),
            by: 'You',
          }
        })
    : current
      ? [current]
      : []
  // The current version is always last, even after an older one was restored.
  if (current && versions.at(-1)?.id !== current.id) {
    const i = versions.findIndex((v) => v.id === current.id)
    if (i >= 0) versions.push(...versions.splice(i, 1))
  }
  return {
    id: e.id,
    space: 'personal',
    parent: e.parentId,
    name: e.name,
    folder: e.kind === 'folder' || undefined,
    color: e.color,
    date: Date.parse(e.updatedAt),
    versions,
    star: e.starred || undefined,
    tags: e.tags?.length ? e.tags : undefined,
    trash: e.trashedAt ? Date.parse(e.trashedAt) : undefined,
    grants: e.sharedWith?.map((name) => ({ email: name, role: 'Viewer' as const })),
    ...(e.review
      ? {
          link: e.review.token,
          expires: Date.parse(e.review.expiresAt),
          reviewMode: e.review.mode,
          reviewName: e.review.name,
          reviewVersion: e.review.versionId,
          reviewRoom: e.review.comments ? 'room-' + e.review.token : undefined,
          reviewPublication: e.review.mode === 'approved' ? e.publication?.id : undefined,
        }
      : {}),
    ...(e.publication
      ? {
          publicId: e.publication.id,
          publishedVersion: e.publication.versionId,
          publishedName: e.publication.name,
        }
      : {}),
  }
}

export function sharedItemOf(x: SharedItem): Item {
  const src = sharedSrc(x.access.id)
  sizes.set(src, x.bytes)
  return {
    id: 'shared-' + x.access.id,
    space: 'personal',
    parent: null,
    name: x.name,
    date: Date.parse(x.sharedAt),
    from: x.sharedBy,
    versions: [
      {
        id: x.access.versionId,
        src,
        mime: x.mediaType,
        size: x.bytes,
        date: Date.parse(x.sharedAt),
        by: x.sharedBy,
      },
    ],
  }
}

/** Everything the workspace shows: live entries, trashed roots and files shared with me. */
export async function loadWorkspace(s: RemoteSession, history: Map<string, Revision[]>) {
  const [live, trashed, shared] = await Promise.all([
    s.api.list(s.scope, { view: 'all' }),
    s.api.list(s.scope, { view: 'trash' }),
    s.api.shared().catch(() => [] as SharedItem[]),
  ])
  const entries = new Map<string, Entry>()
  for (const e of [...live, ...trashed]) {
    entries.set(e.id, e)
    // A loaded history that lacks the current version is out of date.
    const h = history.get(e.id)
    if (h && !h.some((r) => r.id === e.versionId)) history.delete(e.id)
  }
  const items = [
    ...[...entries.values()].map((e) => itemOf(e, history.get(e.id))),
    ...shared.filter((x) => x.access.state === 'active').map(sharedItemOf),
  ]
  return { items, entries }
}

type Op =
  | { kind: 'folder'; id: string; name: string; parent: string | null; color?: string }
  | { kind: 'copy'; id: string; source: string; name: string; parent: string | null }
  | { kind: 'rename'; id: string; name: string }
  | { kind: 'move'; id: string; parent: string | null }
  | { kind: 'marks'; id: string; starred: boolean; color: string | null; tags: string[] }
  | { kind: 'trash'; id: string }
  | { kind: 'restore'; id: string }
  | { kind: 'purge'; id: string }
  | { kind: 'version'; id: string; versionId: string }
  | {
      kind: 'review'
      id: string
      mode: 'pinned' | 'latest' | 'approved'
      days: 1 | 7 | 30
      versionId?: string
      comments: boolean
    }
  | { kind: 'endReview'; id: string }
  | { kind: 'publish'; id: string; versionId: string; name?: string }
  | { kind: 'unpublish'; id: string }
  | { kind: 'revokeAll'; id: string }

// Empty values compare equal: no grants, [] and undefined all mean the same thing here.
const norm = (v: unknown) =>
  v === false || v == null || (Array.isArray(v) && !v.length) ? null : v
const same = (a: unknown, b: unknown) => JSON.stringify(norm(a)) === JSON.stringify(norm(b))
// Fields the server keeps for an item. A change to any other field is a feature the server
// does not hold yet, so it is refused rather than kept in this browser only.
const REVIEW = [
  'link',
  'expires',
  'reviewMode',
  'reviewName',
  'reviewVersion',
  'reviewRoom',
  'reviewPublication',
]
const PUBLIC = ['publicId', 'publishedVersion', 'publishedName']
const KEPT = new Set([
  ...['name', 'parent', 'color', 'date', 'versions', 'star', 'tags', 'trash'],
  ...REVIEW,
  ...PUBLIC,
  // Trash clears these locally; the server never stored them on a trashed item.
  'grants',
  'apps',
  'offline',
])

/**
 * Turn a change to the workspace's item list into server commands. Returns a reason instead
 * when the change includes something the server cannot store yet.
 */
export function plan(prev: Item[], next: Item[]): Op[] | string {
  const before = new Map(prev.map((x) => [x.id, x]))
  const after = new Map(next.map((x) => [x.id, x]))
  const ops: Op[] = []
  const created = next.filter((x) => !before.has(x.id))
  for (const x of created) {
    if (x.folder) {
      ops.push({ kind: 'folder', id: x.id, name: x.name, parent: x.parent, color: x.color })
      continue
    }
    // A new file here is a copy of a stored one: the copy carries the original's contents.
    const src = x.versions.at(-1)?.src ?? ''
    if (!src.startsWith('api:')) return 'This change is not available on the server yet.'
    ops.push({
      kind: 'copy',
      id: x.id,
      source: src.slice(4).split('/')[0]!,
      name: x.name,
      parent: x.parent,
    })
  }
  const later: Op[] = []
  for (const x of next) {
    const was = before.get(x.id)
    if (!was || x.from) continue
    for (const k of new Set([...Object.keys(was), ...Object.keys(x)]))
      if (
        !KEPT.has(k) &&
        !same((was as Record<string, unknown>)[k], (x as Record<string, unknown>)[k])
      )
        return 'This feature is not available on the server yet.'
    if (x.name !== was.name) ops.push({ kind: 'rename', id: x.id, name: x.name })
    if (x.parent !== was.parent) ops.push({ kind: 'move', id: x.id, parent: x.parent })
    // Only folders carry a colour.
    const color = x.folder ? x.color : was.color
    if (!!x.star !== !!was.star || !same(color, was.color) || !same(x.tags, was.tags))
      ops.push({
        kind: 'marks',
        id: x.id,
        starred: !!x.star,
        color: color ?? null,
        tags: x.tags ?? [],
      })
    if (
      !same(
        x.versions.map((v) => v.id),
        was.versions.map((v) => v.id),
      )
    ) {
      const added = x.versions.at(-1)
      const source = added && was.versions.find((v) => v.src === added.src)
      if (!added || !source || x.versions.length !== was.versions.length + 1)
        return 'This version change is not available on the server yet.'
      ops.push({ kind: 'version', id: x.id, versionId: source.id })
    }
    // Links: publish before a review link that follows the publication, withdraw after.
    const differs = (keys: string[]) =>
      keys.some(
        (k) => !same((was as Record<string, unknown>)[k], (x as Record<string, unknown>)[k]),
      )
    if (!x.trash && differs(PUBLIC)) {
      if (x.publicId && x.publishedVersion)
        ops.push({
          kind: 'publish',
          id: x.id,
          versionId: x.publishedVersion,
          name: x.publishedName,
        })
      else later.push({ kind: 'unpublish', id: x.id })
    }
    if (!x.trash && differs(REVIEW)) {
      if (x.link && x.reviewMode) {
        const left = ((x.expires ?? 0) - Date.now()) / 86400000
        const days = left > 7.5 ? 30 : left > 1.5 ? 7 : 1
        ops.push({
          kind: 'review',
          id: x.id,
          mode: x.reviewMode,
          days,
          versionId: x.reviewMode === 'pinned' ? x.reviewVersion : undefined,
          comments: !!x.reviewRoom,
        })
      } else ops.unshift({ kind: 'endReview', id: x.id })
    }
    // "Remove all access" clears the people too.
    if (!x.trash && was.grants?.length && !x.grants?.length)
      later.push({ kind: 'revokeAll', id: x.id })
    // Trash and restore act on the top item; its contents follow on the server.
    const parentNow = x.parent ? after.get(x.parent) : undefined
    const parentWas = was.parent ? before.get(was.parent) : undefined
    if (x.trash && !was.trash && !(parentNow?.trash && !parentWas?.trash))
      later.push({ kind: 'trash', id: x.id })
    if (!x.trash && was.trash && !(parentWas?.trash && !parentNow?.trash))
      later.push({ kind: 'restore', id: x.id })
  }
  for (const x of prev)
    if (!after.has(x.id) && !x.from && !(x.parent && before.has(x.parent) && !after.has(x.parent)))
      later.push({ kind: 'purge', id: x.id })
  return [...ops, ...later]
}

/** Run planned commands in order. Folder IDs made in this browser are swapped for the server's. */
export async function run(s: RemoteSession, entries: Map<string, Entry>, ops: Op[]) {
  const ids = new Map<string, string>()
  const real = (id: string | null) => (id ? (ids.get(id) ?? id) : null)
  const entry = (id: string) => {
    const e = entries.get(real(id)!)
    if (!e) throw new ApiProblem(404, 'not_found', 'This item changed. Reload and try again.')
    return e
  }
  const keep = (e: Entry) => {
    entries.set(e.id, e)
    return e
  }
  for (const op of ops) {
    switch (op.kind) {
      case 'folder': {
        const e = keep(await s.api.createFolder(s.scope, op.name, real(op.parent)))
        ids.set(op.id, e.id)
        if (op.color) await s.api.marks(s.scope, e.id, { color: op.color })
        break
      }
      case 'copy': {
        const e = keep(await s.api.copy(s.scope, real(op.source)!, real(op.parent), op.name))
        ids.set(op.id, e.id)
        break
      }
      case 'rename':
        keep(await s.api.rename(s.scope, entry(op.id), op.name))
        break
      case 'move':
        keep(await s.api.move(s.scope, entry(op.id), real(op.parent)))
        break
      case 'marks':
        await s.api.marks(s.scope, real(op.id)!, {
          starred: op.starred,
          color: op.color,
          tags: op.tags,
        })
        break
      case 'trash':
        keep(await s.api.trash(s.scope, entry(op.id)))
        break
      case 'restore':
        keep(await s.api.restore(s.scope, entry(op.id)))
        break
      case 'purge':
        await s.api.purge(s.scope, entry(op.id))
        break
      case 'review':
        await s.api.setReview(s.scope, real(op.id)!, {
          mode: op.mode,
          days: op.days,
          versionId: op.versionId,
          comments: op.comments,
        })
        break
      case 'endReview':
        await s.api.endReview(s.scope, real(op.id)!)
        break
      case 'publish':
        await s.api.publish(s.scope, real(op.id)!, op.versionId, op.name)
        break
      case 'unpublish':
        await s.api.unpublish(s.scope, real(op.id)!)
        break
      case 'revokeAll': {
        const fileId = real(op.id)!
        for (const a of await s.api.access(s.scope, fileId))
          if (a.state === 'active') await s.api.revoke(s.scope, fileId, a.id)
        for (const i of await s.api.invites(s.scope, fileId))
          if (i.state === 'pending') await s.api.withdrawInvite(s.scope, fileId, i.id)
        break
      }
      case 'version':
        await s.api.restoreVersion(s.scope, entry(op.id), op.versionId)
        break
    }
  }
}
