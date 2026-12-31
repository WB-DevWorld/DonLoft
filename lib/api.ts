// Client for the DonLoft API (api/ in this repository, contract in docs/06-api.yaml).
// Used by the Server page. The local review workspace keeps working without it.

import type { Sensitive, Sensitivity } from './sensitive'
import type { About } from './about'
import { sha256Stream } from './sha256'

/** An app's record that uses a file, as the app named it. Its address is on the app's website. */
export type UsedFor = { label: string; url?: string }
export type Author = { id: string; name: string }
/** What the server's virus check says about a version (docs/33-file-safety.md). */
export type Safety = 'unscanned' | 'pending' | 'clean' | 'skipped' | 'blocked'
export interface ReviewLink {
  id: string
  token: string
  mode: 'pinned' | 'latest' | 'approved'
  name: string
  comments: boolean
  /** Asks whoever opens it to approve the version or to ask for changes. */
  answers: boolean
  expiresAt: string
  versionId?: string
  /** The owner's own note. */
  label?: string
  hasPassword: boolean
  downloads: number
  maxDownloads?: number
}
/** How one public page is found and shown, and how often it was opened. */
export interface PublicPageSettings {
  token: string
  kind: 'file' | 'gallery'
  title: string | null
  description: string | null
  alt: string | null
  searchable: boolean
  embed: 'off' | 'sites' | 'anywhere'
  sites: string[]
  views: { today: number; last30Days: number; total: number; embedded: number }
  traffic: { bytesToday: number; dailyLimit?: number }
}
export interface ManagedLink extends ReviewLink {
  createdAt: string
  lastDownloadAt?: string
}
/** What a visitor said about one version through a review link. The name is as they typed it. */
export interface VisitorAnswer {
  answer: 'approved' | 'changes'
  name: string
  createdAt: string
}
/** What became of something sent through a link (docs/receipts.md). Never who. */
export interface ReceiptFields {
  sentAt: string
  by: { id: string; name: string }
  state: 'live' | 'ended' | 'expired'
  expiresAt: string
  endedAt?: string
  asksForApproval: boolean
  /** Without `count`, the link is older than the counting. */
  opened: { count?: number; firstAt?: string; lastAt?: string }
  downloaded: { count: number; firstAt?: string; lastAt?: string }
}
export interface LinkReceipt extends ReceiptFields {
  linkId: string
  name: string
  label?: string
  mode: ReviewLink['mode']
  version?: { id: string; number: number; sha256: string }
  answers: ClientAnswer[]
}
export interface DeliveryReceipt extends ReceiptFields {
  deliveryId: string
  title: string
  files: {
    itemId: string
    versionId: string
    versionNumber: number
    sha256: string
    name: string
    folder: string
    bytes: number
    mediaType: string
  }[]
  answers: (VisitorAnswer & {
    id: string
    note?: string
    files: { itemId: string; versionId: string; sha256: string; name: string }[]
  })[]
}
/** A link with several files, as its workspace sees it in a list. */
export interface SentDelivery {
  id: string
  title: string
  expiresAt: string
}
/** One private page for one client (docs/client-pages.md). */
export interface ClientPageInfo {
  id: string
  token: string
  name: string
  sender: string
  message?: string
  createdAt: string
  expiresAt: string
  hasPassword: boolean
  logo?: { itemId: string; versionId: string }
  /** It is set, but the client does not see it now. */
  logoHidden?: true
  items: {
    kind: 'delivery' | 'request'
    id: string
    title: string
    expiresAt: string
    /** The client sees only what is live. */
    live: boolean
  }[]
  takenDown?: Blocked
}
interface ClientPageBody {
  name: string
  sender: string
  message?: string
  days: 30 | 90 | 365
  password?: string
  logo?: { itemId: string; versionId: string }
}
export interface ClientAnswer extends VisitorAnswer {
  id: string
  linkId: string
  /** The owner's note on the link. */
  label?: string
  versionId: string
  versionNumber: number
  sha256: string
  fileName: string
  note?: string
}
/** Several files or a folder behind one link, as its sender sees it (docs/35-deliveries.md). */
export type SentLink = {
  id: string
  state: 'live' | 'expired' | 'ended'
  token?: string
  title: string
  message?: string
  by: Author
  createdAt: string
  expiresAt: string
  hasPassword: boolean
  /** It asks for approval, and what the newest answer was. */
  answers: boolean
  lastAnswer?: VisitorAnswer['answer']
  downloads: number
  maxDownloads?: number
  fileCount: number
  bytes: number
}
/** A chosen file that was not sent, and why. */
export type LeftOut = { name: string; reason: 'sensitive' | 'being_checked' | 'blocked' }
export type NewSentLink = {
  items: { itemId: string; versionId?: string }[]
  days: 1 | 7 | 30
  title?: string
  message?: string
  password?: string
  maxDownloads?: number
  answers?: true
}
/** One time somebody opened a sensitive file, at most once an hour for the same version. */
export type Opened = {
  fileId: string
  fileName: string
  name: string
  /** Whether they belong to the workspace now. */
  member: boolean
  how: 'download' | 'look'
  at: string
}
export type Entry = {
  id: string
  parentId: string | null
  name: string
  kind: 'file' | 'folder'
  revision: number
  state: 'ready' | 'trashed' | 'purging'
  updatedAt: string
  /** Who added it, and who added its current version. */
  addedBy?: Author
  /** In a team, who looks after it since it was handed over. */
  responsible?: Author
  versionBy?: Author
  versionId?: string
  bytes?: number
  mediaType?: string
  safety?: Safety
  actions?: string[]
  starred?: boolean
  tags?: string[]
  color?: string
  trashedAt?: string
  /** In the trash list: when it will be deleted for good. */
  deletesAt?: string
  /** Set while the file may not be deleted for good; without `until`, no end is known. */
  kept?: { until?: string }
  sensitive?: Sensitive
  /** Set on the folder of a department itself. */
  department?: true
  sharedWith?: string[]
  /** One of its live review links: the newest with comments, or else the newest. */
  review?: ReviewLink
  /** Every live review link that allows comments. */
  reviewRooms?: { token: string; versionId: string }[]
  publication?: { id: string; versionId: string; name: string }
  /** How many links with several files hold it now. */
  deliveries?: number
  /** How many live client pages show it as their logo. */
  clientLogos?: number
  /** Set while DonLoft's staff block it from being shared. */
  takenDown?: Blocked
  /** Apps that can download it now. */
  handoffs?: {
    id: string
    appName: string
    versionId: string
    versionNumber: number
    note?: string
    expiresAt: string
    records?: UsedFor[]
  }[]
  /** Served sizes made by the API; variant URLs start with /v1. */
  media?: Media
}
export type MediaVariant = {
  name: string
  mediaType: string
  width: number
  height: number
  bytes: number
  url: string
}
export type Media = {
  state: 'ready' | 'pending' | 'none' | 'failed'
  width?: number
  height?: number
  variants?: MediaVariant[]
  srcset?: string
  /** Sizes of other profiles: clips, audio, page previews, sizes an app registered. */
  others?: (Omit<MediaVariant, 'width' | 'height'> & {
    profile: string
    width?: number
    height?: number
    durationMs?: number
  })[]
}

/**
 * The smallest size at least `width` pixels wide, else the largest there is: of the photo itself, or
 * of what stands for the file, the first page of a document or one frame of a video.
 */
export function pickVariant(
  media: Media | undefined,
  width: number,
): Pick<MediaVariant, 'url' | 'width'> | null {
  const stands = (media?.others ?? []).filter(
    (x): x is typeof x & { width: number } =>
      !!x.width && (x.profile === 'page' || x.profile === 'poster'),
  )
  // The state is about the sizes of a photo; a document has none and still a picture.
  const v =
    media?.state === 'ready' && media.variants?.length
      ? media.variants
      : media?.state === 'none'
        ? stands.sort((a, b) => a.width - b.width)
        : []
  return v.find((x) => x.width >= width) ?? v.at(-1) ?? null
}
export type Marks = { starred?: boolean; color?: string | null; tags?: string[] }
export type Revision = {
  id: string
  fileId: string
  number: number
  bytes: number
  sha256: string
  mediaType: string
  createdAt: string
  addedBy?: Author
  restoredFrom?: string
  safety?: Safety
  about?: About
}
/** What a person may do with something shared with them. Everyone can look at it. */
export type ShareRole = 'viewer' | 'downloader' | 'editor'
export type Access = {
  id: string
  kind: 'grant'
  /** The shared file or folder. */
  fileId: string
  /** Without one: always the latest version, or a folder. */
  versionId?: string
  state: 'active' | 'revoked' | 'expired' | 'unavailable'
  principalId: string
  role: ShareRole
  expiresAt?: string
  name?: string
  /** Access that has ended: browsers that opened the file and have not confirmed removing it. */
  waitingDevices?: number
  /** Access that has ended: browsers known to have opened the file, those included. */
  openedDevices?: number
  endedAt?: string
}
/** Access that comes from a shared folder above the item. It is ended on that folder. */
export type Inherited = Access & { folderName: string }
/** Something other people did that needs this person, in one of their workspaces. */
export type Waiting = {
  kind: 'files' | 'comments' | 'answers' | 'access' | 'members'
  scopeId: string
  /** The folder files arrived in, the file with comments or answers, or the item last asked for. */
  itemId?: string
  /** Instead of the item: several files sent in one link, with answers. */
  deliveryId?: string
  name?: string
  who?: string
  /** The newest answer of a client. */
  answer?: 'approved' | 'changes'
  count: number
  at: string
}
/** Someone outside the workspace who asks for access to an item in it. */
export type AccessRequest = {
  id: string
  itemId: string
  itemName: string
  itemKind: 'file' | 'folder'
  /** What they ask for, and what they have now. */
  role: ShareRole
  currentRole?: ShareRole
  /** Chosen by themselves; the address is verified by AccessLobby. */
  name: string
  email?: string
  message?: string
  createdAt: string
}
/** Something that was shared until its file went to Trash. */
export type EndedShare = {
  id: string
  fileId: string
  fileName: string
  kind: 'person' | 'invite' | 'review' | 'public' | 'collection' | 'request'
  /** The person, the address or note of an invitation, or the title of a link. */
  label: string
  principalId?: string
  versionId?: string
  /** What the person could do. */
  role?: ShareRole
  endedAt: string
}
export type Me = {
  principalId: string
  name: string
  /** The address AccessLobby verified at this sign-in. */
  email?: string
  sendsEmail?: boolean
  verifyEmailUrl?: string
}
export type SharedItem = {
  access: Access
  kind: 'file' | 'folder'
  name: string
  /** For a file: the version shown now, its size and type. */
  versionId?: string
  bytes?: number
  mediaType?: string
  /** For someone who may edit it. */
  revision?: number
  sharedBy: string
  sharedAt: string
  about?: About
}
/** An item inside a folder shared with me. */
export type SharedEntry = {
  id: string
  parentId: string
  name: string
  kind: 'file' | 'folder'
  revision: number
  updatedAt: string
  by?: string
  versionId?: string
  /** Set while it can't be opened. */
  safety?: 'pending' | 'blocked'
  bytes?: number
  mediaType?: string
  about?: About
}
export type Invite = {
  id: string
  kind: 'invite'
  fileId: string
  versionId?: string
  label: string
  /** The only address that can use it; without one, the first person with the link can. */
  email?: string
  emailed?: 'waiting' | 'sent' | 'failed'
  role: ShareRole
  state: 'pending' | 'claimed' | 'expired' | 'revoked'
  createdAt: string
  expiresAt: string
  claimedBy?: string
}
type Edition = {
  title: string
  description: string
  pins: { itemId: string; versionId: string; name: string }[]
}
export type ServerCollection = {
  id: string
  takenDown?: Blocked
  updatedAt: string
  draft?: Edition
  published?: Edition & { token: string; date: string }
}
export type ServerRequest = {
  id: string
  takenDown?: Blocked
  title: string
  folderId: string
  expiresAt: string
  received: number
  token?: string
  notify?: boolean
}
export type ServerAnchor = { page: number; x: number; y: number; width: number; height: number }
export type ServerThread = {
  id: string
  itemId?: string
  versionId: string
  room?: string
  anchor?: ServerAnchor
  resolved: boolean
  createdAt: string
  messages: { id: string; author: 'owner' | 'reviewer'; text: string; createdAt: string }[]
}
export type ServerActivity = {
  id: string
  at: string
  action: string
  itemId?: string
  itemName?: string
  detail: {
    from?: string
    title?: string
    label?: string
    days?: number
    access?: string
    app?: string
    /** Who took over. */
    to?: string
    /** The version a client answered. */
    version?: number
    off?: boolean
    keepLatest?: number
    keepDays?: number
    /** What DonLoft's staff blocked, and what they told the owner. */
    kind?: string
    message?: string
  }
  by: string
}
export type Webhook = {
  id: string
  url: string
  /** Event types it gets; empty means all. */
  events: string[]
  state: 'active' | 'paused' | 'disabled'
  disabledReason?: 'failing' | 'gone'
  failures: number
  lastSuccessAt?: string
  createdAt: string
}
/** A copy of the workspace to its owner's own storage (docs/32-moving-out.md). */
export type MoveOut = {
  id: string
  state: 'running' | 'paused' | 'done' | 'cancelled'
  reason?: string
  /** The other storage did not answer; the server tries again by itself. */
  waiting?: boolean
  target: { endpoint: string; region: string; bucket: string; folder: string }
  createdAt: string
  finishedAt?: string
  versions: number
  files: number
  folders: number
  bytes: number
  copied: number
  copiedBytes: number
  failed: number
  skipped: number
  problems?: { path: string; state: string; reason: string }[]
}
export type MoveOutStart = {
  endpoint: string
  region: string
  bucket: string
  prefix: string
  accessKeyId: string
  secretAccessKey: string
  versions: 'all' | 'current'
  trash: boolean
  folderIds: string[] | null
  kinds: string[] | null
}
export type WebhookDelivery = {
  eventId: string
  type: string
  occurredAt: string
  state: 'pending' | 'delivered' | 'failed'
  attempts: number
  nextAttemptAt?: string
  lastAttemptAt?: string
  lastStatus?: number
  lastError?: string
  deliveredAt?: string
}
/** An app that keeps its files here (docs/31-apps.md). Its id is also its storage scope's. */
export type ConnectedApp = {
  id: string
  name: string
  accessLobbyId: string
  state: 'on' | 'off'
  /** Its own site, where people are sent back to and its records are. */
  website?: string
  createdAt: string
  usedBytes: number
  limitBytes: number
  lastSeenAt?: string
  access?: 'read' | 'write'
  identityEndsAt?: string
}
/** Separate storage inside an app, for one shop or customer it serves. */
export type AppSpace = {
  id: string
  key: string
  name: string
  createdAt: string
  usedBytes: number
  limitBytes: number
}
/** An app this person can give files to. Only 'ready' has signed in and still can. */
export type HandoffApp = {
  id: string
  name: string
  state: 'ready' | 'waiting' | 'off' | 'ended'
  lastSeenAt?: string
}
/** One version of a file given to one app. */
export type Handoff = {
  id: string
  fileId: string
  fileName: string
  versionId: string
  versionNumber: number
  app: HandoffApp
  note?: string
  state: 'active' | 'expired' | 'ended'
  by: Author
  createdAt: string
  expiresAt: string
  endedAt?: string
  /** When the app first downloaded it. */
  fetchedAt?: string
  records?: UsedFor[]
}
/** What an app asks this person for (docs/31-apps.md). */
export type PickQuestion = {
  id: string
  app: HandoffApp
  state: 'open' | 'given' | 'expired'
  days: 1 | 7 | 30 | 90
  accept: string[]
  note?: string
  /** The app's record it is for. */
  record?: string
  returnUrl?: string
  expiresAt: string
}
export type AppList = {
  items: ConnectedApp[]
  mayConnect: boolean
  signIn?: { issuer: string; clientId: string }
}
export type Usage = {
  usedBytes: number
  reservedBytes: number
  limitBytes: number
  maxUploadBytes?: number
  /** Days an item trashed now stays in Trash; null until it is deleted by hand. */
  trashDays: number | null
  /** The plan's name; absent with the standard limits. */
  plan?: string
}
/** What keeping fewer earlier versions would remove. */
export type VersionPreview = {
  versions: number
  bytes: number
  files: number
  /** Old enough to go, but shared, published, discussed or protected. */
  keptVersions: number
  largest: { fileId: string; name: string; versions: number; bytes: number }[]
}
export type VersionRule = {
  keepLatest: number
  keepDays: number
  setAt: string
  /** Nothing is removed before this. */
  startsAt: string
  setBy?: string
}
export type Cleanup = {
  trashDays: number | null
  rule: VersionRule | null
  ruleWaitDays: number
  earlierVersions: VersionPreview
  temporary: { files: number; bytes: number }
}
export type TransferUsage = {
  kind: 'files' | 'previews' | 'shared' | 'links' | 'export' | 'media'
  bytes: number
  requests: number
}
export type MonthUsage = {
  month: string
  complete: boolean
  averageBytes: number
  addedBytes: number
  transfers: TransferUsage[]
}
export type UsageHistory = { transfersSince: string; items: MonthUsage[] }
export type Operations = {
  asOf: string
  people: number
  workspaces: number
  nearlyFull: number
  storage: { usedBytes: number; reservedBytes: number; allowedBytes: number }
  countMismatches: number
  webhooksOff: number
  openReports: number
  accounts: {
    id: string
    adapter: string
    use: 'new' | 'rules' | 'reading' | 'missing'
    files: number
    fileBytes: number
    previewBytes: number
    freeBytes?: number
    totalBytes?: number
    /** The last write, read and delete of a small object. `failures` counts bad ones in a row. */
    health?: {
      at: string
      milliseconds: number
      failures: number
      failingSince?: string
      lastOkAt?: string
      error?: string
    }
    /** Files read again and compared with what was saved. `copies`: in the last 90 days. */
    reread?: { at: string; copies: number; damaged: number; unproven: number }
    check?: {
      at: string
      leftovers: number
      leftoverBytes: number
      missing: number
      wrongSize: number
    }
  }[]
  uploads: { stage: string; count: number }[]
  queues: { name: string; waiting: number; failed: number; oldestSeconds: number }[]
  jobs: { name: string; failures: number; finishedSecondsAgo?: number; lastError?: string }[]
}
/** A stored copy that did not read back as what was saved. `key` holds no names. */
export type DamagedCopy = {
  workspaceId: string
  copyId: string
  storage: string
  key: string
  bytes: number
  found: 'contents' | 'unreadable' | 'unproven' | 'missing' | 'size'
  foundAt: string
  /** People still get this one. */
  served: boolean
  /** Where other copies are that were not found damaged, the served one first. */
  others: string[]
  /** When another copy took over. */
  repairedAt?: string
  deleting: boolean
}
/** Which storage keeps which files. Every condition that is not null has to be true. */
export type StorageRule = {
  id: string
  name: string
  storage: string
  secondCopy: string | null
  what: 'files' | 'previews'
  workspaceId: string | null
  workspaceKind: 'personal' | 'organization' | 'application' | null
  planId: string | null
  media: 'image' | 'video' | 'audio' | 'other' | null
  minBytes: number | null
  state: 'current' | 'old' | 'trash' | null
  publicOnly: boolean
  minAgeDays: number | null
}
type Amount = { files: number; bytes: number }
export type StorageRules = {
  revision: number
  moving: boolean
  stores: { id: string; adapter: string; main: boolean }[]
  rules: StorageRule[]
  toDo: { move: Amount; copy: Amount; previews: Amount }
  secondCopies: Amount
  leftBehind: Amount
  problems: { reason: string; count: number }[]
}
export type WorkspaceUsage = {
  scopeId: string
  kind: string
  label: string
  owner: string | null
  planId: string | null
  usedBytes: number
  limitBytes: number
  averageBytes: number
  addedBytes: number
  sentBytes: number
}
export type OperatorUsage = {
  month: string
  from: string
  to: string
  complete: boolean
  firstMonth: string
  transfersSince: string
  totals: {
    averageBytes: number
    addedBytes: number
    endBytes: number
    transfers: TransferUsage[]
  }
  workspaceCount: number
  workspaces: WorkspaceUsage[]
}
/** Five totals a week, newest first. Null is not known, never none. */
export type WeeklyTotals = {
  openedSince: string
  weeks: {
    from: string
    complete: boolean
    firstSends: number
    opened: number | null
    answered: number
    sentAgain: number
    sentAgainFinal: boolean
    payingStayed: null
  }[]
}
export type PlanLimits = {
  name: string
  storageBytes: number
  maxUploadBytes: number | null
  /** Days in Trash; null means the server's own number. */
  trashDays: number | null
  /** Leave "Send your own files like this" off the page of its links. */
  hideInvitation: boolean
}
export type PlanRecord = PlanLimits & { id: string; workspaces: number }
export type PlanList = {
  standard: { storageBytes: number; maxUploadBytes: number; trashDays: number | null }
  /** What the links and public pages of one workspace may send in a day. 0: no limit. */
  publicDailyBytes: number
  items: PlanRecord[]
}
export type Bill = {
  id: string
  month: string
  supplier: string
  note: string
  currency: 'USD' | 'EUR' | 'GBP' | 'GHS'
  amountMinor: number
}
export type Role = 'owner' | 'editor' | 'viewer'
/** Why DonLoft's staff blocked something, as its owner is told (docs/32-moderation.md). */
export type Blocked = { reason: ReportReason; message: string; at: string }
export type Scope = {
  id: string
  label: string
  kind: string
  role: Role
  /** Members can read and download, and change nothing. */
  suspended?: Blocked
  /** The person's account closes then. Until then they can read and download, and change nothing. */
  closesAt?: string
}
/** What closing the account would end, and whether it is under way (docs/closing-an-account.md). */
export type Account = {
  waitDays: number
  files: number
  bytes: number
  teams: { name: string }[]
  apps: { name: string; on: boolean; files: number; bytes: number }[]
  closing?: { requestedAt: string; closesAt: string }
}
export type ReportReason =
  'malware' | 'scam' | 'child_safety' | 'violence' | 'privacy' | 'copyright' | 'other'
export type ReportBody = {
  reason: ReportReason
  details?: string
  contact?: string
  versionId?: string
  allowOpen?: boolean
}
export type TargetKind = 'file' | 'collection' | 'request' | 'delivery' | 'client'
export type Report = {
  id: string
  workspaceId: string
  kind: TargetKind
  via: 'public' | 'review' | 'gallery' | 'request' | 'shared' | 'delivery' | 'client'
  reason: ReportReason
  state: 'open' | 'closed'
  outcome?: 'taken_down' | 'no_action'
  createdAt: string
  closedAt?: string
  openReports: number
}
export type SupportWorkspace = {
  id: string
  kind: string
  label: string
  state: 'active' | 'suspended' | 'closing' | 'closed'
  createdAt: string
  usedBytes: number
  limitBytes: number
  owner?: Author
}
export type SupportFile = {
  id: string
  kind: 'file' | 'folder'
  state: 'active' | 'trashed' | 'purged'
  createdAt: string
  updatedAt: string
  trashedAt?: string
  mediaType?: string
  bytes?: number
  readable?: boolean
  versions?: number
  openTo?: { people: number; links: number; apps: number }
}
export type Takedown = {
  id: string
  kind: TargetKind | 'workspace'
  workspaceId: string
  targetId: string
  reason: ReportReason
  message: string
  createdAt: string
  by: Author
}
export type NewTakedown = Pick<
  Takedown,
  'kind' | 'workspaceId' | 'targetId' | 'reason' | 'message'
> & { note?: string; reportId?: string }
export type ReportDetail = Report & {
  name: string
  targetId: string
  versionId?: string
  details?: string
  contact?: string
  link?: string
  workspace: SupportWorkspace
  file?: SupportFile
  takedowns: Takedown[]
}
export type AuditRecord = {
  id: string
  at: string
  action: string
  decision: 'allowed' | 'denied'
  workspace?: { id: string; label: string }
  by?: Author
  targetId?: string
  requestId?: string
  detail: Record<string, unknown>
}
export type Lookup = {
  workspace: SupportWorkspace
  file?: SupportFile
  place?: { kind: 'collection' | 'request' | 'delivery' | 'client'; id: string }
  uploads: {
    id: string
    fileId: string
    newFile: boolean
    stage: string
    reason?: string
    extension?: string
    bytes: number
    parts: number
    partsReceived: number
    createdAt: string
    expiresAt: string
  }[]
  takedowns: Takedown[]
  records: AuditRecord[]
}
/** Where the person stands with the organization they use with DonLoft, from AccessLobby. */
export type TeamStatus = {
  state: 'not_chosen' | 'chosen' | 'none' | 'ended'
  /** AccessLobby confirmed the membership just now. */
  confirmed: boolean
  problem?: 'sign_in' | 'unavailable' | 'unsupported'
  /** The AccessLobby page for choosing an organization. */
  chooseUrl?: string
  organization?: {
    name: string
    status: 'active' | 'suspended'
    role: 'owner' | 'administrator' | 'member'
  }
  canCreate?: boolean
  workspace?: { scopeId: string; access: Role | 'pending' | 'declined' }
}
export type TeamSettings = {
  newMembers: 'approve' | 'viewer' | 'editor'
  outsideSharing: 'managers' | 'editors'
}
export type TeamMember = {
  id: string
  name: string
  you: boolean
  access: Role | 'pending' | 'declined'
  organizationRole?: 'owner' | 'administrator' | 'member'
  confirmedAt?: string
}
/** What one person looks after in a team workspace, whether they are still in it or not. */
export type Held = { files: number; folders: number; requests: number; shares: number }
export type Responsible = Held & { id: string; name: string; left: boolean }
/** A folder that only its members and the managers can open. */
export type Department = {
  folderId: string
  name: string
  /** Your own. */
  access: Role
  members: { id: string; name: string; access: 'viewer' | 'editor' }[]
}
type DepartmentMembers = { id: string; access: 'viewer' | 'editor' }[]
export type Team = { role: Role; settings: TeamSettings; members: TeamMember[] }
type Upload = {
  id: string
  fileId: string
  stage: string
  partSize: number
  partCount: number
  parts: { index: number; bytes: number; sha256: string }[]
  /** Parts may go straight to storage, at an address asked for per part. */
  direct?: boolean
  versionId?: string
  reasonCode?: string
}

export type ExportEntry = Entry & { versions: Revision[] }

export class ApiProblem extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

/** No answer at all: no connection, or nothing within the time limit. The change may have arrived. */
export const noAnswer = (e: unknown) => e instanceof ApiProblem && e.status === 0
export const unanswered = () =>
  new ApiProblem(0, 'no_answer', 'DonLoft did not answer. Check your connection and try again.')
/** How long a list or a change to sharing may take. File contents and long jobs have no limit. */
export const ANSWER_MS = 45_000
const SHARING =
  /\/(access|invites|grants|review-links?|publication|handoffs|collections|requests|marks|deliveries|client-pages)(\/|$)/

export { configuredApi } from './site'

const hex = (b: ArrayBuffer) =>
  [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')
export async function sha256(data: ArrayBuffer | Uint8Array) {
  return hex(await crypto.subtle.digest('SHA-256', data as BufferSource))
}

// Networks that block the storage address get everything through the API, for this page's lifetime.
const storageBlocked = new Set<string>()
const ADDRESS_TYPE = 'application/vnd.donloft.address+json'

/**
 * What an upload needs to outlast a lost connection, a pause or a closed page. With it, the parts
 * that arrived stay on the server until the upload expires, and only a refusal removes them.
 */
export interface Carry {
  /** The Idempotency-Key it began with, and its ID once the server gave one. */
  key?: string
  id?: string
  /** Remember these for the next try, or forget the upload when there is nothing to carry on. */
  save(upload: { key: string; id?: string } | null): void
  /** Told when the connection is lost and when it is back. */
  waiting?(on: boolean): void
  /** Told when the server has the whole file, so the next one can start. */
  arrived?(): void
  /** The first wait before trying again; each later one is longer. */
  retryMs?: number
}
const RETRY_MS = 1000
const LONGEST_RETRY_MS = 30_000
/** A server that answers with a fault is given this long to recover. A lost connection has no limit. */
const FAULT_MS = 2 * 60_000
/** One part on the slowest connection worth keeping. */
const PART_MS = 15 * 60_000
const mayPass = (e: unknown) =>
  e instanceof ApiProblem && (e.status === 0 || e.status === 429 || e.status >= 500)

/** Wait, but not longer than until the connection is back or the person stops it. */
function pause(ms: number, signal?: AbortSignal) {
  return new Promise<void>((done) => {
    const over = () => {
      clearTimeout(timer)
      globalThis.removeEventListener?.('online', over)
      signal?.removeEventListener('abort', over)
      done()
    }
    const timer = setTimeout(over, ms)
    globalThis.addEventListener?.('online', over)
    signal?.addEventListener('abort', over)
  })
}

/** Let the page draw between pieces of long work. */
const breathe = () => new Promise<void>((done) => setTimeout(done))

/**
 * Read a file's bytes. `get` calls the content route with the given query: asked for an address,
 * the API answers with a short-lived storage address when browsers can reach the storage, and
 * with the file itself when they cannot. If the storage does not answer, read through the API.
 */
export async function readContent(
  base: string,
  get: (query: string) => Promise<Response>,
  f: typeof fetch = fetch,
): Promise<Blob> {
  if (!storageBlocked.has(base)) {
    const r = await get('?address=1')
    if (!r.headers.get('content-type')?.startsWith(ADDRESS_TYPE)) return r.blob()
    const a = (await r.json()) as { url: string; mediaType: string }
    try {
      const got = await f(a.url, { credentials: 'omit', referrerPolicy: 'no-referrer' })
      if (got.ok) {
        const blob = await got.blob()
        return blob.type === a.mediaType ? blob : blob.slice(0, blob.size, a.mediaType)
      }
    } catch {
      storageBlocked.add(base)
    }
  }
  return (await get('')).blob()
}

/**
 * An address the browser can download a file from by itself, straight to disk and without the page
 * holding it. Asking for one byte first means a refusal is still an answer the page can explain.
 */
export async function contentAddress(base: string, path: string, f: typeof fetch = fetch) {
  const direct = storageBlocked.has(base) ? '' : (path.includes('?') ? '&' : '?') + 'address=1'
  const r = await f(base + '/v1' + path + direct, {
    credentials: 'include',
    headers: { Range: 'bytes=0-0' },
  })
  if (!r.ok) {
    const p = (await r.json().catch(() => ({}))) as { code?: string; message?: string }
    throw new ApiProblem(r.status, p.code ?? 'error', p.message ?? 'Could not open this file.')
  }
  if (r.headers.get('content-type')?.startsWith(ADDRESS_TYPE))
    return ((await r.json()) as { url: string }).url
  await r.body?.cancel()
  return base + '/v1' + path
}

export interface ApiOptions {
  base: string
  /** Test sign-in name, sent as X-Dev-Person on servers that use test sign-in. */
  person?: string
  /** CSRF token of the AccessLobby browser session, sent with every change. */
  csrf?: string
  /** Called when the server says nobody is signed in any more. */
  onEnded?: () => void
  fetch?: typeof fetch
}

type Rest<F> = F extends (first: string, ...rest: infer R) => unknown ? R : never

export function apiClient({ base, person, csrf, onEnded, fetch: f = fetch }: ApiOptions) {
  const key = () => crypto.randomUUID()
  async function call(
    method: string,
    path: string,
    init: {
      body?: unknown
      headers?: Record<string, string>
      raw?: BodyInit
      /** Give up after a while. Only for answers that are quick to make. */
      limited?: boolean
      signal?: AbortSignal
    } = {},
  ) {
    const headers: Record<string, string> = { ...(init.headers ?? {}) }
    if (person) headers['X-Dev-Person'] = person
    if (csrf && method !== 'GET') headers['X-CSRF-Token'] = csrf
    if (init.body !== undefined) headers['Content-Type'] = 'application/json'
    const limited = init.limited || (method !== 'GET' && SHARING.test(path))
    const r = await f(base + '/v1' + path, {
      method,
      headers,
      body: init.raw ?? (init.body === undefined ? undefined : JSON.stringify(init.body)),
      credentials: 'include',
      signal: init.signal ?? (limited ? AbortSignal.timeout(ANSWER_MS) : undefined),
    }).catch(() => Promise.reject(unanswered()))
    if (!r.ok) {
      let code = 'error',
        message = `The server answered ${r.status}.`
      try {
        const p = await r.json()
        code = p.code ?? code
        message = p.message ?? message
      } catch {}
      if (r.status === 401 && code === 'unauthenticated') onEnded?.()
      throw new ApiProblem(r.status, code, message)
    }
    return r
  }
  const json = async <T>(method: string, path: string, init?: Parameters<typeof call>[2]) =>
    (await (
      await call(method, path, { limited: method === 'GET', ...init })
    )
      .json()
      // The connection can also be lost, or the time run out, halfway through an answer.
      .catch((e) => Promise.reject(e instanceof SyntaxError ? e : unanswered()))) as T
  const cmd = (revision?: number) => ({
    'Idempotency-Key': key(),
    ...(revision ? { 'If-Match': `"${revision}"` } : {}),
  })

  /**
   * Upload a file in the server's part size. Each part is hashed in the browser and checked on
   * arrival; only one part is in memory at a time. Parts go straight to storage when the server
   * offers it, and through the server otherwise or when the storage cannot be reached from here.
   * Pass `replace` to add a new version, and `carry` to continue after a break.
   */
  async function uploadTo(
    /** A workspace, or something shared with this person for editing. */
    at: string,
    file: Blob & { name?: string },
    target:
      { name: string; parentId: string | null } | { replace: { id: string; revision: number } },
    onProgress?: (sent: number, total: number) => void,
    signal?: AbortSignal,
    carry?: Carry,
  ): Promise<Upload> {
    const intent =
      'replace' in target
        ? {
            fileId: target.replace.id,
            expectedRevision: target.replace.revision,
            bytes: file.size,
          }
        : { name: target.name, parentId: target.parentId, bytes: file.size }
    const cancelled = () => {
      if (signal?.aborted) throw new DOMException('Upload cancelled', 'AbortError')
    }
    let lost = false
    const connection = (gone: boolean) => {
      if (gone !== lost) carry?.waiting?.(gone)
      lost = gone
    }
    /** With `carry`, ask again until there is an answer. */
    const keep = async <T>(ask: () => Promise<T>): Promise<T> => {
      const since = Date.now()
      for (let n = 0; ; n++) {
        try {
          const answer = await ask()
          connection(false)
          return answer
        } catch (e) {
          cancelled()
          if (!carry || !mayPass(e)) throw e
          if ((e as ApiProblem).status >= 500 && Date.now() - since > FAULT_MS) throw e
          connection(true)
          await pause(Math.min((carry.retryMs ?? RETRY_MS) * 2 ** n, LONGEST_RETRY_MS), signal)
          cancelled()
        }
      }
    }
    const read = (id: string) => json<Upload>('GET', `${at}/uploads/${id}`)
    const begin = async () => {
      if (carry?.id) {
        const old = await keep(() => read(carry.id!)).catch((e) => {
          if (mayPass(e) || signal?.aborted) throw e
        })
        if (old && ['created', 'uploading', 'verifying', 'ready'].includes(old.stage)) return old
        carry.save(null)
      }
      const started = (!carry?.id && carry?.key) || key()
      carry?.save({ key: started })
      const fresh = await keep(() =>
        json<Upload>('POST', `${at}/uploads`, {
          body: intent,
          headers: { 'Idempotency-Key': started },
        }),
      ).catch((e) => {
        if (!mayPass(e) && !signal?.aborted) carry?.save(null)
        throw e
      })
      carry?.save({ key: started, id: fresh.id })
      return fresh
    }
    const up = await begin()
    const arrived = new Map(up.parts.map((p) => [p.index, p.sha256]))
    const parts: Upload['parts'] = []
    const partPath = (index: number) => `${at}/uploads/${up.id}/parts/${index}`
    /** Ends with the part, when the person stops it, or when the connection is known to be gone. */
    const partSignal = () => {
      if (!carry) return undefined
      const end = new AbortController()
      const over = () => {
        clearTimeout(timer)
        globalThis.removeEventListener?.('offline', over)
        signal?.removeEventListener('abort', over)
        end.abort()
      }
      const timer = setTimeout(over, PART_MS)
      globalThis.addEventListener?.('offline', over)
      signal?.addEventListener('abort', over)
      return { signal: end.signal, over }
    }
    /** Send one part straight to storage; false means send it through the server. */
    const sendDirect = async (
      index: number,
      bytes: Uint8Array,
      digest: string,
      until?: AbortSignal,
    ) => {
      if (!up.direct || storageBlocked.has(base)) return false
      const a = await json<{ url: string; headers: Record<string, string> }>(
        'POST',
        `${partPath(index)}/address`,
        { body: { sha256: digest } },
      )
      try {
        const r = await f(a.url, {
          method: 'PUT',
          headers: a.headers,
          body: bytes as BodyInit,
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          signal: until ?? signal,
        })
        return r.ok
      } catch {
        cancelled()
        // A lost connection says nothing about whether this network reaches the storage.
        if (carry && globalThis.navigator?.onLine === false) throw unanswered()
        storageBlocked.add(base)
        return false
      }
    }
    // The whole file's SHA-256, so the server need not read a large file back to compute it.
    const whole = up.partCount > 1 ? sha256Stream() : null
    try {
      let sent = 0
      onProgress?.(0, file.size)
      for (let i = 0; i < up.partCount; i++) {
        cancelled()
        const bytes = new Uint8Array(
          await file.slice(i * up.partSize, (i + 1) * up.partSize).arrayBuffer(),
        )
        const digest = await sha256(bytes)
        for (let at = 0; whole && at < bytes.length; at += 1024 * 1024) {
          whole.update(bytes.subarray(at, at + 1024 * 1024))
          await breathe()
        }
        const known = arrived.get(i + 1)
        if (known && known !== digest) {
          // Another file under the same name, size and date: what arrived is of no use.
          await call('DELETE', `${at}/uploads/${up.id}`).catch(() => {})
          carry?.save(null)
          return uploadTo(at, file, target, onProgress, signal, {
            ...carry!,
            key: undefined,
            id: undefined,
          })
        }
        if (!known && up.stage !== 'ready')
          await keep(async () => {
            const until = partSignal()
            try {
              if (!(await sendDirect(i + 1, bytes, digest, until?.signal)))
                await call('PUT', partPath(i + 1), {
                  raw: bytes as BodyInit,
                  headers: { 'Content-Type': 'application/octet-stream', 'X-Part-SHA256': digest },
                  signal: until?.signal,
                })
            } finally {
              until?.over()
            }
          })
        parts.push({ index: i + 1, bytes: bytes.length, sha256: digest })
        sent += bytes.length
        onProgress?.(sent, file.size)
      }
      const seal = { parts, ...(whole ? { sha256: whole.hex() } : {}) }
      const finish = () =>
        json<Upload>('POST', `${at}/uploads/${up.id}/complete`, { body: seal, headers: cmd() })
      /** Joining a large file takes minutes. When that answer is lost, ask how far it is. */
      const finishPatiently = async () => {
        for (let asked = 0; ; asked++) {
          const now = asked ? await keep(() => read(up.id)) : up
          if (['created', 'uploading'].includes(now.stage) || (asked && asked % 100 === 0)) {
            try {
              return await finish()
            } catch (e) {
              cancelled()
              if (!mayPass(e)) throw e
              connection(true)
            }
          } else if (now.stage !== 'verifying') return now
          await pause(Math.min(5 * (carry?.retryMs ?? RETRY_MS), LONGEST_RETRY_MS), signal)
          cancelled()
        }
      }
      const done = await (carry ? finishPatiently() : finish())
      if (done.stage !== 'ready')
        throw new ApiProblem(
          409,
          done.reasonCode ?? done.stage,
          'The upload could not be finished.',
        )
      carry?.save(null)
      return done
    } catch (e) {
      // What arrived stays for the next try, unless the server refused the file.
      if (carry && (signal?.aborted || mayPass(e))) throw e
      carry?.save(null)
      await call('DELETE', `${at}/uploads/${up.id}`).catch(() => {})
      throw e
    }
  }

  return {
    scopes: () => json<Scope[]>('GET', '/scopes'),
    account: () => json<Account>('GET', '/account'),
    closeAccount: () => json<Account>('PUT', '/account/closing', { limited: true }),
    keepAccount: () => json<Account>('DELETE', '/account/closing', { limited: true }),
    /** Your organization in AccessLobby and its workspace here, if any. */
    teamStatus: () => json<TeamStatus>('GET', '/team'),
    openTeam: () => json<TeamStatus>('POST', '/team/workspace'),
    team: (s: string) => json<Team>('GET', `/scopes/${s}/team`),
    teamSettings: (s: string, change: Partial<TeamSettings>) =>
      json<TeamSettings>('PATCH', `/scopes/${s}/team`, { body: change }),
    async teamMember(s: string, memberId: string, access: 'viewer' | 'editor' | 'none') {
      await call('PUT', `/scopes/${s}/team/members/${memberId}`, { body: { access } })
    },
    departments: async (s: string) =>
      (await json<{ items: Department[] }>('GET', `/scopes/${s}/departments`)).items,
    addDepartment: (s: string, name: string, members: DepartmentMembers) =>
      json<Department>('POST', `/scopes/${s}/departments`, {
        body: { name, members },
        headers: cmd(),
      }),
    saveDepartment: (s: string, folderId: string, members: DepartmentMembers) =>
      json<Department>('PUT', `/scopes/${s}/departments/${folderId}`, { body: { members } }),
    async openDepartment(s: string, folderId: string) {
      await call('DELETE', `/scopes/${s}/departments/${folderId}`)
    },
    responsibilities: async (s: string) =>
      (await json<{ people: Responsible[] }>('GET', `/scopes/${s}/team/responsibilities`)).people,
    takeOver: (s: string, memberId: string, to: string) =>
      json<Held>('POST', `/scopes/${s}/team/members/${memberId}/handover`, { body: { to } }),
    usage: (s: string) => json<Usage>('GET', `/scopes/${s}/usage`),
    usageMonths: (s: string) => json<UsageHistory>('GET', `/scopes/${s}/usage/months`),
    cleanup: (s: string) => json<Cleanup>('GET', `/scopes/${s}/cleanup`),
    previewVersions: (s: string, keepLatest: number, keepDays: number, fileId?: string) =>
      json<VersionPreview>(
        'GET',
        `/scopes/${s}/cleanup/versions?keepLatest=${keepLatest}&keepDays=${keepDays}` +
          (fileId ? '&fileId=' + fileId : ''),
      ),
    /** `expected` is the number of versions the person was told would go. */
    limitVersions: (s: string, keepLatest: number, keepDays: number, expected: number) =>
      json<VersionRule>('PUT', `/scopes/${s}/cleanup/rule`, {
        body: { keepLatest, keepDays, expectedVersions: expected },
      }),
    keepAllVersions: (s: string) => call('DELETE', `/scopes/${s}/cleanup/rule`),
    removeVersions: (s: string, fileId: string, expected: number) =>
      json<{ versions: number; bytes: number }>(
        'POST',
        `/scopes/${s}/items/${fileId}/versions/remove`,
        {
          body: { keepLatest: 1, expectedVersions: expected },
          headers: cmd(),
        },
      ),
    /** Whether this person runs DonLoft. Everything else under /operator is refused if not. */
    operatorAccess: () => json<{ operator: boolean; accountId: string }>('GET', '/operator/access'),
    operations: () => json<Operations>('GET', '/operator/overview'),
    allUsage: (month?: string) =>
      json<OperatorUsage>('GET', '/operator/usage' + (month ? '?month=' + month : '')),
    storageRules: () => json<StorageRules>('GET', '/operator/storage'),
    saveStorageRules: (revision: number, rules: StorageRule[]) =>
      json<StorageRules>('PUT', '/operator/storage/rules', { body: { revision, rules } }),
    moveStorage: (revision: number, moving: boolean) =>
      json<StorageRules>('PUT', '/operator/storage/moving', { body: { revision, moving } }),
    damagedCopies: () => json<{ items: DamagedCopy[] }>('GET', '/operator/storage/damage'),
    deleteDamagedCopy: (workspaceId: string, copyId: string) =>
      json<{ items: DamagedCopy[] }>(
        'POST',
        `/operator/storage/damage/${workspaceId}/${copyId}/delete`,
      ),
    weeklyTotals: () => json<WeeklyTotals>('GET', '/operator/weeks'),
    plans: () => json<PlanList>('GET', '/operator/plans'),
    savePlan: (id: string, body: PlanLimits) =>
      json<PlanRecord>('PUT', `/operator/plans/${id}`, { body }),
    savePublicLimit: (dailyBytes: number) =>
      json<{ dailyBytes: number }>('PUT', '/operator/public-limit', { body: { dailyBytes } }),
    deletePlan: (id: string) => call('DELETE', `/operator/plans/${id}`),
    assignPlan: (s: string, planId: string | null) =>
      json<{ limitBytes: number }>('PUT', `/operator/workspaces/${s}/plan`, { body: { planId } }),
    bills: async (month: string) =>
      (await json<{ items: Bill[] }>('GET', `/operator/costs?month=${month}`)).items,
    saveBill: ({ id, ...body }: Bill) => json<Bill>('PUT', `/operator/costs/${id}`, { body }),
    reports: (state: 'open' | 'closed', cursor?: string) =>
      json<{ open: number; items: Report[]; nextCursor?: string }>(
        'GET',
        '/operator/reports?' + new URLSearchParams({ state, ...(cursor ? { cursor } : {}) }),
      ),
    report: (id: string) => json<ReportDetail>('GET', `/operator/reports/${id}`),
    dismissReport: (id: string, note: string) =>
      call('POST', `/operator/reports/${id}/dismiss`, { body: { note } }),
    takedowns: async () => (await json<{ items: Takedown[] }>('GET', '/operator/takedowns')).items,
    takeDown: (body: NewTakedown) => json<Takedown>('POST', '/operator/takedowns', { body }),
    liftTakedown: (id: string, note: string) =>
      call('POST', `/operator/takedowns/${id}/lift`, { body: { note } }),
    lookUp: (id: string) => json<Lookup>('GET', '/operator/lookup?' + new URLSearchParams({ id })),
    auditRecords: (query: Record<string, string>) =>
      json<{ items: AuditRecord[]; nextCursor?: string }>(
        'GET',
        '/operator/audit?' + new URLSearchParams(query),
      ),
    reportShared: (accessId: string, body: ReportBody & { itemId: string }) =>
      call('POST', `/shared/${accessId}/report`, { body }),
    removeBill: (id: string) => call('DELETE', `/operator/costs/${id}`),
    async list(
      s: string,
      opts: {
        parentId?: string | null
        view?: 'private' | 'all' | 'starred' | 'trash'
        query?: string
      } = {},
      /** Called with the first page of a list, and whether there are more. `false`: that is enough. */
      first?: (items: Entry[], more: boolean) => boolean | void,
    ) {
      const items: Entry[] = []
      let cursor: string | undefined
      do {
        const q = new URLSearchParams({ limit: '200' })
        if (opts.parentId) q.set('parentId', opts.parentId)
        if (opts.view) q.set('view', opts.view)
        if (opts.query) q.set('query', opts.query)
        if (cursor) q.set('cursor', cursor)
        const page = await json<{ items: Entry[]; nextCursor?: string }>(
          'GET',
          `/scopes/${s}/items?${q}`,
        )
        if (!cursor && first?.([...page.items], Boolean(page.nextCursor)) === false)
          return page.items
        items.push(...page.items)
        cursor = page.nextCursor
      } while (cursor)
      return items
    },
    copy: (s: string, fileId: string, parentId: string | null, name: string) =>
      json<Entry>('POST', `/scopes/${s}/items/${fileId}/copy`, {
        body: { parentId, name },
        headers: cmd(),
      }),
    invite: (
      s: string,
      fileId: string,
      /** What they may do, and with which version: without one, always the latest. */
      what: { role?: ShareRole; versionId?: string },
      who: { email: string } | { anyone: true; label?: string },
    ) =>
      json<Invite & { token: string }>('POST', `/scopes/${s}/items/${fileId}/invites`, {
        body: { ...what, ...who },
        headers: cmd(),
      }),
    invites: async (s: string, fileId: string) =>
      (await json<{ items: Invite[] }>('GET', `/scopes/${s}/items/${fileId}/invites`)).items,
    withdrawInvite: (s: string, fileId: string, inviteId: string) =>
      call('DELETE', `/scopes/${s}/items/${fileId}/invites/${inviteId}`),
    claimInvite: (token: string) =>
      json<{ accessId: string; fileId: string }>('POST', '/invites/claim', { body: { token } }),
    /** Give a known person access. It replaces what they had to the same version, or to the latest. */
    grant: (
      s: string,
      e: Entry,
      principalId: string,
      what: { role: ShareRole; versionId?: string; expiresAt?: string },
    ) =>
      json<Access>('POST', `/scopes/${s}/items/${e.id}/grants`, {
        body: { principalId, ...what },
        headers: cmd(e.revision),
      }),
    /** Mark something as an identity, money or legal document, or with null take the mark off. */
    mark: (s: string, e: Entry, kind: Sensitivity | null) =>
      json<Entry>('PUT', `/scopes/${s}/items/${e.id}/sensitivity`, {
        body: { kind },
        headers: cmd(e.revision),
      }),
    opens: async (s: string, id: string) =>
      (await json<{ items: Opened[] }>('GET', `/scopes/${s}/items/${id}/opens`)).items,
    setReview: (
      s: string,
      id: string,
      body: { mode: string; days: number; versionId?: string; comments: boolean },
    ) => json<Entry['review']>('PUT', `/scopes/${s}/items/${id}/review-link`, { body }),
    reviewLinks: async (s: string, id: string) =>
      (await json<{ items: ManagedLink[] }>('GET', `/scopes/${s}/items/${id}/review-links`)).items,
    addReviewLink: (
      s: string,
      id: string,
      body: {
        mode: ReviewLink['mode']
        days: number
        comments?: boolean
        answers?: boolean
        label?: string
        password?: string
        maxDownloads?: number
      },
    ) => json<ManagedLink>('POST', `/scopes/${s}/items/${id}/review-links`, { body }),
    /** What clients answered about the file, newest first. */
    answers: async (s: string, id: string) =>
      (await json<{ items: ClientAnswer[] }>('GET', `/scopes/${s}/items/${id}/answers`)).items,
    /** What became of the file's last 50 review links, newest first, those that ended included. */
    linkReceipts: async (s: string, id: string) =>
      (await json<{ items: LinkReceipt[] }>('GET', `/scopes/${s}/items/${id}/receipts`)).items,
    deliveryReceipt: (s: string, id: string) =>
      json<DeliveryReceipt>('GET', `/scopes/${s}/deliveries/${id}/receipt`),
    /** The newest 100 live links with several files. */
    deliveries: async (s: string) =>
      (await json<{ items: SentDelivery[] }>('GET', `/scopes/${s}/deliveries?limit=100`)).items,
    clientPages: async (s: string) =>
      (await json<{ items: ClientPageInfo[] }>('GET', `/scopes/${s}/client-pages`)).items,
    /** The same key for a second try, so that a lost answer never makes two pages. */
    createClientPage: (s: string, body: ClientPageBody, key: string) =>
      json<ClientPageInfo>('POST', `/scopes/${s}/client-pages`, {
        body,
        headers: { 'Idempotency-Key': key },
      }),
    /** Null removes the password or the logo; what is left out stays. */
    changeClientPage: (
      s: string,
      id: string,
      body: Partial<Omit<ClientPageBody, 'password' | 'logo'>> & {
        password?: string | null
        logo?: ClientPageBody['logo'] | null
      },
    ) => json<ClientPageInfo>('PATCH', `/scopes/${s}/client-pages/${id}`, { body }),
    addToClientPage: (s: string, id: string, body: { kind: 'delivery' | 'request'; id: string }) =>
      json<ClientPageInfo>('POST', `/scopes/${s}/client-pages/${id}/items`, { body }),
    takeOffClientPage: (s: string, id: string, linkedId: string) =>
      call('DELETE', `/scopes/${s}/client-pages/${id}/items/${linkedId}`),
    endClientPage: (s: string, id: string) => call('DELETE', `/scopes/${s}/client-pages/${id}`),
    /** Null removes the password or the limit; what is left out stays. */
    changeReviewLink: (
      s: string,
      id: string,
      linkId: string,
      body: { label?: string; password?: string | null; maxDownloads?: number | null },
    ) => json<ManagedLink>('PATCH', `/scopes/${s}/items/${id}/review-links/${linkId}`, { body }),
    endReviewLink: (s: string, id: string, linkId: string) =>
      call('DELETE', `/scopes/${s}/items/${id}/review-links/${linkId}`),
    /** Links with several files that still open, newest first; with `itemId` those that hold it. */
    sentLinks: async (s: string, itemId?: string) =>
      (
        await json<{ items: SentLink[] }>(
          'GET',
          `/scopes/${s}/deliveries?limit=100${itemId ? '&itemId=' + itemId : ''}`,
        )
      ).items,
    /** The same `once` with the same files finds the link again instead of making another. */
    sendLink: (s: string, body: NewSentLink, once: string) =>
      json<SentLink & { leftOut: LeftOut[] }>('POST', `/scopes/${s}/deliveries`, {
        body,
        headers: { 'Idempotency-Key': once },
      }),
    endSentLink: (s: string, id: string) => call('DELETE', `/scopes/${s}/deliveries/${id}`),
    /** Take a file out of every such link. */
    leaveSentLinks: (s: string, id: string) =>
      call('DELETE', `/scopes/${s}/items/${id}/deliveries`),
    /** End every review link of the file. */
    endReview: (s: string, id: string) => call('DELETE', `/scopes/${s}/items/${id}/review-link`),
    publish: (s: string, id: string, versionId: string, name?: string) =>
      json<Entry['publication']>('PUT', `/scopes/${s}/items/${id}/publication`, {
        body: { versionId, ...(name ? { name } : {}) },
      }),
    publicPage: (s: string, token: string) =>
      json<PublicPageSettings>('GET', `/scopes/${s}/pages/${token}`),
    /** Replaces every choice; a title, description or alt text left out is removed. */
    savePublicPage: (
      s: string,
      token: string,
      body: Partial<Pick<PublicPageSettings, 'title' | 'description' | 'alt'>> &
        Pick<PublicPageSettings, 'searchable' | 'embed' | 'sites'>,
    ) => json<PublicPageSettings>('PUT', `/scopes/${s}/pages/${token}`, { body }),
    unpublish: (s: string, id: string) => call('DELETE', `/scopes/${s}/items/${id}/publication`),
    collections: async (s: string) =>
      (await json<{ items: ServerCollection[] }>('GET', `/scopes/${s}/collections`)).items,
    saveCollection: (
      s: string,
      id: string,
      body: { draft: Edition | null; published: Edition | null },
    ) => json<ServerCollection>('PUT', `/scopes/${s}/collections/${id}`, { body }),
    deleteCollection: (s: string, id: string) => call('DELETE', `/scopes/${s}/collections/${id}`),
    requests: async (s: string) =>
      (await json<{ items: ServerRequest[] }>('GET', `/scopes/${s}/requests`)).items,
    saveRequest: (
      s: string,
      id: string,
      body: { title: string; folderId: string; expiresAt: string; open: boolean; notify: boolean },
    ) => json<ServerRequest>('PUT', `/scopes/${s}/requests/${id}`, { body }),
    deleteRequest: (s: string, id: string) => call('DELETE', `/scopes/${s}/requests/${id}`),
    /** The open threads of a workspace, or every thread of one file. */
    threads: async (s: string, itemId?: string) =>
      (
        await json<{ items: ServerThread[] }>(
          'GET',
          `/scopes/${s}/threads?` + (itemId ? 'itemId=' + itemId : 'resolved=false'),
        )
      ).items,
    startThread: (
      s: string,
      body: {
        id: string
        messageId: string
        itemId: string
        versionId: string
        text: string
        shared: boolean
        anchor?: ServerAnchor
      },
    ) => json<ServerThread>('POST', `/scopes/${s}/threads`, { body }),
    replyThread: (s: string, thread: string, id: string, text: string) =>
      json<{ id: string }>('POST', `/scopes/${s}/threads/${thread}/messages`, {
        body: { id, text },
      }),
    resolveThread: (s: string, thread: string, resolved: boolean) =>
      json<{ id: string }>('PUT', `/scopes/${s}/threads/${thread}`, { body: { resolved } }),
    activity: async (s: string) =>
      (await json<{ items: ServerActivity[] }>('GET', `/scopes/${s}/activity`)).items,
    moveOuts: async (s: string) =>
      (await json<{ items: MoveOut[] }>('GET', `/scopes/${s}/exports`)).items,
    moveOut: (s: string, id: string) => json<MoveOut>('GET', `/scopes/${s}/exports/${id}`),
    startMoveOut: (s: string, body: MoveOutStart) =>
      json<MoveOut>('POST', `/scopes/${s}/exports`, { body, headers: cmd() }),
    resumeMoveOut: (
      s: string,
      id: string,
      body: { accessKeyId: string; secretAccessKey: string },
    ) => json<MoveOut>('POST', `/scopes/${s}/exports/${id}/resume`, { body }),
    stopMoveOut: (s: string, id: string) =>
      json<MoveOut>('POST', `/scopes/${s}/exports/${id}/cancel`),
    webhooks: async (s: string) =>
      (await json<{ items: Webhook[] }>('GET', `/scopes/${s}/webhooks`)).items,
    addWebhook: (s: string, body: { url: string; events: string[] }) =>
      json<Webhook & { secret: string }>('POST', `/scopes/${s}/webhooks`, {
        body,
        headers: cmd(),
      }),
    changeWebhook: (
      s: string,
      id: string,
      body: { url?: string; events?: string[]; state?: 'active' | 'paused' },
    ) => json<Webhook>('PATCH', `/scopes/${s}/webhooks/${id}`, { body }),
    removeWebhook: (s: string, id: string) => call('DELETE', `/scopes/${s}/webhooks/${id}`),
    newWebhookSecret: (s: string, id: string, overlapHours: number) =>
      json<Webhook & { secret: string }>('POST', `/scopes/${s}/webhooks/${id}/secret`, {
        body: { overlapHours },
        headers: cmd(),
      }),
    testWebhook: (s: string, id: string) =>
      json<{ eventId: string }>('POST', `/scopes/${s}/webhooks/${id}/test`),
    webhookDeliveries: async (s: string, id: string) =>
      (await json<{ items: WebhookDelivery[] }>('GET', `/scopes/${s}/webhooks/${id}/deliveries`))
        .items,
    retryWebhook: (s: string, id: string, eventId: string) =>
      json<{ eventId: string }>('POST', `/scopes/${s}/webhooks/${id}/deliveries/${eventId}/retry`),
    apps: () => json<AppList>('GET', '/apps'),
    appSpaces: (id: string) => json<{ items: AppSpace[] }>('GET', `/scopes/${id}/spaces`),
    connectApp: (body: { name: string; accessLobbyId: string; website?: string }) =>
      json<ConnectedApp>('POST', '/apps', { body }),
    changeApp: (
      id: string,
      body: {
        name?: string
        accessLobbyId?: string
        state?: 'on' | 'off'
        website?: string | null
      },
    ) => json<ConnectedApp>('PATCH', `/apps/${id}`, { body }),
    handoffApps: async () => (await json<{ items: HandoffApp[] }>('GET', '/handoff-apps')).items,
    handoffs: (s: string, cursor?: string) =>
      json<{ items: Handoff[]; nextCursor?: string }>(
        'GET',
        `/scopes/${s}/handoffs${cursor ? '?' + new URLSearchParams({ cursor }) : ''}`,
      ),
    handOver: (
      s: string,
      id: string,
      body: {
        appId: string
        versionId: string
        note?: string
        days: 1 | 7 | 30 | 90
        pickId?: string
      },
    ) => json<Handoff>('POST', `/scopes/${s}/items/${id}/handoffs`, { body, headers: cmd() }),
    pickQuestion: (id: string) => json<PickQuestion>('GET', `/picks/${encodeURIComponent(id)}`),
    endHandoff: (s: string, id: string) => call('DELETE', `/scopes/${s}/handoffs/${id}`),
    me: () => json<Me>('GET', '/me'),
    marks: (s: string, id: string, marks: Marks) =>
      json<Entry>('PUT', `/scopes/${s}/items/${id}/marks`, { body: marks }),
    item: (s: string, id: string) => json<Entry>('GET', `/scopes/${s}/items/${id}`),
    createFolder: (s: string, name: string, parentId: string | null) =>
      json<Entry>('POST', `/scopes/${s}/folders`, { body: { name, parentId }, headers: cmd() }),
    rename: (s: string, e: Entry, name: string) =>
      json<Entry>('PATCH', `/scopes/${s}/items/${e.id}`, {
        body: { name },
        headers: cmd(e.revision),
      }),
    move: (s: string, e: Entry, parentId: string | null) =>
      json<Entry>('PATCH', `/scopes/${s}/items/${e.id}`, {
        body: { parentId },
        headers: cmd(e.revision),
      }),
    trash: (s: string, e: Entry) =>
      json<Entry>('POST', `/scopes/${s}/items/${e.id}/trash`, { headers: cmd(e.revision) }),
    restore: (s: string, e: Entry, name?: string) =>
      json<Entry>('POST', `/scopes/${s}/items/${e.id}/restore`, {
        ...(name ? { body: { name } } : {}),
        headers: cmd(e.revision),
      }),
    /** What an item, or anything in a folder, was shared as before it went to Trash. */
    endedSharing: async (s: string, id: string) =>
      (await json<{ items: EndedShare[] }>('GET', `/scopes/${s}/items/${id}/ended-sharing`)).items,
    forgetEnded: (s: string, id: string) =>
      call('DELETE', `/scopes/${s}/items/${id}/ended-sharing`),
    purge: (s: string, e: Entry) =>
      json<Entry>('DELETE', `/scopes/${s}/items/${e.id}`, { headers: cmd(e.revision) }),
    /** Every version of a file, newest first, read page by page. */
    async versions(s: string, fileId: string) {
      const items: Revision[] = []
      let cursor: string | undefined
      do {
        const q = new URLSearchParams({ limit: '200' })
        if (cursor) q.set('cursor', cursor)
        const page = await json<{ items: Revision[]; nextCursor?: string }>(
          'GET',
          `/scopes/${s}/items/${fileId}/versions?${q}`,
        )
        items.push(...page.items)
        cursor = page.nextCursor
      } while (cursor)
      return items
    },
    /** By name and by the words inside files, best first. */
    search: (s: string, query: string) =>
      json<{ items: { match: 'name' | 'text'; item: Entry }[]; complete: boolean }>(
        'GET',
        `/scopes/${s}/search?limit=50&query=${encodeURIComponent(query)}`,
      ),
    /** The whole workspace with every version, Trash included, for taking a copy away. */
    async exportList(s: string) {
      const items: ExportEntry[] = []
      let cursor: string | undefined
      do {
        const q = cursor ? '?cursor=' + encodeURIComponent(cursor) : ''
        const page = await json<{ items: ExportEntry[]; nextCursor?: string }>(
          'GET',
          `/scopes/${s}/export${q}`,
        )
        items.push(...page.items)
        cursor = page.nextCursor
      } while (cursor)
      return items
    },
    exportContent: (s: string, versionId: string) =>
      readContent(
        base,
        (query) => call('GET', `/scopes/${s}/export/versions/${versionId}/content${query}`),
        f,
      ),
    restoreVersion: (s: string, e: Entry, versionId: string) =>
      json<Revision>('POST', `/scopes/${s}/items/${e.id}/versions/${versionId}/restore`, {
        headers: cmd(e.revision),
      }),
    /** Replace what is said about a version; an empty object removes it. */
    describe: (s: string, fileId: string, versionId: string, about: About) =>
      json<Revision>('PUT', `/scopes/${s}/items/${fileId}/versions/${versionId}/about`, {
        body: about,
      }),
    /** Share one version with a person for download. */
    async share(s: string, e: Entry, personName: string, versionId = e.versionId!) {
      const p = await json<{ principalId: string }>(
        'GET',
        `/people/lookup?name=${encodeURIComponent(personName)}`,
      )
      return json<Access>('POST', `/scopes/${s}/items/${e.id}/grants`, {
        body: { principalId: p.principalId, versionId, role: 'downloader' },
        headers: cmd(e.revision),
      })
    },
    access: async (s: string, fileId: string) =>
      (await json<{ items: Access[] }>('GET', `/scopes/${s}/items/${fileId}/access`)).items,
    revoke: (s: string, fileId: string, accessId: string) =>
      json<{ state: 'pending' | 'complete'; outstanding: { kind: string }[] }>(
        'DELETE',
        `/scopes/${s}/items/${fileId}/access/${accessId}`,
        { headers: cmd() },
      ),
    /** The people an item is shared with, and those who reach it through a folder above it. */
    accessAll: (s: string, id: string) =>
      json<{ items: Access[]; inherited: Inherited[] }>('GET', `/scopes/${s}/items/${id}/access`),
    /**
     * Everything shared with me, or an error: never only some of it, since a file missing from
     * this list loses its offline copy.
     */
    async shared() {
      const items: SharedItem[] = []
      let cursor: string | undefined
      do {
        const q = cursor ? '?cursor=' + encodeURIComponent(cursor) : ''
        let page: { items: SharedItem[]; nextCursor?: string }
        try {
          page = await json('GET', '/shared' + q)
        } catch (e) {
          // Whatever stopped a later page, even a refusal, says nothing about the files on it.
          if (!cursor) throw e
          throw new ApiProblem(503, 'list_incomplete', 'Part of the shared list could not be read.')
        }
        items.push(...page.items)
        cursor = page.nextCursor
      } while (cursor)
      return items
    },
    /** What is in a shared folder, or in a folder inside it, and the folders in between. */
    async sharedFolder(accessId: string, parentId?: string) {
      const items: SharedEntry[] = []
      let path: { id: string; name: string }[] = []
      let cursor: string | undefined
      do {
        const q = new URLSearchParams()
        if (parentId) q.set('parentId', parentId)
        if (cursor) q.set('cursor', cursor)
        const page = await json<{ items: SharedEntry[]; path: typeof path; nextCursor?: string }>(
          'GET',
          `/shared/${accessId}/items?${q}`,
        )
        items.push(...page.items)
        path = page.path
        cursor = page.nextCursor
      } while (cursor)
      return { items, path }
    },
    /** A file shared with me, or one in a folder shared with me. `deviceId` as for downloadShared. */
    sharedContent: async (accessId: string, itemId: string, deviceId: string) =>
      readContent(
        base,
        (query) =>
          call('GET', `/shared/${accessId}/items/${itemId}/content${query}`, {
            headers: { 'X-Device-ID': deviceId },
          }),
        f,
      ),
    /** The same file to look at, for someone who may not download it. With `width`, a small size. */
    sharedPreview: async (accessId: string, itemId: string, deviceId: string, width?: number) =>
      (
        await call(
          'GET',
          `/shared/${accessId}/items/${itemId}/preview${width ? `?width=${width}` : ''}`,
          {
            headers: { 'X-Device-ID': deviceId },
          },
        )
      ).blob(),
    createSharedFolder: (accessId: string, name: string, parentId: string | null) =>
      json<SharedEntry>('POST', `/shared/${accessId}/folders`, {
        body: { name, parentId },
        headers: cmd(),
      }),
    renameShared: (accessId: string, e: SharedEntry, name: string) =>
      json<SharedEntry>('PATCH', `/shared/${accessId}/items/${e.id}`, {
        body: { name },
        headers: cmd(e.revision),
      }),
    /** Ask the owner for access. The answer never says whether the item exists. */
    askAccess: (
      ask: ({ itemId: string } | { inviteToken: string } | { accessId: string }) & {
        role: ShareRole
        message?: string
      },
    ) => call('POST', '/access-requests', { body: ask }),
    /** What waits for me, and for each workspace a mark that changes when something in it did. */
    waiting: () =>
      json<{ items: Waiting[]; scopes: { scopeId: string; mark: string }[] }>('GET', '/waiting'),
    /** I saw this, or am done with it: take it off my list. */
    waitingSeen: (w: Waiting) =>
      call('POST', '/waiting/seen', {
        body: {
          scopeId: w.scopeId,
          kind: w.kind,
          itemId: w.itemId,
          deliveryId: w.deliveryId,
          until: w.at,
        },
      }),
    accessRequests: async (s: string) =>
      (await json<{ items: AccessRequest[] }>('GET', `/scopes/${s}/access-requests`)).items,
    approveAccess: (s: string, id: string, role: ShareRole) =>
      call('POST', `/scopes/${s}/access-requests/${id}/approve`, {
        body: { role },
        headers: cmd(),
      }),
    declineAccess: (s: string, id: string) =>
      call('POST', `/scopes/${s}/access-requests/${id}/decline`),
    /** Which of my shares opens an item, and the folder in it to go to. */
    findShared: (itemId: string) =>
      json<{ accessId: string; kind: 'file' | 'folder'; folderId?: string }>(
        'GET',
        `/shared/find/${itemId}`,
      ),
    /** Give up my own access. */
    leaveShared: (accessId: string) => call('DELETE', `/shared/${accessId}`),
    /** `deviceId` lets the owner see, after withdrawing a file this page keeps, that it let go. */
    downloadShared: async (accessId: string, deviceId?: string) =>
      readContent(
        base,
        (query) =>
          call('GET', `/shared/${accessId}/content${query}`, {
            headers: deviceId ? { 'X-Device-ID': deviceId } : {},
          }),
        f,
      ),
    /** Files this browser opened whose access has ended since. */
    endedCopies: async (deviceId: string) =>
      (await json<{ items: string[] }>('GET', `/shared/ended?deviceId=${deviceId}`)).items,
    /** Say that this browser no longer holds these shared files, or without a list, any of them. */
    cleared: (deviceId: string, accessIds?: string[]) =>
      call('POST', '/shared/cleared', { body: { deviceId, ...(accessIds ? { accessIds } : {}) } }),
    /**
     * A served size by the URL the API listed: a small, ready-made copy instead of the whole
     * original. Every read is checked by the API and nothing is kept on the device.
     */
    async rendition(url: string) {
      if (!url.startsWith('/v1/')) throw new ApiProblem(400, 'invalid_url', 'Not a DonLoft size.')
      return (await call('GET', url.slice(3))).blob()
    },
    download: (s: string, fileId: string, versionId: string) =>
      readContent(
        base,
        (query) =>
          call('GET', `/scopes/${s}/items/${fileId}/versions/${versionId}/content${query}`),
        f,
      ),

    /** Add a file, or with `replace` a new version, to a workspace. */
    upload: (s: string, ...rest: Rest<typeof uploadTo>) => uploadTo(`/scopes/${s}`, ...rest),
    /** Remove what arrived of an upload that will not be finished. */
    cancelUpload: (s: string, id: string) => call('DELETE', `/scopes/${s}/uploads/${id}`),
    /** The same, in a folder or file shared with me for editing. It belongs to that workspace. */
    /** Send a file to a file request. Works without an account. */
    uploadToRequest: (token: string, ...rest: Rest<typeof uploadTo>) =>
      uploadTo(`/links/drop/${encodeURIComponent(token)}`, ...rest),
    cancelToRequest: (token: string, id: string) =>
      call('DELETE', `/links/drop/${encodeURIComponent(token)}/uploads/${id}`),
    uploadShared: (accessId: string, ...rest: Rest<typeof uploadTo>) =>
      uploadTo(`/shared/${accessId}`, ...rest),
  }
}
export type Api = ReturnType<typeof apiClient>

export type AuthSession =
  | { mode: 'dev'; signedIn: false }
  | { mode: 'oidc'; signedIn: false }
  | { mode: 'oidc'; signedIn: true; name: string; csrfToken: string }

/** How this server signs people in, and the current browser session if any. */
export async function authSession(base: string, f: typeof fetch = fetch): Promise<AuthSession> {
  const r = await f(base + '/auth/session', {
    credentials: 'include',
    signal: AbortSignal.timeout(ANSWER_MS),
  }).catch(() => {
    throw unanswered()
  })
  // The API itself never refuses this: a 401 comes from a password in front of the whole site.
  if (r.status === 401)
    throw new ApiProblem(
      401,
      'site_password',
      'This site has its own password. Continue, and your browser will ask for it before AccessLobby opens.',
    )
  if (!r.ok)
    throw new ApiProblem(
      r.status,
      'unavailable',
      'DonLoft is not working properly right now. Try again in a few minutes.',
    )
  return r.json().catch(() => {
    throw unanswered()
  })
}
export const signInUrl = (base: string, returnTo = '/server/', join = false) =>
  `${base}/auth/login?returnTo=${encodeURIComponent(returnTo)}${join ? '&intent=join' : ''}`
/** Signs this browser out of AccessLobby, which asks first, to sign in with another account. */
export const switchAccountUrl = (base: string) => `${base}/auth/login?intent=switch`
/** Set while a person switches accounts: AccessLobby can only send them back to /server/. */
export const SWITCHING_KEY = 'donloft.switching'
/**
 * Sign out of DonLoft only, or (everywhere) also end the AccessLobby browser session, which
 * signs this browser out of every connected app. Returns where to send the browser, if anywhere.
 */
export async function signOut(
  base: string,
  csrf: string,
  everywhere = false,
  f: typeof fetch = fetch,
): Promise<string | null> {
  const r = await f(base + '/auth/logout', {
    method: 'POST',
    credentials: 'include',
    headers: { 'X-CSRF-Token': csrf, 'Content-Type': 'application/json' },
    body: JSON.stringify({ everywhere }),
  })
  if (!r.ok) return null
  const body = (await r.json().catch(() => ({}))) as { redirect?: string | null }
  return body.redirect ?? null
}

/** Why a sign-in did not work (the API opens the sign-in page with ?signin=<reason>). */
export const SIGN_IN_REFUSALS: Record<string, string> = {
  denied:
    'Your AccessLobby account does not have access to DonLoft yet. Ask the DonLoft owner for access, or use another account.',
  closed: 'DonLoft is not taking new sign-ups right now.',
  suspended: 'This AccessLobby account is suspended. Contact AccessLobby support.',
  retry: 'Your sign-in ended before it finished. Please sign in again.',
  wait: 'Too many sign-in attempts. Wait a minute, then try again.',
  unavailable: 'AccessLobby could not be reached. Try again in a few minutes.',
  cancelled: 'Sign-in was not finished, and nothing changed. You can try again.',
  expired: 'This sign-in took too long or was already used. Please sign in again.',
  setup:
    'DonLoft’s connection to AccessLobby needs attention. This is not about your account. Tell the DonLoft owner.',
  refused:
    'AccessLobby could not complete this sign-in. Try again, and tell the DonLoft owner if it happens again.',
}
