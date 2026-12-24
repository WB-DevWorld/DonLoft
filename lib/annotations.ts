import { liveReview } from './access'
import { uid, type Item, type Space, type Version } from './types'

export type Point = { x: number; y: number }
export type Anchor = Point & { page: number; width: number; height: number }
type Message = { id: string; author: 'Owner' | 'Reviewer'; text: string; created: number }
export type Thread = {
  id: string
  itemId: string
  space: Space
  versionId: string
  room?: string
  anchor?: Anchor
  messages: Message[]
  resolved: boolean
}
type Scope = {
  threads: Thread[]
  reviewer: boolean
  room?: string
  reviewVersion?: string
  /** Other discussions still open, and the version each is about. */
  rooms?: Record<string, string>
}
export type AnnotationAccess = Scope & { commit: (cmd: AnnotationChange) => void }
export type AnnotationChange = { versionId: string } & (
  | { kind: 'post'; text: string; room?: string; anchor?: Anchor }
  | { kind: 'reply'; text: string; threadId: string }
  | { kind: 'status'; resolved: boolean; threadId: string }
)

export const maxComment = 2000

export function visualType(v: Version) {
  const mime = v.mime.split(';')[0].toLowerCase().trim()
  if (mime === 'application/pdf') return 'pdf'
  if (/^image\/(jpeg|png|gif|webp|avif|bmp|apng|x-icon)$/.test(mime)) return 'image'
}

/** A discussion on a review link that has ended can be read but not answered. */
export const isOpen = (scope: Omit<Scope, 'threads'>, t: Thread) =>
  !t.room ||
  (scope.room === t.room && scope.reviewVersion === t.versionId) ||
  scope.rooms?.[t.room] === t.versionId

const clamp = (n: number) => Math.max(0, Math.min(n, 1))
// The rectangle is the artwork itself, measured after fitting, zoom and scroll.
export function relativePoint(
  clientX: number,
  clientY: number,
  bounds: { left: number; top: number; width: number; height: number },
): Point {
  if (!(bounds.width > 0 && bounds.height > 0)) throw Error('The preview is not ready yet.')
  return {
    x: clamp((clientX - bounds.left) / bounds.width),
    y: clamp((clientY - bounds.top) / bounds.height),
  }
}
export function position(page: number, start: Point, end = start): Anchor {
  return {
    page,
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(start.x - end.x),
    height: Math.abs(start.y - end.y),
  }
}

function validAnchor(v: Version, a: Anchor) {
  const { x, y, width, height, page } = a
  const kind = visualType(v)
  return (
    !!kind &&
    Number.isSafeInteger(page) &&
    page >= 1 &&
    (kind === 'pdf' || page === 1) &&
    [x, y, width, height].every((n) => Number.isFinite(n) && n >= 0 && n <= 1) &&
    x + width <= 1 &&
    y + height <= 1 &&
    ((width === 0 && height === 0) || (width > 0 && height > 0))
  )
}

// A room is an opaque discussion ID, independent of the access token. Each new link
// starts a new room, even when its file and immutable revision are unchanged.
export function annotationScope(
  x: Item,
  threads: Thread[],
  token?: string,
  now = Date.now(),
): Scope | undefined {
  if (x.from || x.folder || x.trash || !x.versions.length) return
  const reviewer = token !== undefined
  const room = x.reviewMode === 'pinned' && liveReview(x, now) ? x.reviewRoom : undefined
  if (reviewer && (!room || !token || token !== x.link)) return
  const ids = new Set(x.versions.map((v) => v.id))
  return {
    reviewer,
    room,
    reviewVersion: room ? x.reviewVersion : undefined,
    rooms: reviewer ? undefined : x.reviewRooms,
    threads: threads.filter(
      (t) =>
        t.space === x.space &&
        t.itemId === x.id &&
        ids.has(t.versionId) &&
        (!reviewer || (t.versionId === x.reviewVersion && t.room === room)),
    ),
  }
}

export function applyAnnotation(
  x: Item,
  threads: Thread[],
  cmd: AnnotationChange,
  token?: string,
  now = Date.now(),
): Thread[] {
  const scope = annotationScope(x, threads, token, now)
  const v = x.versions.find((v) => v.id === cmd.versionId)
  if (!v || !scope || (scope.reviewer && scope.reviewVersion !== v.id))
    throw Error('This review is no longer available.')
  const message = (text: string): Message => {
    const value = text.trim()
    if (!value || value.length > maxComment)
      throw Error('Enter a comment of up to 2,000 characters.')
    return { id: uid(), author: scope.reviewer ? 'Reviewer' : 'Owner', text: value, created: now }
  }
  if (cmd.kind === 'post') {
    const { room, anchor } = cmd
    if (
      (scope.reviewer && !room) ||
      (room !== undefined && (!scope.room || scope.room !== room || scope.reviewVersion !== v.id))
    )
      throw Error('The review link changed. Check who can see your comment.')
    if (anchor && !validAnchor(v, anchor)) throw Error('Choose a point or area inside this page.')
    return [
      ...threads,
      {
        id: uid(),
        space: x.space,
        itemId: x.id,
        versionId: v.id,
        room,
        anchor: anchor ? { ...anchor } : undefined,
        messages: [message(cmd.text)],
        resolved: false,
      },
    ]
  }
  const thread = scope.threads.find((t) => t.id === cmd.threadId && t.versionId === v.id)
  if (!thread) throw Error('That thread is unavailable.')
  let change: Partial<Thread>
  if (cmd.kind === 'reply') {
    if (thread.resolved) throw Error('The owner must reopen this thread before you can reply.')
    if (!isOpen(scope, thread)) throw Error('This review has ended.')
    change = { messages: [...thread.messages, message(cmd.text)] }
  } else if (cmd.kind === 'status' && !scope.reviewer && typeof cmd.resolved === 'boolean') {
    change = { resolved: cmd.resolved }
  } else throw Error('Only the owner can change the status.')
  return threads.map((t) => (t === thread ? { ...t, ...change } : t))
}
