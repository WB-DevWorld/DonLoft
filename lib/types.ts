export type Space = 'personal' | 'cetech'
export type Version = {
  id: string
  src: string
  mime: string
  size: number
  date: number
  by: string
  /** The server's number for it, which stays when earlier versions are removed. */
  n?: number
  /** The server's checksum of the contents, where it has one. */
  sha256?: string
  /** It cannot be opened or shared: still being checked for viruses, or refused by that check. */
  held?: 'checking' | 'blocked'
  /** Where it came from and what it shows, in the owner's words. */
  about?: import('./about').About
}
export type Grant = { email: string; role: 'Viewer' | 'Editor' }
export type ReviewMode = 'pinned' | 'latest' | 'approved'
export type AppUse = {
  id: string
  entry: string
  app: string
  target: string
  purpose: string
  revision: number
  versionId: string
  expires: number
  /** From the server: a real app's access, whether or not that version is loaded here. */
  live?: true
  /** The app's own records that use the file. */
  records?: import('./api').UsedFor[]
}
type ShareRole = import('./api').ShareRole
export type Item = {
  id: string
  space: Space
  parent: string | null
  name: string
  folder?: boolean
  color?: string
  date: number
  versions: Version[]
  star?: boolean
  offline?: boolean
  trash?: number
  /** In Trash: when the server deletes it for good. */
  deletes?: number
  /** The file must be kept until this time, or until further notice. It cannot be deleted for good. */
  kept?: number | 'open'
  /** Marked as an identity, money or legal document, itself or by a folder above it. */
  sensitive?: import('./sensitive').Sensitive
  /** In a team: a folder that only some members can open. */
  department?: boolean
  /** In a team: whether this person may change it. A department can give more or less than the workspace. */
  edit?: boolean
  grants?: Grant[]
  link?: string
  reviewRoom?: string
  /** From the server: every open discussion on a review link, and the version it is about. */
  reviewRooms?: Record<string, string>
  /** Seen on a public page: the title and description its owner gave it. */
  pageTitle?: string
  pageDescription?: string
  /** Seen through a link with a download limit: read the contents only when asked to. */
  limited?: boolean
  /** A review link whose downloads are used up, open only for an answer. */
  spent?: boolean
  /** A review link that asks for an answer, and the last one about this version. */
  asks?: { answered?: { answer: 'approved' | 'changes'; name: string; createdAt: string } }
  reviewMode?: ReviewMode
  reviewVersion?: string
  reviewName?: string
  reviewPublication?: string
  reviewLabel?: string
  expires?: number
  publicId?: string
  publishedVersion?: string
  publishedName?: string
  from?: string
  /** Shared with me: the access, the item it belongs to there, and what I may do with it. */
  share?: { access: string; item: string; role: ShareRole; revision?: number }
  /** In a team workspace: who added it. The team owns it. */
  addedBy?: string
  /** Who looks after it since it was handed over. */
  keeper?: string
  tags?: string[]
  apps?: string[]
  appUses?: AppUse[]
  /** How many links with several files hold it now. */
  sent?: number
  /** How many client pages show it as their logo now. */
  logos?: number
  note?: string
  /** What DonLoft's staff say about blocking it from being shared. */
  takenDown?: import('./api').Blocked
}
export type Activity = {
  space: Space
  message: string
  date: number
  fileId?: string
  /** Someone else did this, so the bell says that there is something new. */
  others?: boolean
}
export type Model = {
  threads?: import('./annotations').Thread[]
  items: Item[]
  events: Activity[]
  collections?: import('./collections').Collection[]
  requests?: import('./requests').FileRequest[]
  views?: import('./views').SavedView[]
}
export type Page =
  | 'Media'
  | 'Collections'
  | 'Requests'
  | 'Developers'
  | 'Team'
  | 'Operations'
  | 'Home'
  | 'Billing'
  | 'Private'
  | 'Shared'
  | 'Public'
  | 'Starred'
  | 'Recent'
  | 'Offline'
  | 'Trash'
  | 'Storage'
  | 'Activity'
  | 'Webhooks'
  | 'Apps'
export const latest = (x: Item) => x.versions.at(-1)
/** The number people see for one version of a file. 0 when it is not there. */
export function versionNumber(x: Pick<Item, 'versions'>, id = x.versions.at(-1)?.id) {
  const at = x.versions.findIndex((v) => v.id === id)
  for (let i = at; i >= 0; i--) {
    const n = x.versions[i]!.n
    // One added here a moment ago counts on from the last the server numbered.
    if (n) return n + at - i
  }
  return at + 1
}
export const bytes = (n: number) =>
  n < 1024
    ? n + ' B'
    : n < 1048576
      ? +(n / 1024).toFixed(1) + ' KB'
      : n < 1073741824
        ? +(n / 1048576).toFixed(1) + ' MB'
        : +(n / 1073741824).toFixed(2) + ' GB'
// Kept, because making one takes far longer than using it and a list shows many dates.
let days: Intl.DateTimeFormat | undefined
export const stamp = (t: number) => {
  days ??= new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
  return Number.isFinite(t) ? days.format(t) : 'Invalid Date'
}
let names: Intl.Collator | undefined
/** The order of two names as people read them: “Page 9” before “Page 10”. */
export const byName = (a: { name: string }, b: { name: string }) =>
  (names ??= new Intl.Collator(undefined, { numeric: true })).compare(a.name, b.name)
export const uid = () => crypto.randomUUID()
