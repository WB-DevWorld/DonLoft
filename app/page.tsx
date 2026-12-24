'use client'
import { useState, useRef, useEffect, ReactNode, useCallback } from 'react'
import {
  Library,
  Bookmark,
  PanelRight,
  Settings2,
  Columns2,
  WalletCards,
  ArrowDownUp,
  ArrowLeft,
  Building2,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  CloudCheck,
  CloudUpload,
  Copy,
  Download,
  FilePlus2,
  FolderInput,
  FolderPlus,
  FolderUp,
  Globe2,
  Grid2X2,
  History,
  Info,
  LayoutGrid,
  List,
  LogOut,
  PenLine,
  RotateCcw,
  Settings,
  Star,
  Trash2,
  Upload,
  UserRound,
  UsersRound,
  X,
  ArrowUp,
  ArrowDown,
} from 'lucide-react'
import { Item, Model, Space, Version, latest, uid } from '../lib/types'
import type { About } from '../lib/about'
import {
  label,
  nameTeam,
  unique,
  upload,
  relocate,
  occupied,
  lifecycle,
  ancestry,
  capacity,
  clean,
} from '../lib/model'
import { removeBlob, getBlob, isRemoteSrc } from '../lib/blobs'
import { publication, linkItem } from '../lib/access'
import { download } from '../lib/download'
import { EmptyPage } from '../components/EmptyPage'
import { Popup } from '../components/Popup'
import { Topbar } from '../components/Topbar'
import { SignOutDialog } from '../components/SignOut'
import { SearchFilters } from '../components/SearchFilters'
import { BottomDock, Sidebar, nav } from '../components/Sidebar'
import { Tile, Modal, Logo, IconDefs } from '../components/Visual'
import { Actions, Action } from '../components/Actions'
import Transfers, { TransferRef } from '../components/Transfers'
import { canCompare, comparisonChange } from '../lib/compare'
import {
  annotationScope,
  applyAnnotation,
  type AnnotationAccess,
  type Thread,
} from '../lib/annotations'
import Costs from '../components/Costs'
import AppsPage, { HandOver } from '../components/AppsPage'
import RemotePeople from '../components/RemotePeople'
import Team from '../components/Team'
import { RestoredDialog } from '../components/EndedSharing'
import { InviteProblem, type InviteTrouble } from '../components/InviteProblem'
import Preview from '../components/Preview'
import { SettingsContent, ActivityPage } from '../components/Pages'
import Developers from '../components/Developers'
import Webhooks from '../components/Webhooks'
import FrontDoor, { Recipient } from '../components/FrontDoor'
import { Overview, AppsHub } from '../components/Workspace'
import StoragePlan, { type Quota } from '../components/StoragePlan'
import {
  sessionKey,
  workspaceKey,
  publicPages,
  destination,
  isRecipient,
  saveSample,
} from '../lib/journeys'
import { Collections, Gallery } from '../components/Collections'
import { collectionUses, reconcileCollections } from '../lib/collections'
import { ConsoleView } from '../components/Console'
import Operator from '../components/Operator'
import { operatorViews } from '../lib/operator'
import { Media, Inspector } from '../components/Media'
import { Requests, Drop } from '../components/Requests'
import { reconcileRequests, type FileRequest } from '../lib/requests'
import { startPage, type SavedView } from '../lib/views'
import { HomeTools, ViewLibrary } from '../components/Tools3'
import './release.css'
import { audience, pinnedNumber } from '../lib/usage'
import {
  connected,
  itemOf,
  exportItems,
  loadLink,
  onLinkMoved,
  loadReviewThreads,
  planNotes,
  sendReviewNotes,
  clearAllCopies,
  clearEndedCopies,
  markKept,
  pinOffline,
  rememberWorkspace,
  lastWorkspace,
  mayOpenSnapshot,
  forgetWorkspace,
  loadWorkspace,
  onSessionEnded,
  onSharedEnded,
  openSession,
  plan,
  planExtras,
  loadGallery,
  loadDrop,
  sendToDrop,
  run,
  signInMode,
  DEV_PERSON_KEY,
  roleIn,
  sessionIn,
  teamClosed,
  teamIn,
  type RemoteSession,
  type TeamSpace,
  type Op,
} from '../lib/remote'
import {
  copyIntent,
  lifecycleIntent,
  moveIntent,
  newFolderIntent,
  renameIntent,
  restoreVersionIntent,
  starIntent,
  tagsIntent,
} from '../lib/intents'
import { isPublicView, listItems, shown, type Listing } from '../lib/listing'
import { DEMO_KEY, changedElsewhere, keepModel, openModel, resetLocalData } from '../lib/store'
import {
  ApiProblem,
  configuredApi,
  signInUrl,
  signOut,
  type EndedShare,
  type Entry,
  type Revision,
} from '../lib/api'

/** Browser tab names for addresses whose first word is not the name of the page. */
const pageTitles: Record<string, string> = {
  billing: 'Plan & billing',
  drop: 'Send files',
  gallery: 'Collection',
  integrations: 'Connected apps',
  limits: 'Workspaces and plans',
  privacy: 'Privacy & access',
  product: 'Version history',
  tour: 'How it works',
}
const sorts = ['Modified', 'Name', 'Size', 'Type']
type MenuState = { kind: string; rect: DOMRect; opener: HTMLButtonElement; id?: string }
const empty: Model = { items: [], events: [] }
export default function Home() {
  const [model, setModel] = useState<Model>(empty),
    state = useRef<Model>(empty)
  const [space, changeSpace] = useState<Space>('personal'),
    [route, setRoute] = useState(''),
    [ready, init] = useState(false),
    [failed, fail] = useState(false)
  const [signed, setSigned] = useState(false)
  // Connected mode: the signed-in session, the server's entries and loaded version histories.
  const remote = useRef<RemoteSession | null>(null),
    entries = useRef(new Map<string, Entry>()),
    history = useRef(new Map<string, Revision[]>())
  const [who, setWho] = useState(''),
    [syncing, setSyncing] = useState(connected),
    // Connected mode without a connection: the last file list, read-only.
    [stranded, strand] = useState(false),
    [authMode, setAuthMode] = useState<'oidc' | 'dev' | ''>(''),
    [quota, setQuota] = useState<Quota>(),
    [team, setTeam] = useState<TeamSpace>()
  /** Connected mode: use this session, and show its workspace. */
  function attach(s: RemoteSession) {
    remote.current = s
    entries.current = new Map()
    history.current = new Map()
    knowTeam(s, s.team)
    changeSpace(s.space)
  }
  function knowTeam(s: RemoteSession, next?: TeamSpace) {
    s.team = next
    nameTeam(next?.name ?? 'Team')
    setTeam(next)
  }
  /** Show again which files have their current version on this device. */
  function showKept() {
    const val = { ...state.current, items: markKept(state.current.items) }
    state.current = val
    setModel(val)
  }
  /** Take files that are no longer shared with me off the screen: these, or all of them. */
  function dropShared(ids?: string[]) {
    const gone = (x: Item) => (ids ? ids.includes(x.id) : x.from !== undefined)
    if (!state.current.items.some(gone)) return
    const val = { ...state.current, items: state.current.items.filter((x) => !gone(x)) }
    state.current = val
    setModel(val)
    if (remote.current) rememberWorkspace(remote.current, val.items).catch(() => {})
  }
  async function reload() {
    const s = remote.current
    if (!s) return
    let loaded
    try {
      loaded = await Promise.all([
        loadWorkspace(s, history.current, showKept),
        s.api.usage(s.scope).catch(() => undefined),
        // A team can let someone in, change what they may do, or end their access at any time.
        s.api.scopes().catch(() => undefined),
      ])
    } catch (e) {
      if (remote.current !== s) return
      if (s.space !== 'cetech' || !teamClosed(e)) throw e
      // The team's workspace is closed to this person now: show their own files instead.
      const name = label('cetech')
      const gone = e instanceof ApiProblem && e.status === 404
      closed()
      attach(sessionIn(gone ? { ...s, team: undefined } : s, 'personal'))
      remember(workspaceKey, 'personal')
      notify(
        gone
          ? 'You can’t open the ' + name + ' workspace any more. See Team for details.'
          : (e as Error).message,
      )
      return reload()
    }
    const [r, u, scopes] = loaded
    // Signed out, or signed in as someone else, while this was loading.
    if (remote.current !== s) return
    if (scopes && (s.space === 'personal' || teamIn(scopes))) knowTeam(s, teamIn(scopes))
    if (u)
      setQuota({
        used: u.usedBytes,
        limit: u.limitBytes,
        maxUpload: u.maxUploadBytes,
        plan: u.plan,
      })
    entries.current = r.entries
    const val = {
      ...state.current,
      items: r.items,
      collections: r.collections,
      requests: r.requests,
      threads: r.threads,
      events: r.events ?? state.current.events,
    }
    state.current = val
    setModel(val)
    rememberWorkspace(s, r.items).catch(() => {})
    clearEndedCopies(s).catch(() => {})
  }
  const [preferredApp, prefer] = useState('')
  const [opened, track] = useState<string[]>([])
  const [menu, pop] = useState<MenuState>(),
    [side, sidebar] = useState(false),
    [list, layout] = useState(false),
    [modal, show] = useState(''),
    [view, see] = useState(''),
    [busy, loading] = useState(false)
  const [selected, select] = useState<string[]>([]),
    [target, choose] = useState<string[]>([]),
    [mode, action] = useState<Action>()
  const [search, query] = useState(''),
    [filter, filterBy] = useState('All types'),
    [time, since] = useState('Any time'),
    [scope, setScope] = useState('All files')
  const [sort, sortBy] = useState('Modified'),
    [asc, direction] = useState(false),
    [tab, group] = useState('All'),
    [drag, hover] = useState(false)
  const [updated, setUpdated] = useState(false)
  const [toast, message] = useState(''),
    timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined),
    searchRef = useRef<HTMLInputElement>(null),
    transfers = useRef<TransferRef>(null)
  const [tick, refresh] = useState(0)
  const [online, network] = useState(true),
    [dark, theme] = useState(false),
    [install, setInstall] = useState<any>(null),
    [shell, installed] = useState(false)
  const [collapsed, fold] = useState(false),
    [mobileSearch, expandSearch] = useState(false),
    [notice, read] = useState(0)
  /** Show a short message. `stay` keeps it until it is dismissed or replaced. */
  const notify = useCallback((s: string, stay = false) => {
    clearTimeout(timer.current)
    message(s)
    if (!stay) timer.current = setTimeout(() => message(''), 3600)
  }, [])
  const items = model.items.filter((x) => x.space === space),
    events = model.events.filter((e) => e.space === space)
  const [start, setStart] = useState('Home')
  const [hidden, setHidden] = useState<string[]>([])
  const mediaOrder = useRef<string[]>([])
  const [inspectId, inspecting] = useState('')
  const [extra, setExtra] = useState('Any access')
  const [minSize, setMinSize] = useState('Any size')
  const [viewName, nameView] = useState('')
  const [compact, setCompact] = useState(false)
  // Connected mode lists only each file's current version; load its history when it is opened.
  useEffect(() => {
    const s = remote.current,
      e = view ? entries.current.get(view) : undefined
    if (!s || !e || e.kind !== 'file' || history.current.has(e.id)) return
    let live = true
    s.api
      .versions(s.scope, e.id)
      .then((h) => {
        history.current.set(e.id, h)
        if (!live) return
        const val = {
          ...state.current,
          items: state.current.items.map((x) =>
            x.id === e.id ? markKept([itemOf(e, h, s)])[0]! : x,
          ),
        }
        state.current = val
        setModel(val)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [view, model])
  const collections = model.collections ?? []
  const resolved = !route && signed ? startPage(start) : destination(route, signed)
  const [section, slug] = resolved.split('/'),
    page = operatorViews.includes(section)
      ? 'Operations'
      : section === 'webhooks'
        ? 'Webhooks'
        : nav.find(([n]) => n.toLowerCase() === section)?.[0] || 'Private'
  // Connected mode: review links and public pages come from the server, signed in or not.
  const [linked, setLinked] = useState<{
    token: string
    item?: Item
    done: boolean
    threads?: Thread[]
  }>()
  const linkedThreads = useRef<Thread[]>([])
  const refreshLinkThreads = (token: string, item: Item) =>
    loadReviewThreads(token, item.id).then((threads) => {
      linkedThreads.current = threads
      setLinked((l) => (l?.token === token ? { ...l, threads } : l))
    })
  useEffect(() => {
    if (!connected || (section !== 'review' && section !== 'public') || !slug) return
    if (linked?.token === slug) return
    setLinked({ token: slug, done: false })
    linkedThreads.current = []
    loadLink(slug).then(
      (item) => {
        setLinked({ token: slug, item, done: true })
        if (item.reviewRoom) refreshLinkThreads(slug, item).catch(() => {})
      },
      () => setLinked({ token: slug, done: true }),
    )
  }, [section, slug, linked])
  // The sign-in ended (signed out in another app, access removed, or unused for hours): hide the files.
  useEffect(() => {
    onSessionEnded((api) => {
      if (remote.current?.api !== api) return
      remote.current = null
      state.current = { ...state.current, items: [] }
      setModel(state.current)
      setSigned(false)
      notify('Your sign-in ended. Sign in again to continue.', true)
    })
    return () => onSessionEnded(undefined)
  }, [])
  // Access to a shared file can end while this page is open. Look when the person comes back to
  // it, not on a timer: asking all the time would keep an unused sign-in alive.
  useEffect(() => {
    if (!connected) return
    let last = 0
    const look = () => {
      const s = remote.current
      if (document.visibilityState !== 'visible' || !s || Date.now() - last < 30_000) return
      if (!state.current.items.some((x) => x.from !== undefined)) return
      last = Date.now()
      clearEndedCopies(s).catch(() => {})
    }
    onSharedEnded(dropShared)
    window.addEventListener('focus', look)
    document.addEventListener('visibilitychange', look)
    return () => {
      onSharedEnded(undefined)
      window.removeEventListener('focus', look)
      document.removeEventListener('visibilitychange', look)
    }
  }, [])
  // The file got a newer version while its link was open: show that version's details and contents.
  useEffect(() => {
    onLinkMoved((token) => {
      loadLink(token).then(
        (item) => setLinked((l) => (l?.token === token ? { ...l, item } : l)),
        (e) => {
          if (e instanceof ApiProblem)
            setLinked((l) => (l?.token === token ? { token, done: true } : l))
        },
      )
    })
    return () => onLinkMoved(undefined)
  }, [])
  // A reviewer's comments on a connected review link: shown at once, then sent through the link.
  function linkNotes(): AnnotationAccess | undefined {
    const x = linked?.item
    if (!linked || !x?.reviewRoom) return
    const token = linked.token
    const scope = annotationScope(x, linked.threads ?? [], token)
    if (!scope) return
    return {
      ...scope,
      commit: (cmd) => {
        const before = linkedThreads.current
        const after = applyAnnotation(x, before, cmd, token)
        linkedThreads.current = after
        setLinked((l) => (l?.token === token ? { ...l, threads: after } : l))
        sendReviewNotes(token, planNotes(before, after))
          .catch((e) => notify(e instanceof Error ? e.message : 'Could not save your comment.'))
          .finally(() => refreshLinkThreads(token, x).catch(() => {}))
      },
    }
  }
  // Connected mode: galleries and file requests also come from the server.
  const [outside, setOutside] = useState<{
    key: string
    done: boolean
    gallery?: Awaited<ReturnType<typeof loadGallery>>
    drop?: Model | null
  }>()
  useEffect(() => {
    if (!connected || (section !== 'gallery' && section !== 'drop') || !slug) return
    const key = section + '/' + slug
    if (outside?.key === key) return
    setOutside({ key, done: false })
    if (section === 'gallery')
      loadGallery(slug).then((gallery) => setOutside({ key, done: true, gallery }))
    else loadDrop(slug).then((drop) => setOutside({ key, done: true, drop }))
  }, [section, slug, outside])
  // An invitation link: once signed in, turn it into access and show it under Shared.
  const claiming = useRef('')
  const [inviteTrouble, setInviteTrouble] = useState<InviteTrouble>()
  useEffect(() => {
    const s = remote.current
    if (!connected || !signed || !s || section !== 'invite' || !slug || claiming.current === slug)
      return
    claiming.current = slug
    s.api
      .claimInvite(slug)
      .then(
        () => notify('The file shared with you is ready under Shared'),
        (e) =>
          setInviteTrouble({
            token: slug,
            code: e instanceof ApiProblem ? e.code : '',
            message: (e as Error).message,
          }),
      )
      // Files shared with a person show in their own workspace.
      .then(() => (s.space === 'personal' ? reload() : openSpace('personal')).catch(() => {}))
      .finally(() => go('shared'))
  })
  const folder =
    (page === 'Private' && items.find((x) => x.id === slug && x.folder && !x.trash)) || undefined
  const here = folder?.id || null
  const file = (id?: string) => items.find((x) => x.id === id)
  const comparisonDemo =
    section === 'compare'
      ? items.find(
          (x) => canCompare(x) && x.versions.some((v) => v.src === '/media/campaign3.pdf'),
        ) || items.find((x) => canCompare(x))
      : undefined
  // Resolve the shortcut once. Later changes must never switch a comparison to another file.
  useEffect(() => {
    if (!ready || !signed || failed || section !== 'compare') return
    window.history.replaceState(window.history.state, '', '#private')
    setRoute('private')
    if (comparisonDemo) {
      see(comparisonDemo.id)
      show('compare')
    } else notify('Choose a file and upload a second version to compare.')
  }, [ready, signed, failed, section, comparisonDemo, notify])
  const active = file(view),
    acting = items.filter((x) => target.includes(x.id)),
    cur = file(menu?.id),
    picked = items.filter((x) => selected.includes(x.id))
  const searching = Boolean(
    extra !== 'Any access' ||
    minSize !== 'Any size' ||
    search.trim() ||
    filter !== 'All types' ||
    time !== 'Any time' ||
    scope !== 'All files',
  )
  const closed = () => {
    inspecting('')
    nameView('')
    prefer('')
    pop(undefined)
    sidebar(false)
    show('')
    select([])
    action(undefined)
    see('')
    choose([])
  }
  const clear = () => {
    select([])
    query('')
    filterBy('All types')
    since('Any time')
    setScope('All files')
    setExtra('Any access')
    setMinSize('Any size')
  }
  function go(dest: string) {
    closed()
    clear()
    group('All')
    expandSearch(false)
    setRoute(dest)
    location.hash = dest
    window.scrollTo(0, 0)
  }
  function remember(name: string, value: string) {
    try {
      localStorage.setItem(name, value)
      return true
    } catch {
      notify('Could not save this preference. It will apply only in this tab.')
    }
  }
  /** Connected mode: open the person's own workspace or their team's. */
  async function openSpace(v: Space) {
    const s = remote.current
    if (!s) throw Error('You’re offline. You can switch workspace when DonLoft is back online.')
    if (busy) throw Error('Finish or cancel active transfers before switching workspace.')
    closed()
    const next = sessionIn(s, v)
    setSyncing(true)
    attach(next)
    state.current = { ...state.current, items: [], events: [], collections: [], requests: [] }
    setModel(state.current)
    remember(workspaceKey, next.space)
    try {
      await reload()
    } finally {
      setSyncing(false)
    }
  }
  const switchTo = (v: Space) => {
    if (connected) {
      if (v === space) return
      openSpace(v).then(
        () => go(page === 'Home' ? 'home' : 'private'),
        (e) => notify((e as Error).message),
      )
      return
    }
    remember(workspaceKey, v)
    changeSpace(v)
    go(page === 'Home' ? 'home' : 'private')
  }
  function collect(id: string, dest: Space) {
    try {
      const next = saveSample(state.current.items, id, dest)
      const x = next[next.length - 1]
      go('private')
      if (save(next, 'Saved ' + x.name + ' to ' + label(dest) + ' / Private', x.id, dest)) {
        track((prev) => [x.id, ...prev].slice(0, 30))
      }
    } catch (err) {
      go('private')
      notify((err as Error).message)
    }
  }
  function enter(next: Space, dest = startPage(start)) {
    if (connected) {
      void connect(dest)
      return
    }
    if (failed) {
      go('home')
      return
    }
    remember(sessionKey, 'active')
    remember(workspaceKey, next)
    setSigned(true)
    changeSpace(next)
    if (dest.startsWith('save/')) collect(dest.slice(5), next)
    else go(dest)
  }
  /** Connected sign-in: AccessLobby, or a test name on servers without it. */
  // Back online after opening from the device: reconnect and load the real list.
  useEffect(() => {
    if (!stranded || !online) return
    let live = true
    const retry = () =>
      openSession()
        .then(async (s) => {
          if (!s || !live) return
          attach(s)
          setWho(s.name)
          await reload()
          if (live) strand(false)
        })
        .catch(() => {})
    retry()
    const timer = setInterval(retry, 30000)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [stranded, online])
  async function connect(dest: string, testName?: string, join = false) {
    try {
      const mode = await signInMode()
      if (mode === 'oidc') {
        location.href = signInUrl(configuredApi, '/#' + (dest || 'home'), join)
        return
      }
      const name = (testName ?? '').trim()
      if (!name) throw Error('Enter a test name to continue.')
      localStorage.setItem(DEV_PERSON_KEY, name)
      const s = await openSession()
      if (!s) throw Error('Could not sign in. Try again.')
      attach(s)
      setWho(s.name || name)
      await reload()
      setSigned(true)
      go(dest || 'home')
    } catch (e) {
      notify((e as Error).message)
      throw e
    }
  }
  function exitWorkspace(everywhere = false) {
    if (busy) {
      notify('Finish or cancel active transfers before signing out.')
      return
    }
    if (connected) {
      const s = remote.current
      remote.current = null
      strand(false)
      setTeam(undefined)
      remember(workspaceKey, 'personal')
      // Tell the server nothing shared is left here while still signed in, without waiting long.
      const cleared = Promise.race([
        s ? clearAllCopies(s).catch(() => {}) : undefined,
        new Promise((r) => setTimeout(r, 3000)),
      ])
      const forgotten = forgetWorkspace()
      setSigned(false)
      state.current = { ...state.current, items: [] }
      setModel(state.current)
      if (s?.mode === 'oidc' && s.csrf)
        cleared
          .then(() => signOut(configuredApi, s.csrf!, everywhere))
          .then(async (to) => {
            await forgotten
            if (to) location.href = to
            else go('welcome')
          })
      else {
        try {
          localStorage.removeItem(DEV_PERSON_KEY)
        } catch {}
        go('welcome')
      }
      return
    }
    if (!remember(sessionKey, 'out')) {
      notify('Could not sign out. Check your site storage settings.')
      return
    }
    setSigned(false)
    go('welcome')
  }

  useEffect(() => {
    function update() {
      const value = openModel(connected, state.current.items)
      state.current = value
      setModel(value)
    }
    try {
      update()
      setStart(localStorage.getItem('dl33-start') || 'Home')
      const hide = localStorage.getItem('dl33-hide') || '[]'
      try {
        const h = JSON.parse(hide)
        if (Array.isArray(h)) setHidden(h)
      } catch {}
      setCompact(localStorage.getItem('dl33-list') === 'compact')
      if (!connected) setSigned(localStorage.getItem(sessionKey) === 'active')
      else {
        signInMode()
          .then(setAuthMode)
          .catch(() => {})
        const last = localStorage.getItem(workspaceKey) === 'cetech' ? 'cetech' : 'personal'
        openSession(last)
          .then(async (s) => {
            remote.current = s
            if (!s) return
            attach(s)
            setWho(s.name)
            await reload()
            setSigned(true)
            if (last !== s.space) {
              remember(workspaceKey, s.space)
              notify('Your team workspace is not open right now. See Team for details.')
            }
          })
          .catch(async (e) => {
            // No connection: open what this device saw last, read-only, if it is this account's.
            const last = await lastWorkspace()
            const s = remote.current
            if (!mayOpenSnapshot(e, last, s && { scope: s.home }) || !last) {
              remote.current = null
              notify(
                e instanceof ApiProblem && e.code === 'no_scope'
                  ? e.message
                  : 'DonLoft could not reach its server. Try again in a few minutes.',
                true,
              )
              return
            }
            // Only the person's own files are kept on this device, never a team's.
            if (s) attach(sessionIn(s, 'personal'))
            state.current = { ...state.current, items: last.items }
            setModel(state.current)
            setWho(last.name)
            strand(true)
            setSigned(true)
          })
          .finally(() => setSyncing(false))
      }
      try {
        const seen = JSON.parse(localStorage.getItem('dl33-opened') || '[]')
        if (Array.isArray(seen)) track(seen)
      } catch {}
      const order = localStorage.getItem('dl33-sort')
      if (order && sorts.includes(order)) {
        sortBy(order)
        direction(localStorage.getItem('dl33-asc') === 'yes')
      }
      if (!connected)
        changeSpace(localStorage.getItem(workspaceKey) === 'cetech' ? 'cetech' : 'personal')
      layout(['yes', 'compact'].includes(localStorage.getItem('dl33-list') || ''))
      theme(localStorage.getItem('dl33-dark') === 'yes')
      read(Number(localStorage.getItem('dl33-read')) || 0)
    } catch {
      fail(true)
      init(true)
      const follow = () => setRoute(location.hash.slice(1))
      follow()
      window.addEventListener('hashchange', follow)
      return () => window.removeEventListener('hashchange', follow)
    }
    const hash = () => {
      setRoute(location.hash.slice(1))
      closed()
      clear()
      group('All')
      expandSearch(false)
    }
    const online = () => network(navigator.onLine)
    const before = (e: Event) => {
      e.preventDefault()
      setInstall(e)
    }
    const sync = (e: StorageEvent) => {
      if (connected) return
      if (e.key === sessionKey || e.key === null) {
        setSigned(e.newValue === 'active')
        if (e.newValue !== 'active') closed()
      }
      if (e.key !== DEMO_KEY && e.key !== null) return
      try {
        update()
      } catch {
        fail(true)
      }
    }
    const keydown = (e: KeyboardEvent) => {
      if (!document.querySelector('.shell') || document.querySelector('dialog[open]')) return
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        pop(undefined)
        sidebar(false)
        expandSearch(true)
        setTimeout(() => searchRef.current?.focus(), 30)
      }
      if (e.key === 'Escape') {
        if (document.querySelector('.popup')) {
          pop(undefined)
          return
        }
        if (document.querySelector('.opened .sidebar')) {
          sidebar(false)
          return
        }
        closed()
        clear()
        expandSearch(false)
        searchRef.current?.blur()
      }
    }
    hash()
    online()
    init(true)
    if ('serviceWorker' in navigator && process.env.NODE_ENV === 'production') {
      // A new version takes over open tabs at once. Offer a reload, so this tab does not keep
      // running old code against the new offline files.
      const hadController = Boolean(navigator.serviceWorker.controller)
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (hadController) setUpdated(true)
      })
      navigator.serviceWorker
        .register('/sw.js')
        .then(() => navigator.serviceWorker.ready)
        .then(() => installed(true))
        .catch(() => installed(false))
    }
    window.addEventListener('hashchange', hash)
    window.addEventListener('online', online)
    window.addEventListener('offline', online)
    window.addEventListener('storage', sync)
    window.addEventListener('keydown', keydown)
    window.addEventListener('beforeinstallprompt', before)
    return () => {
      window.removeEventListener('hashchange', hash)
      window.removeEventListener('online', online)
      window.removeEventListener('offline', online)
      window.removeEventListener('storage', sync)
      window.removeEventListener('keydown', keydown)
      window.removeEventListener('beforeinstallprompt', before)
    }
  }, [])
  useEffect(() => {
    document.documentElement.dataset.mode =
      dark && signed && !publicPages.includes(section) && !isRecipient(route) ? 'dark' : 'light'
    document.title =
      section === 'welcome'
        ? 'DonLoft · Store, share and publish files'
        : (section === 'review' || (slug && section === 'public')
            ? 'File link'
            : section === 'signin'
              ? 'Sign in'
              : pageTitles[section]
                ? pageTitles[section]
                : section === 'start'
                  ? 'Get started'
                  : section === 'help-center'
                    ? 'Help center'
                    : section.charAt(0).toUpperCase() + section.slice(1)) + ' · DonLoft'
  }, [dark, signed, section, route, slug])
  useEffect(() => {
    if (!ready || failed || !signed) return
    try {
      localStorage.setItem('dl33-opened', JSON.stringify(opened))
      localStorage.setItem('dl33-sort', sort)
      localStorage.setItem('dl33-asc', asc ? 'yes' : 'no')
    } catch {}
  }, [opened, ready, failed, signed, sort, asc])
  useEffect(() => {
    if (!view || !signed || isRecipient(route)) return
    track((prev) =>
      prev[0] === view ? prev : [view, ...prev.filter((id) => id !== view)].slice(0, 30),
    )
  }, [view, signed, route])
  useEffect(() => {
    if (!menu) return
    document.querySelector<HTMLButtonElement>('.popup button')?.focus({ preventScroll: true })
    // Mobile keyboards, collapsing browser bars and zoom can resize while a menu is open.
    const fit = () => refresh((n) => n + 1)
    window.addEventListener('resize', fit)
    return () => {
      window.removeEventListener('resize', fit)
      if (!document.querySelector('dialog[open]')) menu.opener.focus({ preventScroll: true })
    }
  }, [menu])
  useEffect(() => {
    if (!side) return
    const trigger = document.querySelector<HTMLButtonElement>('button[aria-label="Navigation"]')
    document.querySelector<HTMLButtonElement>('.sidebar .workspace')?.focus()
    const wide = matchMedia('(min-width: 921px)')
    const close = () => {
      if (wide.matches) sidebar(false)
    }
    wide.addEventListener('change', close)
    return () => {
      wide.removeEventListener('change', close)
      if (!document.querySelector('dialog[open]')) trigger?.focus({ preventScroll: true })
    }
  }, [side])
  function notes(x: Item, token?: string): AnnotationAccess | undefined {
    const scope = annotationScope(x, model.threads ?? [], token)
    if (!scope) return
    return {
      ...scope,
      commit: (cmd) => {
        const original = state.current.items.find((y) => y.id === x.id && x.space === y.space)
        if (!original) throw Error('File unavailable')
        const threads = applyAnnotation(original, state.current.threads ?? [], cmd, token)
        if (!save(state.current.items, 'Updated review', x.id, x.space, true, { threads }))
          throw Error('Could not save the comment.')
      },
    }
  }
  /** The latest change: resolves when the server has taken it and the list is loaded again. */
  const settled = useRef<Promise<unknown>>(Promise.resolve())
  const [restored, setRestored] = useState<EndedShare[]>()
  function save(
    next: Item[],
    msg: string,
    id?: string,
    s = space,
    quiet = false,
    additions: Partial<Pick<Model, 'collections' | 'requests' | 'views' | 'threads'>> = {},
    withdraw: string[] = [],
    /** The server commands this action means; without them they are worked out from the change. */
    intents?: Op[] | string,
  ) {
    if (connected && !remote.current) {
      const msg = 'You’re offline. You can change files when DonLoft is back online.'
      if (quiet) throw Error(msg)
      notify(msg)
      return false
    }
    const prev = state.current
    const ops = connected ? (intents ?? plan(prev.items, next)) : []
    if (typeof ops === 'string') {
      if (quiet) throw Error(ops)
      notify(ops)
      return false
    }
    let elsewhere: boolean
    try {
      elsewhere = changedElsewhere(connected, prev)
    } catch {
      const msg = 'Storage is unavailable. No change was saved.'
      if (quiet) throw Error(msg)
      notify(msg)
      return false
    }
    if (elsewhere) {
      const msg = 'Workspace changed in another tab. Reload and try again.'
      if (quiet) throw Error(msg)
      notify(msg)
      return false
    }
    const val: Model = {
      ...prev,
      ...additions,
      threads: (additions.threads ?? prev.threads ?? []).filter((t) =>
        next.some(
          (x) =>
            x.id === t.itemId &&
            x.space === t.space &&
            x.versions.some((v) => v.id === t.versionId),
        ),
      ),
      collections: reconcileCollections(
        additions.collections ?? prev.collections ?? [],
        next,
        withdraw,
      ),
      requests: reconcileRequests(next, additions.requests ?? prev.requests ?? []),
      items: next,
      events: [{ message: msg, date: Date.now(), fileId: id, space: s }, ...prev.events].slice(
        0,
        300,
      ),
    }
    const all = connected ? [...ops, ...planExtras(prev, val)] : []
    const refused = connected && notAllowed(all)
    if (refused) {
      if (quiet) throw Error(refused)
      notify(refused)
      return false
    }
    try {
      keepModel(connected, val)
    } catch {
      const err = 'Browser storage full. Changes were not saved.'
      if (quiet) throw Error(err)
      notify(err)
      return false
    }
    state.current = val
    setModel(val)
    const session = remote.current
    if (connected && session && all.length) {
      // Show the change at once, then settle on what the server holds.
      settled.current = run(session, entries.current, all)
        .then(
          () => !quiet && notify(msg),
          // When the sign-in ended meanwhile, the message about that is the one to read.
          (e) => remote.current === session && notify((e as Error).message),
        )
        .then(() => reload().catch(() => notify('Could not refresh. Reload the page.')))
      return true
    }
    if (!quiet) notify(msg)
    return true
  }
  function patch(x: Item, props: Partial<Item>, msg: string, intents?: Op[]) {
    return save(
      state.current.items.map((y) => (y.id === x.id ? { ...y, ...props } : y)),
      msg,
      x.id,
      x.space,
      false,
      {},
      props.apps?.length === 0 &&
        props.grants?.length === 0 &&
        'publicId' in props &&
        'link' in props
        ? [x.id]
        : [],
      intents,
    )
  }
  /** Save where a version came from and what it shows. Throws what the person should know. */
  async function describeVersion(id: string, v: Version, about: About) {
    const put = (y: Version, value?: About) =>
      y.id === v.id ? { ...y, about: value && Object.keys(value).length ? value : undefined } : y
    const x = state.current.items.find((y) => y.id === id)
    if (!x) throw Error('This file is not available any more.')
    const message = 'Updated the source and description of ' + x.name
    if (!connected) {
      if (!patch(x, { versions: x.versions.map((y) => put(y, about)) }, message))
        throw Error('Could not save this change. Check local storage and reload the file.')
      return
    }
    const s = remote.current
    if (!s) throw Error('You’re offline. You can change files when DonLoft is back online.')
    const saved = await s.api.describe(s.scope, id, v.id, about)
    if (remote.current !== s) return
    const past = history.current.get(id)
    if (past)
      history.current.set(
        id,
        past.map((r) => (r.id === saved.id ? saved : r)),
      )
    const val = {
      ...state.current,
      items: state.current.items.map((y) =>
        y.id === id ? { ...y, versions: y.versions.map((z) => put(z, saved.about)) } : y,
      ),
    }
    state.current = val
    setModel(val)
    notify(message)
  }
  /** Connected upload: make any folders in the path, then send the file to the server. */
  async function sendFile(
    file: File,
    target: { parent: string | null; replaceId?: string; path: string },
    onProgress: (sent: number) => void,
    signal: AbortSignal,
  ) {
    const s = remote.current
    if (!s) throw Error('Sign in again to upload.')
    let name: string
    if (target.replaceId) {
      const e = entries.current.get(target.replaceId)
      if (!e) throw Error('Original file unavailable.')
      name = e.name
      await s.api.upload(s.scope, file, { replace: e }, onProgress, signal)
      history.current.delete(e.id)
    } else {
      const parts = target.path.split('/').map(clean),
        leaf = parts.pop()!
      let parent = target.parent
      for (const part of parts) {
        const found = state.current.items.find(
          (x) =>
            x.folder &&
            !x.trash &&
            x.parent === parent &&
            x.name.toLowerCase() === part.toLowerCase(),
        )
        if (found) {
          parent = found.id
          continue
        }
        const e = await s.api.createFolder(s.scope, part, parent)
        entries.current.set(e.id, e)
        state.current = {
          ...state.current,
          items: [...state.current.items, itemOf(e, undefined, s)],
        }
        parent = e.id
      }
      name = unique(state.current.items, s.space, parent, leaf)
      await s.api.upload(s.scope, file, { name, parentId: parent }, onProgress, signal)
    }
    await reload()
    notify((target.replaceId ? 'Updated ' : 'Uploaded ') + name)
  }
  function commit(v: Version, path: string, s: Space, parent: string | null, replaceId?: string) {
    const r = upload(state.current.items, v, path, s, parent, replaceId)
    save(
      r.items,
      (replaceId ? 'Updated ' : 'Uploaded ') + r.name,
      replaceId || r.items.at(-1)?.id,
      s,
      true,
    )
  }
  const role = connected && space === 'cetech' ? (team?.role ?? 'viewer') : 'owner'
  const mayEdit = role !== 'viewer'
  const mayManage = role === 'owner'
  const viewOnly =
    'You can view files in ' + label(space) + '. Ask a workspace manager for editing access.'
  /** Why the server would refuse these changes in a team's workspace, or nothing. */
  function notAllowed(ops: Op[]) {
    const now = roleIn(remote.current)
    // Stars, tags and colours are each person's own.
    if (now === 'viewer' && ops.some((o) => o.kind !== 'marks')) return viewOnly
    if (now !== 'owner' && ops.some((o) => o.kind === 'purge'))
      return 'Only this workspace’s managers can delete files forever.'
    return ''
  }
  function closeAction() {
    finish()
    select([])
    if (page === 'Apps' && slug) go('apps')
  }
  const ask = (a: Action, ids = selected) => {
    pop(undefined)
    if (!mayEdit && a !== 'details') {
      notify(viewOnly)
      return
    }
    see('')
    choose(ids)
    action(a)
  }
  const finish = () => {
    prefer('')
    action(undefined)
    choose([])
  }
  function apply(val: string, extra?: string) {
    function requireSave(ok: boolean) {
      if (!ok)
        throw Error('Could not save changes. Check storage or updates in another tab, then retry.')
    }
    const all = state.current.items,
      x = acting[0],
      t = target.length === 1 ? x?.name : target.length + ' items'
    if (mode === 'rename' || mode === 'new') {
      const name = clean(val),
        parent = x ? x.parent : here
      if (name !== unique(all, space, parent, name, x?.id))
        throw Error('That name is already in use here.')
      if (x)
        requireSave(
          patch(
            x,
            { name, color: extra, date: Date.now() },
            'Renamed to ' + name,
            renameIntent(x, name, extra),
          ),
        )
      else {
        const id = uid()
        const made: Item = {
          name,
          id,
          parent,
          space,
          folder: true,
          color: extra,
          date: Date.now(),
          versions: [],
        }
        requireSave(
          save([...all, made], 'Created ' + name, id, space, false, {}, [], newFolderIntent(made)),
        )
      }
    }
    if (mode === 'move' || mode === 'copy') {
      const next = relocate(all, space, target, val || null, mode === 'copy')
      requireSave(
        save(
          next,
          (mode === 'move' ? 'Moved ' : 'Copied ') + t,
          undefined,
          space,
          false,
          {},
          [],
          mode === 'move' ? moveIntent(all, next, target, val || null) : copyIntent(all, next),
        ),
      )
    }
    if (mode === 'trash' || mode === 'purge') {
      const how = mode === 'purge' ? 'purge' : 'trash'
      const next = lifecycle(all, space, target, how)
      if (
        !save(
          next,
          mode === 'purge' ? 'Permanently deleted ' + t : 'Moved ' + t + ' to Trash',
          undefined,
          space,
          false,
          {},
          [],
          lifecycleIntent(all, target, how),
        )
      )
        return
      if (mode === 'purge') {
        const keep = new Set(next.flatMap((y) => y.versions.map((v) => v.src)))
        for (const src of new Set(all.flatMap((y) => y.versions.map((v) => v.src))))
          if (!src.startsWith('/') && !isRemoteSrc(src) && !keep.has(src))
            removeBlob(src).catch(() => notify('Could not clear local bytes.'))
      }
    }
    if (mode === 'details') {
      const tags = val
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 15)
      requireSave(patch(x, { tags }, 'Updated tags', tagsIntent(x, tags)))
    }
    finish()
    if (page === 'Apps' && slug) go('apps')
    select([])
  }
  /** After a restore: what was shared before, to share again on purpose. */
  async function showEnded(ids: string[]) {
    const s = remote.current
    if (!s) return
    const lists = await Promise.all(
      ids.map((id) => s.api.endedSharing(s.scope, id).catch(() => [] as EndedShare[])),
    )
    const shares = lists.flat()
    if (shares.length && remote.current === s) setRestored(shares)
  }
  function restore(ids: string[]) {
    pop(undefined)
    const ok = save(
      lifecycle(model.items, space, ids, 'restore'),
      'Restored ' + (ids.length === 1 ? file(ids[0])?.name : ids.length + ' items'),
      undefined,
      space,
      false,
      {},
      [],
      lifecycleIntent(model.items, ids, 'restore'),
    )
    if (ok && connected && mayManage) void settled.current.then(() => showEnded(ids))
    select([])
  }
  function star(x: Item) {
    patch(x, { star: !x.star }, x.star ? 'Removed from Starred' : 'Added to Starred', starIntent(x))
    pop(undefined)
    select([])
  }
  function dl(chosen: Item[]) {
    pop(undefined)
    if (!chosen.length || chosen.some((x) => x.trash || (publicView && !publication(x)))) {
      notify('Selection unavailable. Select files again.')
      select([])
      return
    }
    download(items.map(display), chosen.map(display))
      .then(() => notify('Download requested'))
      .catch((e) => notify(e.message))
  }
  function open(x: Item) {
    if (x.trash) {
      chooseTile(x, false)
      return
    }
    if (x.folder) go('private/' + x.id)
    else see(x.id)
  }
  function startSearch() {
    pop(undefined)
    select([])
    sidebar(false)
  }
  useEffect(() => {
    const now = Date.now()
    const next = model.items.reduce(
      (n, x) =>
        Math.min(
          n,
          x.link && x.expires && x.expires > now ? x.expires : Infinity,
          ...(x.appUses || []).map((u) => u.expires).filter((t) => t > now),
        ),
      Infinity,
    )
    if (!Number.isFinite(next)) return
    const t = setTimeout(() => refresh((n) => n + 1), Math.min(next - now + 20, 2147400000))
    return () => clearTimeout(t)
  }, [model, tick])
  const now = Date.now()
  const describe = (x: Item) => [
    ...audience(x),
    ...(collectionUses(collections, x.id).length ? ['In collection'] : []),
  ]
  const listing: Listing = {
    page,
    searching,
    scope,
    search,
    filter,
    time,
    extra,
    minSize,
    tab,
    here,
    sort,
    asc,
    collections,
    now,
  }
  const publicView = isPublicView(listing)
  const display = (x: Item): Item => shown(x, publicView)
  const { results, folders, files, ordered } = listItems(items, listing)
  const chooseTile = (x: Item, range: boolean) => {
    const index = ordered.findIndex((y) => y.id === selected.at(-1)),
      at = ordered.indexOf(x)
    select(
      range && index !== -1
        ? [
            ...new Set([
              ...selected,
              ...ordered.slice(Math.min(index, at), Math.max(index, at) + 1).map((y) => y.id),
            ]),
          ]
        : selected.includes(x.id)
          ? selected.filter((id) => id !== x.id)
          : [...selected, x.id],
    )
  }
  const doorSignIn = connected
    ? {
        signInMode: authMode,
        signIn: (dest: string, o: { join: boolean; testName?: string }) =>
          connect(dest, o.testName, o.join),
      }
    : {}
  if (ready && syncing && !publicPages.includes(section))
    return (
      <main className="center" aria-busy="true">
        <p>Opening your files…</p>
      </main>
    )
  if (!ready)
    return (
      <FrontDoor
        route="welcome"
        signed={false}
        space="personal"
        go={go}
        enter={enter}
        collect={collect}
        {...doorSignIn}
      />
    )
  const requestProps = {
    model,
    space,
    token: slug || '',
    go,
    save: (next: Item[], requests: FileRequest[], msg: string, org: Space) =>
      model === state.current && save(next, msg, undefined, org, true, { requests }),
  }
  if (connected && (section === 'drop' || section === 'gallery') && slug) {
    if (!outside?.done || outside.key !== section + '/' + slug)
      return (
        <main className="center" aria-busy="true">
          <p>Opening link…</p>
        </main>
      )
    if (section === 'gallery')
      return (
        <Gallery
          key={slug}
          token={slug}
          items={outside.gallery?.items ?? []}
          collections={outside.gallery?.collections ?? []}
          go={go}
        />
      )
    return (
      <Drop
        key={slug}
        {...requestProps}
        model={outside.drop ?? empty}
        send={(files, signal) => sendToDrop(slug, files, signal)}
      />
    )
  }
  if (section === 'drop' && slug) return <Drop key={slug} {...requestProps} />
  if (section === 'gallery' && slug)
    return <Gallery key={slug} token={slug} items={model.items} collections={collections} go={go} />
  if (isRecipient(route)) {
    const review = section === 'review'
    if (connected && (section === 'review' || section === 'public')) {
      if (!linked?.done || linked.token !== slug)
        return (
          <main className="center" aria-busy="true">
            <p>Opening link…</p>
          </main>
        )
      return (
        <Recipient
          key={route}
          item={linked.item}
          review={review}
          signed={signed}
          go={go}
          annotations={review ? linkNotes() : undefined}
        />
      )
    }
    const x = linkItem(model.items, slug || '', review, now)
    if (review && signed && x && x.space !== space)
      return (
        <main className="center">
          <Logo />
          <h1>Switch workspace to open this link</h1>
          <p>You’re in {label(space)}. The file belongs to a different workspace.</p>
          <button
            className="btn primary"
            onClick={() => {
              remember(workspaceKey, x.space)
              changeSpace(x.space)
            }}
          >
            Switch to {label(x.space)}
          </button>
          <button className="textbtn" onClick={() => go('home')}>
            Cancel
          </button>
        </main>
      )
    const original =
      review && x ? model.items.find((i) => i.id === x.id && i.space === x.space) : undefined
    return (
      <Recipient
        annotations={original && slug ? notes(original, slug) : undefined}
        key={route}
        item={x}
        review={review}
        signed={signed}
        go={go}
      />
    )
  }
  if (failed && !publicPages.includes(route.split('/')[0]) && route)
    return (
      <main className="center">
        <Logo />
        <h1>Local storage is unavailable</h1>
        <p>Allow site storage and try again. Clearing site data can erase your local files.</p>
        <button className="btn primary" onClick={() => location.reload()}>
          Try again
        </button>
        <button className="textbtn" onClick={() => go('welcome')}>
          Back to home
        </button>
      </main>
    )
  if (publicPages.includes(section) || !signed || failed)
    return (
      <FrontDoor
        key={resolved + route}
        route={failed && section === 'home' ? 'welcome' : resolved}
        signed={signed}
        space={space}
        go={go}
        enter={enter}
        collect={collect}
        {...doorSignIn}
        pending={
          section === 'signin' && route !== 'signin'
            ? route
            : section === 'start' && slug
              ? route.slice(6)
              : undefined
        }
        blocked={failed}
        message={toast}
        dismiss={() => message('')}
      />
    )
  if (section === 'save')
    return (
      <main className="center">
        <Logo />
        <h1>Save a copy to {label(space)}?</h1>
        <button className="btn primary" onClick={() => collect(slug, space)}>
          Save to Private
        </button>
        <button className="textbtn" onClick={() => go('collection')}>
          Cancel
        </button>
      </main>
    )
  const trigger = (kind: string) => (e: React.MouseEvent<HTMLButtonElement>) =>
    pop({ kind, rect: e.currentTarget.getBoundingClientRect(), opener: e.currentTarget })
  const used = quota ? quota.used : occupied(items),
    limit = quota ? quota.limit : capacity
  const shared = page === 'Shared' && !searching,
    trash = page === 'Trash' && !searching
  const home = page === 'Home' && !searching
  const manage = mayEdit && (page === 'Private' || home) && !searching
  const specialty =
    !searching &&
    [
      'Media',
      'Collections',
      'Requests',
      'Team',
      'Developers',
      'Operations',
      'Home',
      'Storage',
      'Billing',
      'Activity',
      'Webhooks',
      'Apps',
    ].includes(page)
  const inspected = file(inspectId)
  const mediaProps = {
    items,
    events,
    collections,
    open,
    notify,
    go,
    inspect: (x: Item) => inspecting(x.id),
    access: (x: Item) => ask('share', [x.id]),
    peer: (x: Item) => ask('peer', [x.id]),
    versions: (x: Item) => {
      see(x.id)
      show('versions')
    },
  }
  const saved = model.views ?? []
  const useView = (v: SavedView) => {
    closed()
    query(v.search)
    filterBy(v.filter)
    setScope(v.scope)
    since(v.time)
    sortBy(v.sort)
    direction(v.asc)
    layout(v.list)
    setCompact(v.compact)
    setExtra(v.extra)
    setMinSize(v.minSize)
    expandSearch(true)
    remember('dl33-list', v.compact ? 'compact' : v.list ? 'yes' : 'no')
    window.scrollTo(0, 0)
  }
  const hasFilters =
    extra !== 'Any access' ||
    minSize !== 'Any size' ||
    time !== 'Any time' ||
    filter !== 'All types' ||
    scope !== 'All files'
  const one = (x: Item) => (
    <Tile
      key={x.id}
      x={display(x)}
      onAccess={
        !x.folder && !x.from && !x.trash && (shared || publicView)
          ? () => ask(publicView ? 'publish' : 'share', [x.id])
          : undefined
      }
      audienceText={publicView ? 'Published v' + pinnedNumber(x) : describe(x).join(' · ')}
      accessLabel={publicView ? 'Manage publication' : 'Manage access'}
      count={items.filter((y) => y.parent === x.id && !y.trash).length}
      selected={selected.includes(x.id)}
      selecting={!!selected.length}
      list={list}
      choose={(r) => chooseTile(x, r)}
      open={() => open(x)}
      menu={(rect, opener) => pop({ kind: 'action', rect, opener, id: x.id })}
      star={() => star(x)}
    />
  )
  const picker = (kind: 'folder' | 'files', replace?: string) => {
    pop(undefined)
    if (!mayEdit) {
      notify(viewOnly)
      return
    }
    transfers.current?.pick(kind, replace)
  }
  const menuBtn = (icon: ReactNode, txt: string, fn: () => void, red = false) => (
    <button
      key={txt}
      className={'menu-row' + (red ? ' red' : '')}
      onClick={() => {
        pop(undefined)
        fn()
      }}
    >
      {icon}
      {txt}
    </button>
  )
  const previewList = (
    page === 'Media' && !searching
      ? mediaOrder.current.map(file).filter((x): x is Item => !!x)
      : home
        ? items.filter((x) => !x.from && !x.folder).sort((a, b) => b.date - a.date)
        : files
  ).filter((x) => !x.trash)
  const markRead = () => {
    read(now)
    remember('dl33-read', String(now))
    go('activity')
  }
  const menuWidth = 248
  const menuPos = menu && {
    left: Math.max(
      8,
      Math.min(
        window.innerWidth - menuWidth - 10,
        menu.kind === 'space' ? menu.rect.left : menu.rect.right - menuWidth,
      ),
    ),
    // Popup moves itself up when it would run off the screen.
    top: menu.rect.bottom + 7,
  }
  const bar = (
    <div className="tools">
      <button className="sort" aria-label={'Sort by ' + sort} onClick={trigger('sort')}>
        <ArrowDownUp size={17} />
        <span>{sort}</span>
        <ChevronDown size={16} />
      </button>
      <div className="toggle">
        <button
          onClick={() => {
            layout(false)
            setCompact(false)
            remember('dl33-list', 'no')
          }}
          aria-label="Grid view"
          aria-pressed={!list}
        >
          <Grid2X2 />
        </button>
        <button
          onClick={() => {
            layout(true)
            setCompact(false)
            remember('dl33-list', 'yes')
          }}
          aria-label="List view"
          aria-pressed={list && !compact}
        >
          <List />
        </button>
        <button
          aria-label="Compact list"
          title="Compact list"
          aria-pressed={list && compact}
          onClick={() => {
            layout(true)
            setCompact(true)
            remember('dl33-list', 'compact')
          }}
        >
          <Columns2 style={{ transform: 'rotate(90deg)' }} />
        </button>
      </div>
    </div>
  )
  return (
    <div
      className={'shell' + (side ? ' opened' : '') + (mobileSearch ? ' searching' : '')}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          if (manage) hover(true)
        }
      }}
      onDragLeave={(e) => {
        if (!e.relatedTarget) hover(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        hover(false)
        if (manage && e.dataTransfer.files.length)
          transfers.current?.add(Array.from(e.dataTransfer.files))
        else notify('Drop files inside Private or a folder.')
      }}
    >
      <IconDefs />
      {side && (
        <button
          className="shade side-shade"
          aria-label="Close navigation"
          onClick={() => sidebar(false)}
        />
      )}
      <Sidebar
        space={space}
        page={page}
        searching={searching}
        sharedCount={items.filter((x) => x.from && !x.trash).length}
        savedCount={saved.filter((v) => v.space === space).length}
        used={used}
        limit={limit}
        connected={connected}
        operator={!!remote.current?.operator}
        go={go}
        switchSpace={trigger('space')}
        openActivity={markRead}
        openViews={() => {
          sidebar(false)
          show('views')
        }}
        openSettings={() => show('settings')}
      />
      <div className="workspace-body" inert={side}>
        <Topbar
          space={space}
          side={side}
          connected={connected}
          who={who}
          online={online}
          busy={busy}
          unread={events[0]?.date > notice}
          searchRef={searchRef}
          search={search}
          searching={searching}
          hasFilters={hasFilters}
          openNav={() => sidebar(true)}
          go={go}
          openMobileSearch={() => {
            expandSearch(true)
            setTimeout(() => searchRef.current?.focus(), 10)
          }}
          closeMobileSearch={() => {
            expandSearch(false)
            clear()
          }}
          type={(value) => {
            startSearch()
            query(value)
          }}
          clear={clear}
          openFilters={() => {
            startSearch()
            show('filters')
          }}
          openTransfers={() => transfers.current?.show()}
          openActivity={markRead}
          openSettings={() => show('settings')}
          openAccount={trigger('account')}
        />
        <main className="main">
          <div className={home ? 'title-row home-title' : 'title-row'}>
            <div className="title">
              {here && !searching && (
                <button
                  className="icon"
                  onClick={() => go(folder?.parent ? 'private/' + folder.parent : 'private')}
                  aria-label="Parent folder"
                >
                  <ArrowLeft />
                </button>
              )}
              <h1>
                {searching
                  ? 'Search results'
                  : home
                    ? space === 'personal'
                      ? 'Welcome back' + (connected ? (who ? ', ' + who : '') : ', Emmanuel')
                      : label(space) + ' workspace'
                    : page === 'Billing'
                      ? 'Plan & billing'
                      : folder?.name || page}
              </h1>
            </div>
            {manage && (
              <div className="actions">
                {home && (
                  <button
                    className="icon homeTune"
                    title="Customize Home"
                    aria-label="Customize Home"
                    onClick={() => show('custom')}
                  >
                    <Settings2 />
                  </button>
                )}
                <button
                  className="btn newfolder"
                  onClick={() => ask('new', [])}
                  aria-label="New folder"
                >
                  <FolderPlus />
                  <span>New folder</span>
                </button>
                <button className="btn primary" onClick={trigger('upload')} aria-label="Upload">
                  <Upload />
                  <span>Upload</span>
                  <ChevronDown className="dropicon" />
                </button>
              </div>
            )}
            {trash && mayManage && results.length > 0 && (
              <button
                className="btn red"
                onClick={() =>
                  ask(
                    'purge',
                    results.map((x) => x.id),
                  )
                }
              >
                Empty Trash
              </button>
            )}
            {page === 'Public' && !searching && (
              <button className="btn" onClick={() => go('collections')}>
                <Library size={17} />
                Collections
              </button>
            )}
            {searching && (
              <button className="btn" aria-label="Save view" onClick={() => show('saveview')}>
                <Bookmark size={16} />
                <span className="save-text">Save view</span>
              </button>
            )}
            {searching && (
              <button className="btn" onClick={clear}>
                Clear
              </button>
            )}
          </div>
          {(!online || stranded) && (
            <div className="hint">
              {connected
                ? 'Offline · Showing your files from your last visit. Files kept offline still open.'
                : 'Offline · Your changes are local to this browser.'}
            </div>
          )}
          {here && !searching && (
            <div className="crumb">
              <button onClick={() => go('private')}>Private</button>
              {ancestry(items, here).map((y) => (
                <span key={y.id}>
                  <ChevronRight size={14} />
                  <button onClick={() => go('private/' + y.id)}>{y.name}</button>
                </span>
              ))}
            </div>
          )}
          {shared && (
            <div className="tabs">
              {(connected && space === 'cetech'
                ? ['All', 'With apps']
                : ['All', 'With me', 'By me', 'With apps']
              ).map((t) => (
                <button
                  key={t}
                  aria-pressed={tab === t}
                  onClick={() => {
                    group(t)
                    select([])
                  }}
                >
                  {t}
                </button>
              ))}
            </div>
          )}
          {!searching && !here && page === 'Private' && connected && space === 'cetech' && (
            <div className="banner">
              <Info />
              Everyone in the {label(space)} workspace can open these files. Your own files are in
              Personal.
            </div>
          )}
          {!searching && ['Shared', 'Public', 'Trash', 'Offline'].includes(page) && (
            <div className="banner">
              <Info />
              {shared
                ? connected
                  ? space === 'cetech'
                    ? 'Files this team shared outside its workspace. Files shared with you are in Personal.'
                    : 'Files people shared with you, and files you shared. Remove access from a file’s Share panel.'
                  : 'Sharing is simulated in this browser. No invitations are sent.'
                : trash
                  ? connected
                    ? 'Items here are deleted for good after 30 days. Restoring brings them back for ' +
                      (space === 'cetech' ? 'the workspace only.' : 'you only.')
                    : 'Restore items without old permissions, or delete them permanently.'
                  : page === 'Public'
                    ? connected
                      ? 'Anyone with the address can open a published version. Withdraw it at any time.'
                      : 'Published versions are local previews. No file is public on the internet.'
                    : connected
                      ? space === 'cetech'
                        ? 'Team files are not kept on this device. You can keep files from Personal offline.'
                        : 'Your own files, kept on this device to open without a connection. Files others share with you cannot be kept. Signing out removes them.'
                      : 'Offline files are stored in this browser. ' +
                        (shell
                          ? 'They are ready to open without a connection.'
                          : 'This device is still getting ready to open them offline.')}
            </div>
          )}
          {specialty ? (
            home ? (
              <Overview
                hidden={hidden}
                describe={describe}
                inspect={mediaProps.inspect}
                key={space}
                {...{ items, space, go, open, star, opened }}
                create={() => ask('new', [])}
                upload={() => picker('files')}
                access={(x) => ask('share', [x.id])}
                menu={(x, opener) =>
                  pop({ kind: 'action', id: x.id, opener, rect: opener.getBoundingClientRect() })
                }
              />
            ) : connected && (page === 'Operations' || operatorViews.includes(section)) ? (
              <Operator session={remote.current} view={section} {...{ space, go, notify }} />
            ) : section === 'costs' ||
              section === 'rates' ||
              section === 'profit' ||
              section === 'providers' ? (
              <Costs key={space} {...{ space, go, notify }} view={section} />
            ) : connected && page === 'Team' ? (
              <Team
                session={remote.current}
                space={space}
                notify={notify}
                changed={(next) => {
                  if (remote.current) knowTeam(remote.current, next)
                }}
                open={() => switchTo('cetech')}
              />
            ) : page === 'Developers' && connected ? (
              <Developers
                session={remote.current}
                notify={notify}
                practice={<ConsoleView {...{ page, space, items, go, notify }} />}
              />
            ) : page === 'Developers' || page === 'Operations' || page === 'Team' ? (
              <ConsoleView key={space + page} {...{ page, space, items, go, notify }} />
            ) : page === 'Media' ? (
              <Media
                mediaOrder={mediaOrder}
                key={space}
                {...mediaProps}
                upload={() => picker('files')}
              />
            ) : page === 'Requests' ? (
              <Requests
                key={space}
                {...requestProps}
                email={remote.current?.sendsEmail ? remote.current.email : undefined}
              />
            ) : page === 'Collections' ? (
              <Collections
                key={space}
                {...{ space, items, collections, notify }}
                save={(all, msg) =>
                  model === state.current &&
                  save(model.items, msg, undefined, space, false, { collections: all })
                }
              />
            ) : page === 'Apps' && connected ? (
              <AppsPage
                session={remote.current}
                mayEdit={mayEdit}
                preferred={mode ? undefined : slug}
                {...{ items, go, open, notify }}
                choose={(x, app) => {
                  prefer(app)
                  ask('peer', [x.id])
                }}
                changed={() => void reload().catch(() => {})}
              />
            ) : page === 'Apps' ? (
              <AppsHub
                key={space}
                {...{ items, space, go, open }}
                preferred={mode ? undefined : slug}
                access={(x) => ask('share', [x.id])}
                choose={(x, app) => {
                  prefer(app)
                  ask('peer', [x.id])
                }}
              />
            ) : page === 'Activity' ? (
              <ActivityPage {...{ events, items, open, go }} />
            ) : page === 'Webhooks' ? (
              <Webhooks key={space} session={remote.current} manager={mayManage} notify={notify} />
            ) : (
              <StoragePlan
                key={space + page}
                {...{ items, space, go, notify, quota }}
                billing={page === 'Billing'}
                loadMonths={
                  connected
                    ? async () => {
                        if (!remote.current) throw Error('Not connected')
                        return remote.current.api.usageMonths(remote.current.scope)
                      }
                    : undefined
                }
                onOpen={(id) => see(id)}
                exportBy={mayManage ? undefined : 'Only managers can export this workspace.'}
                loadExport={
                  connected
                    ? async () => {
                        if (!remote.current) throw Error('Not connected')
                        return exportItems(remote.current)
                      }
                    : undefined
                }
              />
            )
          ) : (
            <>
              {selected.length > 0 && (
                <div className="selection">
                  <button className="icon" aria-label="Cancel selection" onClick={() => select([])}>
                    <X />
                  </button>
                  <b>{selected.length} selected</b>
                  <button className="textbtn" onClick={() => select(ordered.map((x) => x.id))}>
                    Select all
                  </button>
                  <div className="grow" />
                  {trash ? (
                    <>
                      <button
                        className="icon"
                        aria-label="Restore selected"
                        title="Restore"
                        onClick={() => restore(selected)}
                      >
                        <RotateCcw />
                      </button>
                      {mayManage && (
                        <button
                          className="icon red"
                          aria-label="Delete selected forever"
                          onClick={() => ask('purge')}
                        >
                          <Trash2 />
                        </button>
                      )}
                    </>
                  ) : (
                    <>
                      <button
                        className="icon"
                        aria-label="Download selected"
                        title="Download"
                        onClick={() => dl(picked)}
                      >
                        <Download />
                      </button>
                      {mayEdit && !publicView && picked.every((x) => !x.from) && (
                        <>
                          <button
                            className="icon"
                            aria-label="Copy selected"
                            title="Copy"
                            onClick={() => ask('copy')}
                          >
                            <Copy />
                          </button>
                          <button
                            className="icon"
                            aria-label="Move selected"
                            title="Move"
                            onClick={() => ask('move')}
                          >
                            <FolderInput />
                          </button>
                          <button
                            className="icon red"
                            aria-label="Trash selected"
                            title="Move to Trash"
                            onClick={() => ask('trash')}
                          >
                            <Trash2 />
                          </button>
                        </>
                      )}
                    </>
                  )}
                </div>
              )}
              {results.length > 0 ? (
                <div className={list ? (compact ? 'rows compact3' : 'rows') : 'tiles'}>
                  {folders.length > 0 && !list && (
                    <section className="folder-section">
                      <div className="section-head">
                        <button
                          className="collapse"
                          aria-expanded={!collapsed}
                          onClick={() => fold(!collapsed)}
                        >
                          <h2>Folders</h2>
                          <ChevronDown size={17} />
                        </button>
                        {!files.length && bar}
                      </div>
                      {!collapsed && <div className="folder-grid">{folders.map(one)}</div>}
                    </section>
                  )}
                  {(!!files.length || list) && (
                    <section>
                      <div className="section-head">
                        <h2>
                          {list
                            ? 'All items'
                            : searching
                              ? 'Files (' + files.length + ')'
                              : 'Files'}
                        </h2>
                        {bar}
                      </div>
                      {list && (
                        <div className="list-head">
                          <span>Name</span>
                          <span>Access</span>
                          <span>Modified</span>
                          <span>Size</span>
                        </div>
                      )}
                      <div className="file-grid">{(list ? ordered : files).map(one)}</div>
                    </section>
                  )}
                </div>
              ) : (
                <EmptyPage
                  {...{ page, tab, searching, manage, clear }}
                  inFolder={!!here}
                  team={connected && space === 'cetech'}
                  upload={() => picker('files')}
                  openPrivate={() => go('private')}
                />
              )}
            </>
          )}
        </main>
      </div>

      <BottomDock page={page} searching={searching} inert={side} go={go} add={trigger('add')} />
      {menu && (
        <Popup style={menuPos} close={() => pop(undefined)}>
          {menu.kind === 'add' && (
            <>
              <small>
                {label(space)} · {folder?.name || 'Private'}
              </small>
              {menuBtn(<FolderPlus />, 'New folder', () => ask('new', []))}
              {menuBtn(<FilePlus2 />, 'Upload files', () => picker('files'))}
              {menuBtn(<FolderUp />, 'Upload folder', () => picker('folder'))}
              {menuBtn(<CloudUpload />, 'Transfers', () => transfers.current?.show())}
            </>
          )}
          {menu.kind === 'upload' && (
            <>
              {menuBtn(<FilePlus2 />, 'Upload files', () => picker('files'))}
              {menuBtn(<FolderUp />, 'Upload folder', () => picker('folder'))}
              {menuBtn(<CloudUpload />, 'Transfers', () => transfers.current?.show())}
              <hr />
              {!connected && <small>Local preview · 200 MB per file</small>}
            </>
          )}
          {menu.kind === 'space' && (
            <>
              <small>Switch workspace</small>
              {(connected && !team
                ? ['personal' as const]
                : ['personal' as const, 'cetech' as const]
              ).map((s) =>
                menuBtn(
                  s === space ? <Check /> : s === 'personal' ? <UserRound /> : <Building2 />,
                  label(s),
                  () => switchTo(s),
                ),
              )}
              {connected && (
                <>
                  <hr />
                  {menuBtn(<UsersRound />, team ? 'Team members' : 'Use DonLoft with a team', () =>
                    go('team'),
                  )}
                </>
              )}
            </>
          )}
          {menu.kind === 'account' && (
            <>
              <div className="profile">
                {connected ? (
                  <span className="avatar initials" aria-hidden="true">
                    {(who || '?').slice(0, 1).toUpperCase()}
                  </span>
                ) : (
                  <img className="avatar" src="/media/emmanuel.jpg" alt="" />
                )}
                <div>
                  <b>{connected ? who : 'Emmanuel'}</b>
                  <small>
                    {label(space)} · {connected ? 'AccessLobby account' : 'Local preview'}
                  </small>
                </div>
              </div>
              <hr />
              {menuBtn(<WalletCards />, 'Plan & billing', () => go('billing'))}
              {menuBtn(<Globe2 />, 'DonLoft website', () =>
                busy ? notify('Finish or cancel active transfers first.') : go('welcome'),
              )}
              {menuBtn(<Settings />, 'Settings', () => show('settings'))}
              {menuBtn(<CloudUpload />, 'Transfers', () => transfers.current?.show())}
              {menuBtn(<CircleHelp />, 'Help', () => show('help'))}
              {menuBtn(<LogOut />, 'Sign out', () => show('exit'))}
            </>
          )}
          {menu.kind === 'sort' && (
            <>
              <small>Sort by</small>
              {sorts.map((s) =>
                menuBtn(s === sort ? <Check /> : <span />, s, () => {
                  sortBy(s)
                  direction(s === 'Name' || s === 'Type')
                }),
              )}
              <hr />
              {menuBtn(
                asc ? <ArrowDown /> : <ArrowUp />,
                asc ? 'Sort descending' : 'Sort ascending',
                () => direction(!asc),
              )}
            </>
          )}
          {cur && (
            <>
              <small className="menu-name">{cur.name}</small>
              {!home &&
                menuBtn(<CheckSquare />, selected.includes(cur.id) ? 'Deselect' : 'Select', () =>
                  chooseTile(cur, false),
                )}
              {cur.trash ? (
                <>
                  {menuBtn(<RotateCcw />, 'Restore', () => restore([cur.id]))}
                  {mayManage &&
                    menuBtn(<Trash2 />, 'Delete forever', () => ask('purge', [cur.id]), true)}
                </>
              ) : (
                <>
                  {!cur.folder &&
                    !cur.from &&
                    !publicView &&
                    menuBtn(<PanelRight />, 'Inspect file', () => inspecting(cur.id))}
                  {menuBtn(<Download />, 'Download', () => dl([cur]))}
                  {menuBtn(<Star />, cur.star ? 'Remove from Starred' : 'Add to Starred', () =>
                    star(cur),
                  )}
                  {!cur.folder &&
                    !(connected && space === 'cetech') &&
                    (cur.from === undefined || cur.offline) &&
                    menuBtn(
                      <CloudCheck />,
                      cur.offline ? 'Remove from Offline' : 'Make available offline',
                      async () => {
                        if (connected) {
                          const on = !cur.offline
                          try {
                            await pinOffline(cur, on)
                            showKept()
                            // The file may have changed while its copy was downloading.
                            const old =
                              on && !state.current.items.find((y) => y.id === cur.id)?.offline
                            if (old) reload().catch(() => {})
                            notify(
                              old
                                ? 'This file just changed. Keeping its new version instead.'
                                : on
                                  ? 'Kept on this device'
                                  : 'Removed from this device',
                            )
                          } catch {
                            notify(
                              on
                                ? 'Could not keep a copy. Check your connection and storage.'
                                : 'Could not remove the copy.',
                            )
                          }
                          return
                        }
                        try {
                          if (!cur.offline) await getBlob(latest(display(cur))!.src)
                          patch(
                            cur,
                            { offline: !cur.offline },
                            cur.offline ? 'Removed from Offline' : 'Kept on this device',
                          )
                        } catch {
                          notify('Could not open the local copy.')
                        }
                      },
                    )}
                  {!cur.from &&
                    publicView &&
                    menuBtn(<Globe2 />, 'Manage publication', () => ask('publish', [cur.id]))}
                  {!cur.from && !publicView && (
                    <>
                      <hr />
                      {!cur.folder && (
                        <>
                          {menuBtn(
                            <UsersRound />,
                            describe(cur).length ? 'Manage access' : 'Share',
                            () => ask('share', [cur.id]),
                          )}
                          {menuBtn(
                            <Globe2 />,
                            cur.publicId ? 'Manage publication' : 'Publish',
                            () => ask('publish', [cur.id]),
                          )}
                          {canCompare(cur) &&
                            menuBtn(<Columns2 />, 'Compare versions', () => {
                              see(cur.id)
                              show('compare')
                            })}
                          {menuBtn(
                            <LayoutGrid />,
                            connected ? 'Give to an app' : 'Use in app',
                            () => ask('peer', [cur.id]),
                          )}
                          {!publicView &&
                            menuBtn(<History />, 'Versions', () => {
                              see(cur.id)
                              show('versions')
                            })}
                          <hr />
                        </>
                      )}
                      {menuBtn(<PenLine />, 'Rename', () => ask('rename', [cur.id]))}
                      {menuBtn(<FolderInput />, 'Move', () => ask('move', [cur.id]))}
                      {menuBtn(<Copy />, 'Copy', () => ask('copy', [cur.id]))}
                      {menuBtn(<Info />, 'Details & tags', () => ask('details', [cur.id]))}
                      {menuBtn(<Trash2 />, 'Move to Trash', () => ask('trash', [cur.id]), true)}
                    </>
                  )}
                </>
              )}
            </>
          )}
        </Popup>
      )}
      {inviteTrouble && (
        <InviteProblem
          trouble={inviteTrouble}
          email={remote.current?.email}
          verifyEmailUrl={remote.current?.verifyEmailUrl}
          signInAgain={
            remote.current?.mode === 'oidc'
              ? () => {
                  location.href = signInUrl(configuredApi, '/#invite/' + inviteTrouble.token)
                }
              : undefined
          }
          signOut={() => {
            setInviteTrouble(undefined)
            exitWorkspace(true)
          }}
          close={() => setInviteTrouble(undefined)}
        />
      )}
      {restored && (
        <RestoredDialog
          shares={restored}
          share={async (x) => {
            const s = remote.current,
              e = entries.current.get(x.fileId)
            if (!s || !e) throw Error('Reload the page and try again.')
            await s.api.grant(s.scope, e, x.principalId!, x.versionId!)
          }}
          open={(x) => {
            setRestored(undefined)
            if (x.kind === 'collection') go('collections')
            else if (x.kind === 'request') go('requests')
            else ask(x.kind === 'public' ? 'publish' : 'share', [x.fileId])
          }}
          close={() => {
            setRestored(undefined)
            void reload().catch(() => {})
          }}
        />
      )}
      {connected && mode === 'peer' && acting[0] && remote.current && (
        <HandOver
          session={remote.current}
          item={acting[0]}
          preferred={preferredApp}
          close={closeAction}
          done={(message) => {
            closeAction()
            notify(message)
            void reload().catch(() => {})
          }}
          go={(dest) => {
            closeAction()
            go(dest)
          }}
        />
      )}
      {mode && !(connected && mode === 'peer') && (mode === 'new' || acting.length > 0) && (
        <Actions
          people={
            connected &&
            mode === 'share' &&
            remote.current &&
            entries.current.get(acting[0]?.id) ? (
              <RemotePeople
                session={remote.current}
                entry={entries.current.get(acting[0].id)!}
                item={acting[0]}
                notify={notify}
                changed={() => void reload().catch(() => {})}
              />
            ) : undefined
          }
          collections={collections}
          mode={mode}
          preferredApp={preferredApp}
          all={items}
          chosen={acting}
          close={closeAction}
          apply={apply}
          patch={(p, msg, intents) => patch(acting[0], p, msg, intents)}
        />
      )}
      {active && !active.trash && (!publicView || publication(active)) && (
        <Preview
          key={active.id}
          annotations={publicView ? undefined : notes(active)}
          initialVersions={modal === 'versions'}
          initialCompare={modal === 'compare'}
          onCompareAction={(snapshot, ids, target, kind, days, comments) => {
            const item = state.current.items.find((x) => x.id === active.id && x.space === space)
            if (!item || publicView) throw Error('Return to the original file to continue.')
            const change = comparisonChange(
              item,
              snapshot,
              ids,
              target,
              kind,
              days,
              Date.now(),
              comments,
            )
            if (!patch(item, change.patch, change.message, change.intents))
              throw Error('Could not save this change. Check local storage and reload the file.')
            return { ...item, ...change.patch }
          }}
          readOnly={publicView}
          item={display(active)}
          onClose={() => {
            see('')
            show('')
          }}
          onShare={() => {
            show('')
            ask('share', [active.id])
          }}
          onStar={() => star(active)}
          // A connected file's history says what is there already: no editing before it is known.
          onDescribe={
            publicView || (connected && !history.current.has(active.id))
              ? undefined
              : (v, about) => describeVersion(active.id, v, about)
          }
          onPeer={() => {
            show('')
            ask('peer', [active.id])
          }}
          notify={notify}
          onUpload={() => {
            see('')
            show('')
            picker('files', active.id)
          }}
          onRestore={(v) => {
            patch(
              active,
              {
                date: Date.now(),
                versions: [...active.versions, { ...v, id: uid(), by: 'You', date: Date.now() }],
              },
              'Restored as a new version',
              restoreVersionIntent(active, v),
            )
          }}
          onNavigate={
            previewList.length > 1
              ? (d) => {
                  see(
                    previewList[
                      (previewList.indexOf(active) + d + previewList.length) % previewList.length
                    ].id,
                  )
                  show('')
                }
              : undefined
          }
        />
      )}
      {inspected && !inspected.trash && (
        <Inspector key={inspected.id} x={inspected} close={() => inspecting('')} {...mediaProps} />
      )}
      {modal === 'views' && (
        <ViewLibrary
          close={() => show('')}
          views={saved.filter((v) => v.space === space)}
          apply={useView}
          remove={(id) =>
            save(model.items, 'Removed saved view', undefined, space, false, {
              views: saved.filter((v) => v.id !== id),
            })
          }
          create={() => show('filters')}
        />
      )}
      {modal === 'saveview' && (
        <Modal title="Save view" close={() => show('')}>
          <form
            className="save3"
            onSubmit={(e) => {
              e.preventDefault()
              const name = viewName.trim()
              if (!name) return
              const v = {
                name,
                id: uid(),
                search,
                filter,
                scope,
                time,
                sort,
                asc,
                list,
                compact,
                extra,
                minSize,
                space,
              }
              if (
                save(model.items, 'View saved in ' + label(space), undefined, space, false, {
                  views: [v, ...saved],
                })
              ) {
                nameView('')
                show('')
              }
            }}
          >
            <p>
              Reopen these search terms, filters, layout and sort order from Saved views in{' '}
              {label(space)}. Matching files update automatically.
            </p>
            <input
              aria-label="View name"
              placeholder="Name"
              value={viewName}
              maxLength={56}
              onChange={(e) => nameView(e.target.value)}
              required
            />
            <footer>
              <button type="button" className="btn" onClick={() => show('')}>
                Cancel
              </button>
              <button disabled={!viewName.trim()} className="btn primary">
                Save view
              </button>
            </footer>
          </form>
        </Modal>
      )}
      {modal === 'custom' && (
        <HomeTools
          {...{ start, hidden }}
          close={() => show('')}
          save={(dest, h) => {
            setStart(dest)
            setHidden(h)
            remember('dl33-start', dest)
            remember('dl33-hide', JSON.stringify(h))
            show('')
          }}
        />
      )}
      {modal === 'filters' && (
        <SearchFilters
          type={{ value: filter, set: filterBy }}
          size={{ value: minSize, set: setMinSize }}
          access={{ value: extra, set: setExtra }}
          time={{ value: time, set: since }}
          scope={{ value: scope, set: setScope }}
          reset={clear}
          close={() => show('')}
        />
      )}

      {modal === 'exit' && (
        <SignOutDialog
          connected={connected}
          busy={busy}
          signOut={exitWorkspace}
          openSettings={() => show('settings')}
          close={() => show('')}
        />
      )}
      {(modal === 'settings' || modal === 'help') && (
        <Modal title={modal === 'help' ? 'Help' : 'Settings'} close={() => show('')}>
          <SettingsContent
            {...{ modal, show, go, dark, install, shell, busy, notify }}
            account={connected ? who : undefined}
            change={() => {
              theme(!dark)
              remember('dl33-dark', dark ? 'no' : 'yes')
            }}
            reset={async () => {
              try {
                await resetLocalData()
                location.hash = 'welcome'
                location.reload()
              } catch {
                notify('Could not clear local data.')
              }
            }}
          />
        </Modal>
      )}
      <Transfers
        ref={transfers}
        space={space}
        parent={here}
        commit={commit}
        send={connected ? sendFile : undefined}
        notify={notify}
        onBusy={loading}
      />
      {drag && (
        <div className="drop">
          <CloudUpload />
          Drop to upload to {folder?.name || 'Private'}
        </div>
      )}
      {updated && (
        <div className="toast" role="status">
          A new version of DonLoft is ready.
          <button className="btn" onClick={() => location.reload()}>
            Reload
          </button>
        </div>
      )}
      {toast && (
        <div className="toast" role="status">
          {toast}
          <button aria-label="Dismiss" onClick={() => message('')}>
            <X size={18} />
          </button>
        </div>
      )}
    </div>
  )
}
