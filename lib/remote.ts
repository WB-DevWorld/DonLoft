// Connected mode: the main workspace reads and changes files on the DonLoft API instead of this
// browser. It is on when the build has an API address (NEXT_PUBLIC_API_URL); the demo build has
// none and keeps its sample data in the browser.
import { LESS_DATA_MAX_BYTES, lessData } from './dataUse'
import {
  ApiProblem,
  apiClient,
  authSession,
  configuredApi,
  contentAddress,
  noAnswer,
  unanswered,
  ANSWER_MS,
  readContent,
  type Access,
  type Api,
  type Author,
  type Blocked,
  type Entry,
  type Media,
  type ReportBody,
  type Revision,
  type Role,
  type Safety,
  type Scope,
  type ServerActivity,
  type ServerThread,
  type SharedEntry,
  type SharedItem,
  sha256,
  type VisitorAnswer,
} from './api'
import {
  assertStay,
  deviceStay,
  dropOffline,
  forgetDevice,
  hasOffline,
  keepOffline,
  readSnapshot,
  saveSnapshot,
  setPinned,
  setRemoteBlobs,
  verifyKept,
} from './blobs'
import { isNoSize, ownPicture, TINY_BYTES, whenMade } from './pictures'
import type { About } from './about'
import { connected } from './site'
import { DEV_PERSON_KEY, earlyFetch, linkFetch } from './opening'
import { latest, type Activity, type Item, type Model, type Space, type Version } from './types'
import type { Collection } from './collections'
import type { FileRequest } from './requests'
import type { Anchor, Thread } from './annotations'

export { connected }

/** Test sign-in name on servers without AccessLobby (shared with the Server page). */
export { DEV_PERSON_KEY }

/** The workspace of the person's organization ('cetech' in the app's own names for spaces). */
export type TeamSpace = { scope: string; name: string; role: Role; suspended?: Blocked }
export type RemoteSession = {
  api: Api
  /** The workspace that is open: the person's own, or their team's. */
  scope: string
  space: Space
  /** The person's own workspace, whichever one is open. */
  home: string
  team?: TeamSpace
  /** Set while staff have suspended the person's own workspace. */
  suspended?: Blocked
  /** Set while the person's DonLoft account is closing: when it closes. */
  closesAt?: string
  /** The person, to say "You" for what they added to a team. */
  me: string
  name: string
  /** One of the people who run DonLoft. The server decides this again on every request. */
  operator: boolean
  /** Their AccessLobby ID (the test name with test sign-in). */
  accountId: string
  mode: 'dev' | 'oidc'
  csrf?: string
  /** The address AccessLobby verified at this sign-in, and where to verify one. */
  email?: string
  verifyEmailUrl?: string
  /** Whether this server sends email. */
  sendsEmail?: boolean
  /** This device's stay the session belongs to; nothing is saved here after it ends. */
  stay: string
}

/** How the server signs people in: 'oidc' (AccessLobby) or 'dev' (test names). */
export async function signInMode() {
  return (await authSession(configuredApi)).mode
}

let sessionEnded: ((api: Api) => void) | undefined
/** Called when the server says the sign-in behind this client has ended. */
export const onSessionEnded = (f?: (api: Api) => void) => {
  sessionEnded = f
}

export function teamIn(scopes: Scope[]): TeamSpace | undefined {
  const t = scopes.find((x) => x.kind === 'organization')
  return (
    t && {
      scope: t.id,
      name: t.label,
      role: t.role,
      ...(t.suspended && { suspended: t.suspended }),
    }
  )
}
/** Why staff suspended the workspace that is open, if they did. */
export const suspendedIn = (s: RemoteSession | null) =>
  s?.space === 'cetech' ? s.team?.suspended : s?.suspended
/** When the workspace that is open closes with the person's account. A team's stays. */
export const closingIn = (s: RemoteSession | null) =>
  s?.space === 'cetech' ? undefined : s?.closesAt
/** Who the person is in the workspace that is open: what they may read and take away. */
export const standingIn = (s: RemoteSession | null): Role =>
  s?.space === 'cetech' ? (s.team?.role ?? 'viewer') : 'owner'
/** What they may do there now. A suspended or closing workspace can only be read. */
export const roleIn = (s: RemoteSession | null): Role =>
  suspendedIn(s) || closingIn(s) ? 'viewer' : standingIn(s)
/** The same sign-in with another workspace open. */
export function sessionIn(s: RemoteSession, space: Space): RemoteSession {
  const team = space === 'cetech' ? s.team : undefined
  const next = {
    ...s,
    space: team ? space : ('personal' as const),
    scope: team ? team.scope : s.home,
  }
  bindBlobs(next)
  return next
}
/** Whether the server refused because the team's workspace is closed to this person now. */
export const teamClosed = (e: unknown) =>
  e instanceof ApiProblem &&
  (e.status === 404 || e.code === 'team_sign_in' || e.code === 'team_unconfirmed')

/** The signed-in session, or null when nobody is signed in on this browser. */
export async function openSession(space: Space = 'personal'): Promise<RemoteSession | null> {
  const stay = deviceStay()
  const f = earlyFetch()
  const s = await authSession(configuredApi, f)
  let api: Api, csrf: string | undefined
  if (s.mode === 'oidc') {
    if (!s.signedIn) return null
    csrf = s.csrfToken
    api = apiClient({ base: configuredApi, csrf, onEnded: () => sessionEnded?.(api), fetch: f })
  } else {
    let person = ''
    try {
      person = localStorage.getItem(DEV_PERSON_KEY) ?? ''
    } catch {}
    if (!person) return null
    api = apiClient({ base: configuredApi, person, fetch: f })
  }
  const [me, scopes, access] = await Promise.all([
    api.me(),
    api.scopes(),
    api.operatorAccess().catch(() => ({ operator: false, accountId: '' })),
  ])
  const scope = scopes.find((x) => x.kind === 'personal')
  if (!scope) throw new ApiProblem(403, 'no_scope', 'This account has no storage yet.')
  // Signed out while this was loading.
  if (deviceStay() !== stay) return null
  return sessionIn(
    {
      api,
      scope: scope.id,
      space: 'personal',
      home: scope.id,
      team: teamIn(scopes),
      suspended: scope.suspended,
      closesAt: scope.closesAt,
      me: me.principalId,
      name: me.name,
      ...access,
      mode: s.mode,
      csrf,
      email: me.email,
      verifyEmailUrl: me.verifyEmailUrl,
      sendsEmail: me.sendsEmail,
      stay,
    },
    space,
  )
}

// Version contents never change, so fetched bytes can be kept for this page's lifetime.
const cache = new Map<string, Promise<Blob>>()
let cached = 0
const CACHE_BYTES = 200 * 1024 * 1024
/** A photo without a small picture is drawn from its original only up to this size. */
export const THUMB_MAX_BYTES = 8 * 1024 * 1024
const sizes = new Map<string, number>()
/** What the last list said about the small pictures of each version. */
const media = new Map<string, Media>()
/** Versions that have no small picture and will not get one. */
const plain = new Set<string>()

export const fileSrc = (fileId: string, versionId: string) => `api:${fileId}/${versionId}`
/** A file shared with me. Someone who may only view it reads what the page shows, not the file. */
export const sharedSrc = (
  accessId: string,
  itemId: string,
  versionId: string,
  role: Access['role'],
) => `shared:${accessId}/${itemId}/${versionId}/${role === 'viewer' ? 'preview' : 'content'}`
/** Whether this is a file its viewer may look at but was not given to download. */
export const isLook = (src: string) => src.startsWith('shared:') && src.endsWith('/preview')

let current: RemoteSession | null = null
function bindBlobs(session: RemoteSession | null) {
  current = session
}
/** Why a link did not open. */
async function linkProblem(r: Response) {
  const p = (await r.json().catch(() => ({}))) as { code?: string; message?: string }
  return new ApiProblem(
    r.status,
    p.code ?? 'link_unavailable',
    p.message ?? 'This link has ended or does not exist.',
  )
}
/** Read a visitor's link. No answer, or a server in trouble, is never "this link has ended". */
async function visit(path: string) {
  const r = await linkFetch(`${configuredApi}/v1/links/${path}`, {
    credentials: 'include',
    signal: AbortSignal.timeout(ANSWER_MS),
  }).catch(() => {
    throw unanswered()
  })
  if (r.status >= 500) throw await linkProblem(r)
  return r
}
/** The link shows something else now, or asks for its password again. */
const linkChanged = (e: unknown) =>
  e instanceof ApiProblem && ['version_changed', 'password_required'].includes(e.code)
/** Read a public address, of the given version only if one is named. */
const anonBlob = (path: string, versionId?: string) =>
  readContent(configuredApi, async (query) => {
    const version = versionId
      ? (query ? '&' : '?') + 'version=' + encodeURIComponent(versionId)
      : ''
    const r = await fetch(configuredApi + path + query + version, { credentials: 'include' })
    if (!r.ok) throw await linkProblem(r)
    return r
  })
/** A small picture at a public address, or a refusal when there is none. */
async function anonPicture(path: string, width: number) {
  const r = await fetch(`${configuredApi}${path}${path.includes('?') ? '&' : '?'}width=${width}`, {
    credentials: 'include',
  })
  if (!r.ok) throw await linkProblem(r)
  return r.blob()
}

// Files shared with me stay in this page's memory only. The server remembers which browsers opened
// them, by a random ID that says nothing about the person, so that after a withdrawal the owner
// sees whether each of those browsers has let go.
const DEVICE_KEY = 'donloft.deviceId'
let device: string | undefined
function deviceId(make: true): string
function deviceId(make?: boolean): string | undefined
function deviceId(make = false) {
  try {
    device = localStorage.getItem(DEVICE_KEY) ?? device
  } catch {}
  if (!device && make) {
    device = crypto.randomUUID()
    try {
      localStorage.setItem(DEVICE_KEY, device)
    } catch {}
  }
  return device
}
/** Remove shared files from this page's memory: these, or all of them. */
function evict(accessIds?: string[]) {
  const starts = accessIds?.map((id) => `shared:${id}/`) ?? ['shared:']
  const gone = [...cache.keys()].filter((k) => starts.some((s) => k.startsWith(s)))
  for (const src of gone) {
    const held = cache.get(src)
    if (!held) continue
    cache.delete(src)
    held.then(
      (b) => (cached = Math.max(0, cached - b.size)),
      () => {},
    )
  }
}
// The other tabs of this browser hold their own copies. A tab the browser has put to sleep gets
// the message before anyone can use it again.
type Ended = { ids?: string[] }
const tabs =
  connected && typeof BroadcastChannel !== 'undefined'
    ? new BroadcastChannel('donloft.shared')
    : undefined
let sharedEnded: ((itemIds?: string[]) => void) | undefined
/** Called when shared files must leave the screen: these items, or all that were shared with me. */
export const onSharedEnded = (f?: (itemIds?: string[]) => void) => {
  sharedEnded = f
}
if (tabs)
  tabs.onmessage = (e: MessageEvent<Ended>) => {
    evict(e.data.ids)
    sharedEnded?.(e.data.ids?.map((id) => sharedId + id))
  }
/** Let go of every shared file whose access has ended, in all tabs, and then tell the server. */
export async function clearEndedCopies(s: RemoteSession) {
  const id = deviceId()
  if (!id) return
  const ids = await s.api.endedCopies(id)
  if (!ids.length || current !== s) return
  evict(ids)
  tabs?.postMessage({ ids } satisfies Ended)
  sharedEnded?.(ids.map((x) => sharedId + x))
  // Let the page and the other tabs take the files off the screen first.
  await new Promise((r) => setTimeout(r, 500))
  await s.api.cleared(id, ids)
}
/** Before signing out: nothing shared stays here, so no owner needs to wait for this browser. */
export async function clearAllCopies(s: RemoteSession) {
  const id = deviceId()
  device = undefined
  try {
    localStorage.removeItem(DEVICE_KEY)
  } catch {}
  if (!id) return
  evict()
  tabs?.postMessage({} satisfies Ended)
  await s.api.cleared(id)
}

let linkMoved: ((token: string) => void) | undefined
/** Called when a link must be read again: it moved to another version or wants its password. */
export function onLinkMoved(f: ((token: string) => void) | undefined) {
  linkMoved = f
}
/**
 * Anyone with a review link or public page reads its version here, signed in or not. Naming the
 * version keeps one version's name and date from being shown with another one's contents.
 */
export const linkContent = (token: string, versionId: string) =>
  anonBlob(`/v1/links/${encodeURIComponent(token)}/content`, versionId).catch((e) => {
    if (linkChanged(e)) linkMoved?.(token)
    throw e
  })

/** A published collection as the gallery shows it, for anyone with its token. */
export async function loadGallery(
  token: string,
): Promise<{ items: Item[]; collections: Collection[] }> {
  const r = await visit(`gallery/${encodeURIComponent(token)}`)
  if (!r.ok) return { items: [], collections: [] }
  const g = (await r.json()) as {
    title: string
    description: string
    files: {
      versionId: string
      name: string
      bytes: number
      mediaType: string
      createdAt: string
      about?: About
    }[]
  }
  const items: Item[] = g.files.map((f) => {
    const src = `gallery:${token}/files/${f.versionId}`
    sizes.set(src, f.bytes)
    const date = Date.parse(f.createdAt)
    return {
      id: 'g-' + f.versionId,
      space: 'personal',
      parent: null,
      name: f.name,
      date,
      versions: [
        {
          id: f.versionId,
          src,
          mime: f.mediaType,
          size: f.bytes,
          date,
          by: '',
          about: f.about,
        },
      ],
    }
  })
  const pins = items.map((x) => ({ itemId: x.id, versionId: x.versions[0]!.id, name: x.name }))
  return {
    items,
    collections: [
      {
        id: 'gallery',
        space: 'personal',
        updatedAt: Date.now(),
        published: { title: g.title, description: g.description, pins, token, date: Date.now() },
      },
    ],
  }
}

/** Several files behind one link, as whoever opens it sees them (docs/35-deliveries.md). */
/** What a client sees on their own page (docs/client-pages.md). */
export type ForClient = {
  name: string
  sender: string
  message?: string
  logo: boolean
  expiresAt: string
  deliveries: {
    token: string
    title: string
    sentAt: string
    expiresAt: string
    files: number
    answers: boolean
    lastAnswer?: VisitorAnswer['answer']
  }[]
  requests: { token: string; title: string; expiresAt: string }[]
}
export async function loadClientPage(token: string): Promise<ForClient> {
  const r = await visit(`client/${encodeURIComponent(token)}`)
  if (!r.ok) throw await linkProblem(r)
  return r.json()
}
export const clientLogo = (token: string) =>
  anonBlob(`/v1/links/client/${encodeURIComponent(token)}/logo`)
export type Delivered = {
  title: string
  message?: string
  expires: number
  limited: boolean
  /** The downloads are used up; the page is open only for an answer. */
  spent: boolean
  /** Asks for an answer, with the last one given. */
  asks?: { answered?: VisitorAnswer }
  /** Whether the page invites its reader to send files too. */
  invitation: boolean
  zipBytes: number
  files: { folder: string; item: Item }[]
}
export async function loadDelivery(token: string): Promise<Delivered> {
  const r = await visit(`delivery/${encodeURIComponent(token)}`)
  if (!r.ok) throw await linkProblem(r)
  const d = (await r.json()) as {
    title: string
    message?: string
    expiresAt: string
    limited?: boolean
    spent?: boolean
    answers?: true
    answered?: VisitorAnswer
    invitation: boolean
    zipBytes: number
    files: {
      versionId: string
      name: string
      folder: string
      bytes: number
      mediaType: string
      createdAt: string
      about?: About
    }[]
  }
  return {
    title: d.title,
    message: d.message,
    expires: Date.parse(d.expiresAt),
    limited: !!d.limited,
    spent: !!d.spent,
    ...(d.answers ? { asks: d.answered ? { answered: d.answered } : {} } : {}),
    invitation: d.invitation,
    zipBytes: d.zipBytes,
    files: d.files.map((f) => {
      const src = `delivery:${token}/files/${f.versionId}`
      sizes.set(src, f.bytes)
      // A link that counts downloads gives no small pictures.
      if (d.limited) plain.add(src)
      const date = Date.parse(f.createdAt)
      const version = { id: f.versionId, src, mime: f.mediaType, size: f.bytes, date, by: '' }
      return {
        folder: f.folder,
        item: {
          id: 'd-' + f.versionId,
          space: 'personal',
          parent: null,
          name: f.name,
          date,
          versions: [{ ...version, about: f.about }],
        },
      }
    }),
  }
}
/** Download every file of a delivery as one ZIP, straight to disk. A refusal comes back as an error. */
export async function deliveryZip(token: string) {
  const url = `${configuredApi}/v1/links/delivery/${encodeURIComponent(token)}/zip`
  const r = await fetch(url, { method: 'HEAD', credentials: 'include' }).catch(() => {
    throw unanswered()
  })
  // An answer to HEAD has no words, so ask the link itself what is wrong.
  if (!r.ok) {
    await loadDelivery(token)
    throw new ApiProblem(r.status, 'error', 'The download did not start. Try again later.')
  }
  const a = document.createElement('a')
  a.href = url
  a.download = ''
  a.click()
}

/** A file request as its sender sees it: a title, an expiry and one folder to fill. */
export async function loadDrop(token: string): Promise<Model | null> {
  const r = await visit(`drop/${encodeURIComponent(token)}`)
  if (!r.ok) return null
  const d = (await r.json()) as {
    title: string
    expiresAt: string
    accept: string[]
    limitBytes: number
  }
  return {
    items: [
      {
        id: 'drop',
        space: 'personal',
        parent: null,
        name: d.title,
        folder: true,
        date: 0,
        versions: [],
      },
    ],
    events: [],
    requests: [
      {
        id: 'drop',
        token,
        space: 'personal',
        title: d.title,
        folderId: 'drop',
        expires: Date.parse(d.expiresAt),
        received: 0,
        takes: { types: d.accept, bytes: d.limitBytes, files: 50 },
      },
    ],
  }
}
/** Report what a link shows. Works without an account. */
export async function reportLink(path: string, body: ReportBody) {
  const r = await fetch(`${configuredApi}/v1/links/${path}/report`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    credentials: 'include',
  })
  if (r.ok) return
  const p = (await r.json().catch(() => ({}))) as { code?: string; message?: string }
  throw new ApiProblem(
    r.status,
    p.code ?? 'error',
    r.status === 429
      ? 'You have sent many reports. Try again in an hour.'
      : (p.message ?? 'The report could not be sent. Try again.'),
  )
}
/** Files on their way to a request, so choosing the same file again carries on where it stopped. */
const SENDING_KEY = 'donloft.sending'
/** The server keeps an unfinished file for a day. */
const SENDING_MS = 24 * 3600_000
type Sending = Record<string, { key: string; id?: string; at: number }>
function sending(): Sending {
  try {
    const all = JSON.parse(localStorage.getItem(SENDING_KEY) || '{}') as Sending
    return Object.fromEntries(
      Object.entries(all).filter(([, x]) => x && Date.now() - x.at < SENDING_MS),
    )
  } catch {
    return {}
  }
}
function remember(name: string, upload: { key: string; id?: string } | null) {
  const all = sending()
  if (upload) all[name] = { ...upload, at: all[name]?.at ?? Date.now() }
  else delete all[name]
  try {
    if (Object.keys(all).length) localStorage.setItem(SENDING_KEY, JSON.stringify(all))
    else localStorage.removeItem(SENDING_KEY)
  } catch {
    // Private windows may refuse. The file then starts again after a reload.
  }
}
/** A digest, because others may use this browser and need not see what somebody sent. */
const sendingName = (token: string, f: File) =>
  sha256(new TextEncoder().encode(JSON.stringify([token, f.name, f.size, f.lastModified])))

export type SendNews = { sent: number } | { waiting: boolean }
/** Send one file to a file request. It outlasts a lost connection, and a page that was closed. */
export async function sendToDrop(
  token: string,
  file: File,
  news: (n: SendNews) => void,
  signal: AbortSignal,
) {
  const name = await sendingName(token, file)
  const before = sending()[name]
  await apiClient({ base: configuredApi })
    .uploadToRequest(
      token,
      file,
      { name: file.name, parentId: null },
      (sent) => news({ sent }),
      signal,
      {
        key: before?.key,
        id: before?.id,
        save: (u) => remember(name, u),
        waiting: (waiting) => news({ waiting }),
      },
    )
    .catch((e) => {
      if (e instanceof ApiProblem && e.code === 'quota_exceeded')
        throw new ApiProblem(
          e.status,
          e.code,
          'The person who asked has no room left for this file. Tell them, then try again.',
        )
      throw e
    })
}
/** The sender changed their mind: what arrived of this file is removed. */
export async function forgetSending(token: string, file: File) {
  const name = await sendingName(token, file)
  const id = sending()[name]?.id
  remember(name, null)
  if (id)
    await apiClient({ base: configuredApi })
      .cancelToRequest(token, id)
      .catch(() => {})
}
/** From this size the browser downloads a file by itself. */
const BY_BROWSER_BYTES = 32 * 1024 ** 2
async function browserAddress(src: string): Promise<string | undefined> {
  if ((sizes.get(src) ?? 0) < BY_BROWSER_BYTES || cache.has(src)) return
  const [kind, a, b] = src.split(/[:/]/)
  if (kind === 'link')
    return contentAddress(
      configuredApi,
      `/links/${encodeURIComponent(a!)}/content?version=${b}`,
    ).catch((e) => {
      if (linkChanged(e)) linkMoved?.(a!)
      throw e
    })
  if (kind === 'delivery')
    return contentAddress(configuredApi, `/links/delivery/${src.slice('delivery:'.length)}`)
  // Test sign-in is a header, which the browser cannot send by itself.
  if (current?.mode !== 'oidc') return
  if (kind === 'api')
    return contentAddress(
      configuredApi,
      `/scopes/${current.scope}/items/${a}/versions/${b}/content`,
    )
  if (kind === 'shared' && !isLook(src))
    return contentAddress(configuredApi, `/shared/${a}/items/${b}/content`)
}
/** Hold what is being read in this page's memory, up to its budget. */
/** The largest small picture of a photo that this page has, or is getting, already. */
export function pictureHere(src: string): Promise<Blob> | undefined {
  const wide = (key: string) => (key.startsWith(src + '#') ? Number(key.slice(src.length + 1)) : 0)
  const best = [...cache.keys()].reduce((a, b) => (wide(b) > wide(a) ? b : a), '')
  return wide(best) ? cache.get(best) : undefined
}
function keep(key: string, p: Promise<Blob>) {
  cache.set(key, p)
  p.then(
    (b) => {
      if (cache.get(key) !== p) return
      sizes.set(key, b.size)
      cached += b.size
      // Drop the oldest entries once the cache is over budget.
      for (const k of cache.keys()) {
        if (cached <= CACHE_BYTES) break
        if (k === key) continue
        cache.delete(k)
        cached -= sizes.get(k) ?? 0
      }
    },
    () => {
      if (cache.get(key) === p) cache.delete(key)
    },
  )
  return p
}
async function readWhole(session: RemoteSession | null, src: string): Promise<Blob> {
  if (src.startsWith('link:')) {
    const [token, versionId] = src.slice(5).split('/')
    return linkContent(token!, versionId!)
  }
  if (src.startsWith('gallery:')) return anonBlob(`/v1/links/gallery/${src.slice(8)}`)
  if (src.startsWith('delivery:')) return anonBlob(`/v1/links/delivery/${src.slice(9)}`)
  if (!session) throw Error('Sign in to open this file')
  if (src.startsWith('api:')) {
    const [fileId, versionId] = src.slice(4).split('/')
    return session.api.download(session.scope, fileId!, versionId!)
  }
  if (src.startsWith('shared:')) {
    const [access, itemId] = src.slice(7).split('/')
    const read = isLook(src) ? session.api.sharedPreview : session.api.sharedContent
    return read(access!, itemId!, deviceId(true))
  }
  throw Error('Unknown content')
}
/** A size the server made, about `width` pixels wide. Every read is checked like the file itself. */
async function readPicture(
  session: RemoteSession | null,
  src: string,
  width: number,
): Promise<Blob> {
  if (src.startsWith('link:')) {
    const [token, versionId] = src.slice(5).split('/')
    const path = `/v1/links/${encodeURIComponent(token!)}/content?version=${encodeURIComponent(versionId!)}`
    return whenMade(() => anonPicture(path, width)).catch((e) => {
      if (linkChanged(e)) linkMoved?.(token!)
      throw e
    })
  }
  if (src.startsWith('gallery:'))
    return whenMade(() => anonPicture(`/v1/links/gallery/${src.slice(8)}`, width))
  if (src.startsWith('delivery:'))
    return whenMade(() => anonPicture(`/v1/links/delivery/${src.slice(9)}`, width))
  if (!session) throw Error('Sign in to open this file')
  if (src.startsWith('api:')) {
    const [fileId, versionId] = src.slice(4).split('/')
    const at = { scope: session.scope, fileId: fileId!, versionId: versionId! }
    return ownPicture(session.api, at, width, media.get(src), async (ms) => {
      await new Promise((r) => setTimeout(r, ms))
      if (current?.api !== session.api) throw Error('Signed out while the picture was being made')
    })
  }
  const [access, itemId] = src.slice(7).split('/')
  return whenMade(() => session.api.sharedPreview(access!, itemId!, deviceId(true), width))
}
if (connected)
  setRemoteBlobs(async (src, width, only) => {
    const session = current
    if (src.startsWith('export:')) {
      if (!session) throw Error('Sign in to export your files')
      // Read once into the ZIP, so not worth a place in the page's cache.
      return patiently(() => session.api.exportContent(session.scope, src.slice(7)))
    }
    if (width && (only || !cache.has(src))) {
      if (!plain.has(src) && (only || (sizes.get(src) ?? Infinity) > TINY_BYTES)) {
        // Starts with the file's own name, so it leaves this page together with the file.
        const key = `${src}#${width}`
        try {
          return await (cache.get(key) ?? keep(key, readPicture(session, src, width)))
        } catch (e) {
          if (!isNoSize(e)) throw e
          plain.add(src)
        }
      }
      if (only) throw Error('This file has no picture')
      if ((sizes.get(src) ?? 0) > (lessData() ? LESS_DATA_MAX_BYTES : THUMB_MAX_BYTES))
        throw Error('Too large for a thumbnail')
    }
    return cache.get(src) ?? keep(src, readWhole(session, src))
  }, browserAddress)

/** An export reads many files in a row: when the server asks to slow down, wait and go on. */
async function patiently<T>(run: () => Promise<T>): Promise<T> {
  for (let tries = 0; ; tries++) {
    try {
      return await run()
    } catch (e) {
      if (!(e instanceof ApiProblem) || e.status !== 429 || tries === 8) throw e
      await new Promise((r) => setTimeout(r, 10_000))
    }
  }
}
/**
 * Everything an export holds. The workspace lists only current versions and the top of Trash, so
 * the export asks the server for the rest: earlier versions and what is inside trashed folders.
 */
export async function exportItems(
  s: Pick<RemoteSession, 'api' | 'scope'> & Partial<Whose>,
): Promise<Item[]> {
  const entries = await s.api.exportList(s.scope)
  return entries.map((e) => {
    const sums = new Map(e.versions.map((r) => [r.id, r.sha256]))
    const x = itemOf(e, e.versions, s)
    const versions = x.versions.map((v) => ({
      ...v,
      src: 'export:' + v.id,
      sha256: sums.get(v.id),
    }))
    return { ...x, versions }
  })
}

export type LinkInfo = {
  kind: 'review' | 'public'
  mode: 'pinned' | 'latest' | 'approved'
  name: string
  comments: boolean
  limited?: boolean
  spent?: boolean
  answers?: true
  answered?: VisitorAnswer
  /** A public page's own words. */
  title?: string
  description?: string
  alt?: string
  expiresAt?: string
  version: { id: string; bytes: number; mediaType: string; createdAt: string; about?: About }
}
/** Where anyone can open a published file or collection: a plain page the server makes. */
export const publicAddress = (token: string, embed = false) =>
  `${configuredApi || location.origin}/${embed ? 'embed' : 'p'}/${token}`

/** Give a link's password. The server remembers it in a cookie for that link only. A link with
 * several files is `delivery/` and its token. */
export async function unlockLink(token: string, password: string) {
  const path = token.split('/').map(encodeURIComponent).join('/')
  const r = await fetch(`${configuredApi}/v1/links/${path}/unlock`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  })
  if (!r.ok) throw await linkProblem(r)
}
/** What a visitor sends: approve the version shown, or ask for changes. */
export type NewAnswer = { id: string; answer: VisitorAnswer['answer']; name: string; note?: string }
export type SendAnswer = (a: NewAnswer) => Promise<unknown>
async function sendAnswer(path: string, body: object) {
  const r = await fetch(`${configuredApi}/v1/links/${path}/answers`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(ANSWER_MS),
  }).catch(() => {
    throw unanswered()
  })
  if (r.ok) return (await r.json()) as VisitorAnswer
  throw await linkProblem(r)
}
/** Answer a review link about the version it was opened with. */
export async function answerLink(token: string, versionId: string, answer: NewAnswer) {
  try {
    return await sendAnswer(encodeURIComponent(token), { ...answer, versionId })
  } catch (e) {
    if (e instanceof ApiProblem && linkChanged(e)) linkMoved?.(token)
    throw e
  }
}
/** Answer a link with several files, about exactly the files its page shows. */
export const answerDelivery = (token: string, versionIds: string[], answer: NewAnswer) =>
  sendAnswer('delivery/' + encodeURIComponent(token), { ...answer, versionIds })
/** A review link or public page as a recipient sees it: one version, no owner details. */
export async function loadLink(token: string): Promise<Item> {
  const r = await visit(encodeURIComponent(token))
  if (!r.ok) throw await linkProblem(r)
  const l = (await r.json()) as LinkInfo
  const src = `link:${token}/${l.version.id}`
  sizes.set(src, l.version.bytes)
  const date = Date.parse(l.version.createdAt)
  return {
    id: 'link-' + token,
    space: 'personal',
    parent: null,
    name: l.name,
    date,
    versions: [
      {
        id: l.version.id,
        src,
        mime: l.version.mediaType,
        size: l.version.bytes,
        date,
        by: '',
        // What the picture shows on this page stands in for the version's own description.
        about: l.alt ? { ...l.version.about, description: l.alt } : l.version.about,
      },
    ],
    ...(l.title ? { pageTitle: l.title } : {}),
    ...(l.description ? { pageDescription: l.description } : {}),
    ...(l.limited ? { limited: true } : {}),
    ...(l.spent ? { spent: true } : {}),
    ...(l.answers ? { asks: l.answered ? { answered: l.answered } : {} } : {}),
    // A fixed-version review link with comments: the reviewer's panel works on this item.
    ...(l.kind === 'review' && l.mode === 'pinned' && l.comments && l.expiresAt
      ? {
          link: token,
          reviewMode: 'pinned' as const,
          reviewVersion: l.version.id,
          reviewRoom: 'room-' + token,
          expires: Date.parse(l.expiresAt),
        }
      : {}),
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

/** Whose files these are: in a team, each version says who added it. */
type Whose = Pick<RemoteSession, 'space' | 'me'>
const authorIn = (s: Partial<Whose> | undefined, a?: Author) =>
  s?.space !== 'cetech' || a?.id === s.me ? 'You' : a?.name || 'Someone'

export function versionOf(e: Entry, whose?: Partial<Whose>): Version | undefined {
  if (e.kind !== 'file' || !e.versionId) return
  const src = fileSrc(e.id, e.versionId)
  sizes.set(src, e.bytes ?? 0)
  if (e.media) media.set(src, e.media)
  return {
    id: e.versionId,
    src,
    mime: e.mediaType || 'application/octet-stream',
    size: e.bytes ?? 0,
    date: Date.parse(e.updatedAt),
    by: authorIn(whose, e.versionBy),
    ...heldBy(e.safety),
  }
}

const heldBy = (s?: Safety): Pick<Version, 'held'> =>
  s === 'pending' ? { held: 'checking' } : s === 'blocked' ? { held: 'blocked' } : {}

export function itemOf(e: Entry, history?: Revision[], whose?: Partial<Whose>): Item {
  const space = whose?.space ?? 'personal'
  const current = versionOf(e, whose)
  const versions: Version[] = history?.length
    ? [...history]
        .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
        .map((r) => {
          const src = fileSrc(e.id, r.id)
          sizes.set(src, r.bytes)
          return {
            id: r.id,
            n: r.number,
            src,
            mime: r.mediaType,
            size: r.bytes,
            date: Date.parse(r.createdAt),
            by: authorIn(whose, r.addedBy),
            about: r.about,
            // The history may have been read before the check ended; the entry is newer.
            ...heldBy(r.id === e.versionId ? e.safety : r.safety),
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
    space,
    ...(space === 'cetech' ? { addedBy: authorIn(whose, e.addedBy) } : {}),
    ...(space === 'cetech' && e.responsible ? { keeper: authorIn(whose, e.responsible) } : {}),
    parent: e.parentId,
    name: e.name,
    folder: e.kind === 'folder' || undefined,
    color: e.color,
    date: Date.parse(e.updatedAt),
    versions,
    star: e.starred || undefined,
    tags: e.tags?.length ? e.tags : undefined,
    trash: e.trashedAt ? Date.parse(e.trashedAt) : undefined,
    ...(e.deletesAt ? { deletes: Date.parse(e.deletesAt) } : {}),
    ...(e.takenDown ? { takenDown: e.takenDown } : {}),
    ...(e.kept ? { kept: e.kept.until ? Date.parse(e.kept.until) : ('open' as const) } : {}),
    ...(e.sensitive ? { sensitive: e.sensitive } : {}),
    ...(e.department ? { department: true } : {}),
    ...(space === 'cetech' && e.actions ? { edit: e.actions.includes('manage') } : {}),
    ...(e.deliveries ? { sent: e.deliveries } : {}),
    ...(e.clientLogos ? { logos: e.clientLogos } : {}),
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
    ...(e.reviewRooms?.length
      ? {
          reviewRooms: Object.fromEntries(
            e.reviewRooms.map((r) => ['room-' + r.token, r.versionId]),
          ),
        }
      : {}),
    ...(e.handoffs?.length
      ? {
          apps: e.handoffs.map((h) => h.id),
          appUses: e.handoffs.map((h) => ({
            id: h.id,
            entry: h.id,
            app: h.appName,
            target: h.note || 'No note',
            purpose: 'Can download',
            revision: h.versionNumber,
            versionId: h.versionId,
            expires: Date.parse(h.expiresAt),
            live: true as const,
            ...(h.records ? { records: h.records } : {}),
          })),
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
  const { id: access, fileId, role } = x.access
  return {
    id: sharedId + access,
    space: 'personal',
    parent: null,
    name: x.name,
    folder: x.kind === 'folder' || undefined,
    date: Date.parse(x.sharedAt),
    from: x.sharedBy,
    share: { access, item: fileId, role, ...(x.revision ? { revision: x.revision } : {}) },
    versions: sharedVersion(access, fileId, role, { ...x, by: x.sharedBy, date: x.sharedAt }),
  }
}
/** The one version of a shared file its recipient sees; none for a folder. */
function sharedVersion(
  access: string,
  itemId: string,
  role: Access['role'],
  x: Pick<SharedItem, 'versionId' | 'bytes' | 'mediaType' | 'about'> & {
    by: string
    date: string
    safety?: Safety
  },
): Item['versions'] {
  if (!x.versionId) return []
  const src = sharedSrc(access, itemId, x.versionId, role)
  sizes.set(src, x.bytes ?? 0)
  return [
    {
      id: x.versionId,
      src,
      mime: x.mediaType ?? '',
      size: x.bytes ?? 0,
      date: Date.parse(x.date),
      by: x.by,
      about: x.about,
      ...heldBy(x.safety),
    },
  ]
}
/** Something inside a folder shared with me, as the pages show it. */
export function sharedEntryOf(root: Item, e: SharedEntry): Item {
  const { access, item, role } = root.share!
  return {
    id: e.id,
    space: 'personal',
    parent: e.parentId === item ? root.id : e.parentId,
    name: e.name,
    folder: e.kind === 'folder' || undefined,
    date: Date.parse(e.updatedAt),
    from: root.from,
    share: { access, item: e.id, role, revision: e.revision },
    versions: sharedVersion(access, e.id, role, {
      ...e,
      by: e.by ?? root.from ?? '',
      date: e.updatedAt,
    }),
  }
}

/** Files shared with me, or undefined when the list could not be read just now. */
const sharedNow = (s: RemoteSession) =>
  s.api.shared().catch((e) => {
    const refused = e instanceof ApiProblem && !noAnswer(e) && e.status < 500 && e.status !== 429
    return refused ? ([] as SharedItem[]) : undefined
  })
/** The shared files this device saw last, to keep showing them while their list can't be read. */
async function sharedBefore(s: RemoteSession) {
  const last = await snapshot()
  return last?.scope === s.scope ? last.items.filter((x) => x.id.startsWith(sharedId)) : []
}

/**
 * Everything the workspace shows: live entries, trashed roots and files shared with me. `kept` is
 * called when an offline copy has been brought up to date afterwards.
 */
export async function loadWorkspace(
  s: RemoteSession,
  history: Map<string, Revision[]>,
  kept?: () => void,
  /**
   * Called once with the files that can be shown before the rest of the workspace has arrived:
   * the first page of the list and the top folder. `more`: there are files that are not in it.
   */
  early?: (some: { items: Item[]; entries: Map<string, Entry> }, more: boolean) => void,
  /**
   * What the open page needs besides: everything in Trash, and the answered comments of one file.
   * Both grow for years, so otherwise only the start of Trash and the open comments are read.
   */
  { allTrash = true, file }: { allTrash?: boolean; file?: string } = {},
) {
  let whole = false
  let moreTrash = false
  const showSome =
    early &&
    ((some: Entry[], more: boolean) => {
      if (!some.length) return
      const show = (list: Entry[]) => {
        if (whole) return
        const found = new Map(list.map((e) => [e.id, e]))
        early(
          { items: [...found.values()].map((e) => itemOf(e, undefined, s)), entries: found },
          more,
        )
      }
      if (!more) show(some)
      else
        s.api.list(s.scope, { view: 'private' }, (top) => show([...top, ...some])).catch(() => {})
    })
  const [live, trashed, shared, cols, reqs, notes, onFile, log] = await Promise.all([
    s.api.list(s.scope, { view: 'all' }, showSome),
    s.api.list(s.scope, { view: 'trash' }, (_, more) => {
      moreTrash = more && !allTrash
      return allTrash
    }),
    // Files other people shared belong to the person, so a team's workspace doesn't list them.
    s.space === 'personal' ? sharedNow(s) : [],
    s.api.collections(s.scope),
    s.api.requests(s.scope),
    s.api.threads(s.scope).catch(() => [] as ServerThread[]),
    file ? s.api.threads(s.scope, file).catch(() => [] as ServerThread[]) : [],
    s.api.activity(s.scope).catch(() => undefined),
  ])
  whole = true
  const collections: Collection[] = cols.map((c) => ({
    id: c.id,
    space: s.space,
    updatedAt: Date.parse(c.updatedAt),
    ...(c.takenDown ? { takenDown: c.takenDown } : {}),
    ...(c.draft ? { draft: c.draft } : {}),
    ...(c.published ? { published: { ...c.published, date: Date.parse(c.published.date) } } : {}),
  }))
  const requests: FileRequest[] = reqs.map((r) => ({
    id: r.id,
    space: s.space,
    title: r.title,
    folderId: r.folderId,
    expires: Date.parse(r.expiresAt),
    received: r.received,
    ...(r.takenDown ? { takenDown: r.takenDown } : {}),
    ...(r.notify ? { notify: true } : {}),
    ...(r.token ? { token: r.token } : {}),
  }))
  const entries = new Map<string, Entry>()
  for (const e of [...live, ...trashed]) {
    entries.set(e.id, e)
    // A loaded history that lacks the current version is out of date.
    const h = history.get(e.id)
    if (h && !h.some((r) => r.id === e.versionId)) history.delete(e.id)
  }
  const received = shared
    ? shared.filter((x) => x.access.state === 'active').map(sharedItemOf)
    : await sharedBefore(s)
  const listed = [...[...entries.values()].map((e) => itemOf(e, history.get(e.id), s)), ...received]
  // Copies on this device are of the person's own files only: a team's stay with the team.
  const items = s.space === 'personal' ? await applyPins(s, listed, kept) : listed
  const threads = [...notes.filter((t) => !onFile.some((x) => x.id === t.id)), ...onFile].map((t) =>
    threadOf(t, t.itemId!, s.space),
  )
  const events = log?.map((a) => activityOf(a, s.space))
  return { items, entries, collections, requests, threads, events, moreTrash }
}

/** Every comment on one file, the answered ones too. */
export const fileThreads = async (s: RemoteSession, itemId: string) =>
  (await s.api.threads(s.scope, itemId)).map((t) => threadOf(t, itemId, s.space))

const staffNoun: Record<string, string> = {
  workspace: 'DonLoft suspended this workspace',
  collection: 'DonLoft blocked collection ',
  request: 'DonLoft blocked file request ',
  delivery: 'DonLoft blocked the link to ',
  client: 'DonLoft blocked the client page for ',
}
/** One line of the workspace history, in the words the Activity page shows. */
export function activityOf(a: ServerActivity, space: Space = 'personal'): Activity {
  const name = a.itemName ?? 'an item'
  const quoted = '“' + name + '”'
  const who = a.by === 'you' ? '' : a.by === 'guest' ? 'Someone ' : a.by + ' '
  const verb = (text: string) => (who ? who + text : text[0]!.toUpperCase() + text.slice(1))
  const lines: Record<string, string> = {
    'folder.created': verb('created folder ' + name),
    'file.uploaded': verb('uploaded ' + name),
    'file.updated': verb('uploaded a new version of ' + name),
    'file.copied': verb('made a copy: ' + name),
    'item.renamed': verb('renamed ' + (a.detail.from ?? 'an item') + ' to ' + name),
    'item.moved': verb('moved ' + name),
    'item.labelled': verb('marked ' + name + ' as sensitive'),
    'item.unlabelled': verb('took the sensitive mark off ' + name),
    'item.trashed': verb('moved ' + name + ' to Trash'),
    'item.restored': verb('restored ' + name),
    'item.purged': verb('deleted ' + name + ' forever'),
    'version.restored': verb('restored an earlier version of ' + name),
    'versions.removed':
      a.by === 'guest'
        ? 'Earlier versions of ' + name + ' passed this workspace’s limit and were deleted'
        : verb('deleted earlier versions of ' + name),
    'cleanup.rule': verb(
      a.detail.off
        ? 'ended the limit on earlier versions'
        : 'limited how long earlier versions stay',
    ),
    'version.described': verb('updated the source and description of ' + name),
    'access.granted': verb('shared ' + name),
    'access.removed': verb('removed access to ' + name),
    'access.left': verb('gave up access to ' + name),
    'invite.created': verb('created an invitation link for ' + name),
    'invite.claimed': verb('accepted an invitation to ' + name),
    'review.created': verb('created a review link for ' + name),
    'review.ended': verb('ended the review link for ' + name),
    'review.approved': 'A client approved version ' + a.detail.version + ' of ' + name,
    'review.changes': 'A client asked for changes to version ' + a.detail.version + ' of ' + name,
    'page.published': verb('published ' + name),
    'page.withdrawn': verb('withdrew the public page of ' + name),
    'collection.published': verb('published collection ' + quoted),
    'collection.withdrawn': verb('withdrew collection ' + quoted),
    'request.created': verb('created file request ' + quoted),
    'request.closed': verb('closed file request ' + quoted),
    'request.received':
      'Received ' + name + (a.detail.title ? ' through “' + a.detail.title + '”' : ''),
    'delivery.sent': verb('sent ' + quoted + ' as a link'),
    'delivery.ended': verb('ended the link to ' + quoted),
    'delivery.approved': 'A client approved ' + quoted,
    'delivery.changes': 'A client asked for changes to ' + quoted,
    'client.opened': verb('made a client page for ' + quoted),
    'client.ended': verb('withdrew the client page for ' + quoted),
    'handoff.created': verb('gave ' + name + ' to ' + (a.detail.app ?? 'an app')),
    'handoff.ended': verb('stopped ' + (a.detail.app ?? 'an app') + ' from downloading ' + name),
    'export.started': verb('started copying this workspace to another storage'),
    'export.finished': verb('finished copying this workspace to another storage'),
    'staff.blocked':
      (staffNoun[String(a.detail.kind)] ?? 'DonLoft blocked ' + name) +
      (['collection', 'request', 'delivery', 'client'].includes(String(a.detail.kind))
        ? quoted
        : '') +
      '. ' +
      (a.detail.message ?? ''),
    'staff.unblocked':
      a.detail.kind === 'workspace'
        ? 'DonLoft ended the suspension of this workspace'
        : 'DonLoft unblocked ' + name,
    'comment.added': 'A reviewer commented on ' + name,
    'team.created': verb('opened the ' + name + ' workspace'),
    'team.settings': verb('changed the workspace rules'),
    'department.created': verb('made ' + name + ' a department'),
    'department.changed': verb('changed who can open the department ' + name),
    'department.opened': verb('opened ' + name + ' to the whole team'),
    'member.joined': name + ' joined the workspace',
    'member.left':
      a.by === 'guest' || a.by === name
        ? name + ' left the workspace'
        : verb('removed ' + name + ' from the workspace'),
    'member.handover': verb(
      'gave what ' + name + ' looked after to ' + (a.detail.to ?? 'someone else'),
    ),
    'member.changed': verb(
      'gave ' + name + (a.detail.access === 'editor' ? ' editing' : ' viewing') + ' access',
    ),
  }
  return {
    space,
    message: lines[a.action] ?? verb('changed ' + name),
    date: Date.parse(a.at),
    ...(a.itemId ? { fileId: a.itemId } : {}),
    // Old versions cleaned up by a limit the workspace set itself are nobody's news.
    ...(a.by !== 'you' && a.action !== 'versions.removed' ? { others: true } : {}),
  }
}

// Offline: the files a person pinned on this device (file ID → the content kept for it), and a
// snapshot of the last file list, so the workspace opens read-only without a connection.
const PINS_KEY = 'donloft.offline'
/** The content kept for a file. `version` describes it, for when the file has moved on since. */
type Pin = { src: string; version?: Version }
type Pins = Record<string, Pin>
function readPins(): Pins {
  try {
    const p = JSON.parse(localStorage.getItem(PINS_KEY) || '{}')
    if (!p || typeof p !== 'object') return {}
    // Earlier releases stored the content name alone.
    return Object.fromEntries(
      Object.entries(p as Record<string, string | Pin>).map(([id, v]) => [
        id,
        typeof v === 'string' ? { src: v } : v,
      ]),
    )
  } catch {
    return {}
  }
}
const writePins = (p: Pins) => localStorage.setItem(PINS_KEY, JSON.stringify(p))
if (connected && typeof window !== 'undefined')
  setPinned(Object.values(readPins()).map((p) => p.src))

const newest = (x: Item) => latest(x)
const sharedId = 'shared-'

/** Mark as offline only the files whose current version has its copy on this device. */
export function markKept(items: Item[], pins = readPins()): Item[] {
  return items.map((x) => {
    const src = newest(x)?.src
    const kept = !!src && pins[x.id]?.src === src && hasOffline(src)
    return !!x.offline === kept ? x : { ...x, offline: kept || undefined }
  })
}

/** Only a person's own files stay on a device. Earlier releases also kept shared ones. */
async function dropSharedCopies() {
  const pins = readPins()
  const old = Object.keys(pins).filter((id) => id.startsWith(sharedId))
  if (!old.length) return
  const drops = old.map((id) => dropOffline(pins[id]!.src))
  for (const id of old) delete pins[id]
  writePins(pins)
  await Promise.allSettled(drops)
}

/** Keep (or stop keeping) a copy of a file's current version on this device. */
export async function pinOffline(x: Item, on: boolean) {
  if (on && x.from) throw Error('Only your own files can be kept offline.')
  if (on && x.sensitive) throw Error('Sensitive files can’t be kept offline.')
  const stay = current?.stay ?? deviceStay()
  const v = newest(x)
  if (on) {
    if (!v) throw Error('Nothing to keep offline yet.')
    await keepOffline(v.src, stay)
  }
  // Read after the download: other files may have been pinned, or the person may have signed out.
  assertStay(stay)
  const pins = readPins()
  const old = pins[x.id]
  if (on) pins[x.id] = { src: v!.src, version: v }
  else delete pins[x.id]
  writePins(pins)
  if (old && old.src !== pins[x.id]?.src) await dropOffline(old.src).catch(() => {})
}

// New versions of pinned files are copied one at a time, in the order they were seen.
let refreshing: Promise<void> = Promise.resolve()
/** Replace a pinned file's copy with its newer version. The old copy stays until that worked. */
async function refreshPin(x: Item, stay: string) {
  const v = newest(x)!
  const before = readPins()[x.id]
  if (!before || (before.src === v.src && hasOffline(v.src))) return
  await keepOffline(v.src, stay)
  assertStay(stay)
  const pins = readPins()
  const now = pins[x.id]
  if (now?.src !== before.src) {
    // Unpinned, or pinned again, while the copy was downloading.
    if (now?.src !== v.src) await dropOffline(v.src)
    return
  }
  pins[x.id] = { src: v.src, version: v }
  writePins(pins)
  if (before.src !== v.src) await dropOffline(before.src)
}

/**
 * After a load: drop the copies of files that are gone, mark the rest, and fetch copies that are
 * missing or whose file has a newer version. `kept` is called as each of those is ready.
 */
async function applyPins(s: RemoteSession, items: Item[], kept?: () => void): Promise<Item[]> {
  await dropSharedCopies()
  await verifyKept().catch(() => {})
  if (deviceStay() !== s.stay) return items
  const pins = readPins()
  const live = new Map(items.map((x) => [x.id, x]))
  let changed = false
  for (const [id, pin] of Object.entries(pins)) {
    const x = live.get(id)
    if (!x || x.trash || x.sensitive) {
      dropOffline(pin.src).catch(() => {})
      delete pins[id]
      changed = true
      continue
    }
    const v = newest(x)
    if (v && (v.src !== pin.src || !hasOffline(v.src)))
      refreshing = refreshing
        .then(() => refreshPin(x, s.stay))
        .then(kept)
        .catch(() => {})
  }
  if (changed) writePins(pins)
  return markKept(items, pins)
}

type Snapshot = { name: string; scope: string; items: Item[]; at: number }
/** Keep the person's own file list for opening without a connection. Never a team's. */
export async function rememberWorkspace(s: RemoteSession, items: Item[]) {
  if (s.space !== 'personal') return
  await saveSnapshot(
    { name: s.name, scope: s.scope, items, at: Date.now() } satisfies Snapshot,
    s.stay,
  )
}
/**
 * Whether a failed sign-in or load may open this device's last file list read-only.
 * Only when the server could not be reached at all (no answer, or a gateway error), and, when the
 * signed-in account is known, only that account's own list. A refusal (signed out, no storage,
 * forbidden) never opens a saved list: it may belong to someone who used this browser before.
 */
export function mayOpenSnapshot(
  error: unknown,
  snapshot: { scope: string } | undefined,
  session?: { scope: string } | null,
) {
  if (!snapshot) return false
  if (error instanceof ApiProblem && ![0, 502, 503, 504].includes(error.status)) return false
  if (session && session.scope !== snapshot.scope) return false
  return true
}

async function snapshot(): Promise<Snapshot | undefined> {
  const s = (await readSnapshot().catch(() => undefined)) as Snapshot | undefined
  return s && Array.isArray(s.items) ? s : undefined
}
/**
 * The last file list this device saw, for opening without a connection. A pinned file whose newer
 * version never reached this device is listed as the older version that did, with its own date.
 */
export async function lastWorkspace(): Promise<Snapshot | undefined> {
  const s = await snapshot()
  if (!s) return
  await dropSharedCopies()
  await verifyKept().catch(() => {})
  const pins = readPins()
  const items = s.items.map((x) => {
    const pin = pins[x.id]
    if (!pin?.version || pin.src === newest(x)?.src || !hasOffline(pin.src)) return x
    return { ...x, date: pin.version.date, versions: [pin.version] }
  })
  return { ...s, items: markKept(items, pins) }
}
export async function forgetWorkspace() {
  current = null
  cache.clear()
  media.clear()
  plain.clear()
  cached = 0
  try {
    localStorage.removeItem(PINS_KEY)
  } catch {}
  await forgetDevice().catch(() => {})
}

/** A comment thread as the workspace's review panel holds it. */
function threadOf(t: ServerThread, itemId: string, space: Space = 'personal'): Thread {
  return {
    id: t.id,
    itemId,
    space,
    versionId: t.versionId,
    ...(t.room ? { room: 'room-' + t.room } : {}),
    ...(t.anchor ? { anchor: t.anchor } : {}),
    resolved: t.resolved,
    messages: t.messages.map((m) => ({
      id: m.id,
      author: m.author === 'owner' ? 'Owner' : 'Reviewer',
      text: m.text,
      created: Date.parse(m.createdAt),
    })),
  }
}

type NoteOp =
  | {
      kind: 'thread'
      id: string
      messageId: string
      itemId: string
      versionId: string
      text: string
      shared: boolean
      anchor?: Anchor
    }
  | { kind: 'reply'; thread: string; id: string; text: string }
  | { kind: 'threadStatus'; thread: string; resolved: boolean }

/** New threads, new replies and status changes between two copies of the review threads. */
export function planNotes(prev: Thread[], next: Thread[]): NoteOp[] {
  const ops: NoteOp[] = []
  const was = new Map(prev.map((t) => [t.id, t]))
  for (const t of next) {
    const p = was.get(t.id)
    if (!p) {
      const [first, ...rest] = t.messages
      if (!first) continue
      ops.push({
        kind: 'thread',
        id: t.id,
        messageId: first.id,
        itemId: t.itemId,
        versionId: t.versionId,
        text: first.text,
        shared: !!t.room,
        ...(t.anchor ? { anchor: t.anchor } : {}),
      })
      for (const m of rest) ops.push({ kind: 'reply', thread: t.id, id: m.id, text: m.text })
      if (t.resolved) ops.push({ kind: 'threadStatus', thread: t.id, resolved: true })
      continue
    }
    const known = new Set(p.messages.map((m) => m.id))
    for (const m of t.messages)
      if (!known.has(m.id)) ops.push({ kind: 'reply', thread: t.id, id: m.id, text: m.text })
    if (p.resolved !== t.resolved)
      ops.push({ kind: 'threadStatus', thread: t.id, resolved: t.resolved })
  }
  return ops
}

/** Threads on a review link, as its reviewer sees them. */
export async function loadReviewThreads(token: string, itemId: string): Promise<Thread[]> {
  const r = await fetch(`${configuredApi}/v1/links/${encodeURIComponent(token)}/threads`, {
    credentials: 'include',
  })
  if (r.status === 404) return []
  if (!r.ok) throw new ApiProblem(r.status, 'threads_unavailable', 'Could not load comments.')
  const { items } = (await r.json()) as { items: ServerThread[] }
  return items.map((t) => ({ ...threadOf(t, itemId), room: 'room-' + token }))
}

/** Send a reviewer's new thread or reply through the link. */
export async function sendReviewNotes(token: string, ops: NoteOp[]) {
  const base = `${configuredApi}/v1/links/${encodeURIComponent(token)}/threads`
  for (const op of ops) {
    const [url, body] =
      op.kind === 'thread'
        ? [
            base,
            {
              id: op.id,
              messageId: op.messageId,
              text: op.text,
              ...(op.anchor ? { anchor: op.anchor } : {}),
            },
          ]
        : op.kind === 'reply'
          ? [`${base}/${op.thread}/messages`, { id: op.id, text: op.text }]
          : [undefined, undefined]
    if (!url) continue
    const r = await fetch(url, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (!r.ok) {
      const p = (await r.json().catch(() => ({}))) as { message?: string }
      throw new ApiProblem(r.status, 'comment_failed', p.message ?? 'Could not save your comment.')
    }
  }
}

export type Op =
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
  | { kind: 'endHandoff'; id: string; handoff: string }
  | { kind: 'collection'; id: string; draft: Edition | null; published: Edition | null }
  | { kind: 'dropCollection'; id: string }
  | {
      kind: 'request'
      id: string
      title: string
      folder: string
      expires: number
      open: boolean
      notify: boolean
    }
  | { kind: 'dropRequest'; id: string }
  | NoteOp

type Edition = {
  title: string
  description: string
  pins: { itemId: string; versionId: string; name: string }[]
}
const edition = (e?: Edition) =>
  e ? { title: e.title, description: e.description, pins: e.pins.map((p) => ({ ...p })) } : null

/** Collections and file requests that changed, as server commands (after the item commands). */
export function planExtras(
  prev: { collections?: Collection[]; requests?: FileRequest[]; threads?: Thread[] },
  next: { collections?: Collection[]; requests?: FileRequest[]; threads?: Thread[] },
): Op[] {
  const ops: Op[] = []
  const pc = new Map((prev.collections ?? []).map((c) => [c.id, c]))
  const nc = new Map((next.collections ?? []).map((c) => [c.id, c]))
  for (const c of nc.values()) {
    const was = pc.get(c.id)
    const draft = edition(c.draft),
      published = edition(c.published)
    if (!was || !same(draft, edition(was.draft)) || !same(published, edition(was.published)))
      ops.push({ kind: 'collection', id: c.id, draft, published })
  }
  for (const c of pc.values()) if (!nc.has(c.id)) ops.push({ kind: 'dropCollection', id: c.id })
  const pr = new Map((prev.requests ?? []).map((r) => [r.id, r]))
  const nr = new Map((next.requests ?? []).map((r) => [r.id, r]))
  for (const r of nr.values()) {
    const was = pr.get(r.id)
    if (
      !was ||
      was.title !== r.title ||
      was.folderId !== r.folderId ||
      was.expires !== r.expires ||
      !!was.notify !== !!r.notify ||
      !!was.token !== !!r.token
    )
      ops.push({
        kind: 'request',
        id: r.id,
        title: r.title,
        folder: r.folderId,
        expires: r.expires,
        open: !!r.token,
        notify: !!r.notify,
      })
  }
  for (const r of pr.values()) if (!nr.has(r.id)) ops.push({ kind: 'dropRequest', id: r.id })
  ops.push(...planNotes(prev.threads ?? [], next.threads ?? []))
  return ops
}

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
  // Follows the review links on the server.
  'reviewRooms',
  // Trash clears these locally; the server never stored them on a trashed item.
  'grants',
  'apps',
  'appUses',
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
    // Handoffs are made on the server (components/AppsPage.tsx). Only ending one is planned here.
    const uses = new Set(x.appUses?.map((u) => u.id))
    if (x.appUses?.some((u) => !was.appUses?.some((w) => w.id === u.id)))
      return 'This feature is not available on the server yet.'
    if (!x.trash)
      for (const u of was.appUses ?? [])
        if (!uses.has(u.id)) later.push({ kind: 'endHandoff', id: x.id, handoff: u.id })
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

/** IDs made in this browser → the server's, for whoever still holds the old one, such as an open page. */
const saved = new Map<string, string>()
export const savedId = (id: string) => saved.get(id) ?? id

/** Run planned commands in order. Folder IDs made in this browser are swapped for the server's. */
export async function run(s: RemoteSession, entries: Map<string, Entry>, ops: Op[]) {
  const real = (id: string | null) => (id ? savedId(id) : null)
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
        saved.set(op.id, e.id)
        if (op.color) await s.api.marks(s.scope, e.id, { color: op.color })
        break
      }
      case 'copy': {
        const e = keep(await s.api.copy(s.scope, real(op.source)!, real(op.parent), op.name))
        saved.set(op.id, e.id)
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
        // Asked for again: this browser's list may miss an app that got the file elsewhere.
        const now = await s.api.item(s.scope, fileId)
        for (const h of now.handoffs ?? []) await s.api.endHandoff(s.scope, h.id)
        if (now.deliveries) await s.api.leaveSentLinks(s.scope, fileId)
        break
      }
      case 'endHandoff':
        await s.api.endHandoff(s.scope, op.handoff)
        break
      case 'collection': {
        const fix = (e: Edition | null) =>
          e && { ...e, pins: e.pins.map((p) => ({ ...p, itemId: real(p.itemId)! })) }
        await s.api.saveCollection(s.scope, op.id, {
          draft: fix(op.draft),
          published: fix(op.published),
        })
        break
      }
      case 'dropCollection':
        await s.api.deleteCollection(s.scope, op.id)
        break
      case 'request':
        await s.api.saveRequest(s.scope, op.id, {
          title: op.title,
          folderId: real(op.folder)!,
          expiresAt: new Date(op.expires).toISOString(),
          open: op.open,
          notify: op.notify,
        })
        break
      case 'dropRequest':
        await s.api.deleteRequest(s.scope, op.id)
        break
      case 'thread':
        await s.api.startThread(s.scope, {
          id: op.id,
          messageId: op.messageId,
          itemId: real(op.itemId)!,
          versionId: op.versionId,
          text: op.text,
          shared: op.shared,
          ...(op.anchor
            ? {
                anchor: {
                  page: op.anchor.page,
                  x: op.anchor.x,
                  y: op.anchor.y,
                  width: op.anchor.width,
                  height: op.anchor.height,
                },
              }
            : {}),
        })
        break
      case 'reply':
        await s.api.replyThread(s.scope, op.thread, op.id, op.text)
        break
      case 'threadStatus':
        await s.api.resolveThread(s.scope, op.thread, op.resolved)
        break
      case 'version':
        await s.api.restoreVersion(s.scope, entry(op.id), op.versionId)
        break
    }
  }
}
