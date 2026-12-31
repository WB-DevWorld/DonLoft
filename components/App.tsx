// The app itself: everything but the website. Entry.tsx downloads it when it is needed.
import { useState, useRef, useEffect, useCallback } from 'react'
import {
  Library,
  Bookmark,
  Settings2,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  CloudUpload,
  FolderPlus,
  Upload,
} from 'lucide-react'
import { Item, Model, Space, uid } from '../lib/types'
import {
  category,
  label,
  unique,
  relocate,
  occupied,
  lifecycle,
  ancestry,
  capacity,
  clean,
} from '../lib/model'
import { logoUses } from '../lib/logos'
import { removeBlob, isRemoteSrc } from '../lib/blobs'
import { publication, linkItem } from '../lib/access'
import { useBackCloses, visit } from '../lib/back'
import { WaitingList } from './WaitingList'
import { FileList, SelectionBar } from './FileList'
import { PageMenu, type MenuState } from './PageMenu'
import { AccessRequests } from './AccessRequests'
import { PageNote } from './PageNote'
import { EmptyPage } from './EmptyPage'
import { Topbar } from './Topbar'
import { BottomDock, PlaceTabs, Sidebar, nav, type Place } from './Sidebar'
import { Tile, Modal, Logo, IconDefs } from './Visual'
import type { Action } from './Actions'
import type { Wanted } from './AskAccess'
import type { InviteTrouble } from './InviteProblem'
import { late, loadParts } from './Late'
import { Opening } from './Entry'
import Website from './Website'
import Transfers, { TransferRef } from './Transfers'
import { canCompare, comparisonChange } from '../lib/compare'
import { departmentOf } from '../lib/departments'
import { waysFor } from '../lib/send'
import { StaffNotice } from './StaffNotice'
import { Toast } from './Toast'
import { Overview, AppsHub } from './Workspace'
import {
  sessionKey,
  workspaceKey,
  publicPages,
  destination,
  isRecipient,
  sampleFiles,
  saveSample,
} from '../lib/journeys'
import { collectionUses } from '../lib/collections'
import { operatorViews } from '../lib/operator-views'
import type { FileRequest } from '../lib/requests'
import { startPage, type SavedView } from '../lib/views'
import { installOffer, rememberSigned } from '../lib/opening'
import { useWorkspace } from '../lib/useWorkspace'
import { useLinks } from '../lib/useLinks'
import { sorts, useFilters } from '../lib/useFilters'
import { audience, pinnedNumber } from '../lib/usage'
import {
  connected,
  exportItems,
  clearAllCopies,
  lastWorkspace,
  mayOpenSnapshot,
  forgetWorkspace,
  openSession,
  savedId,
  forgetSending,
  sendToDrop,
  signInMode,
  DEV_PERSON_KEY,
  sessionIn,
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
import { textResults, useTextSearch } from '../lib/textSearch'
import { isPublicView, listItems, shown, type Listing } from '../lib/listing'
import { DEMO_KEY, openModel, resetLocalData } from '../lib/store'
import { clearSharedIn, sharedWaiting } from '../lib/sharedIn'
import {
  ApiProblem,
  configuredApi,
  signInUrl,
  signOut,
  unanswered,
  type EndedShare,
  type Waiting,
} from '../lib/api'

/** Browser tab names for addresses whose first word is not the name of the page. */
const pageTitles: Record<string, string> = {
  billing: 'Plan & billing',
  drop: 'Send files',
  gallery: 'Collection',
  delivery: 'Files for you',
  client: 'Your page',
  integrations: 'Connected apps',
  limits: 'Workspaces and plans',
  pick: 'Choose a file',
  privacy: 'Privacy & access',
  product: 'Version history',
  tour: 'How it works',
}
const empty: Model = { items: [], events: [] }
// Only the people who run DonLoft open these pages, so nobody else downloads them.
const Operator = late(() => import('./Operator'), true)
// What a link shows to a visitor.
const Recipient = late(() => import('./FrontDoor').then((m) => m.Recipient))
const Gallery = late(() => import('./Collections').then((m) => m.Gallery))
const Delivery = late(() => import('./Delivery'))
const ClientPage = late(() => import('./ClientPage'))
const Drop = late(() => import('./Requests').then((m) => m.Drop))
// Pages and dialogs are downloaded when they are first opened, or once the file list is on the
// screen, so that opening DonLoft does not wait for them.
const SharedIn = late(() => import('./SharedIn'))
const Preview = late(() => import('./Preview'))
const SendPanel = late(() => import('./Send'))
const SendWays = late(() => import('./Send').then((m) => m.SendWays))
const SentLinks = late(() => import('./Send').then((m) => m.SentLinks))
const Receipt = late(() => import('./Receipt'))
const ClientPages = late(() => import('./ClientPages'))
const TextFound = late(() => import('./TextFound').then((m) => m.TextFound))
const SharedFolder = late(() => import('./SharedFolder'))
const Costs = late(() => import('./Costs'))
const PickPage = late(() => import('./PickPage'))
const RemotePeople = late(() => import('./RemotePeople'))
const SensitiveDialog = late(() => import('./SensitiveDialog'))
const DepartmentDialog = late(() => import('./DepartmentDialog'))
const ReviewLinks = late(() => import('./ReviewLinks'))
const PageSettings = late(() => import('./PageSettings'))
const Team = late(() => import('./Team'))
const Developers = late(() => import('./Developers'))
const Webhooks = late(() => import('./Webhooks'))
const StoragePlan = late(() => import('./StoragePlan'))
const AppsPage = late(() => import('./AppsPage'))
const HandOver = late(() => import('./AppsPage').then((m) => m.HandOver))
const Actions = late(() => import('./Actions').then((m) => m.Actions))
const Collections = late(() => import('./Collections').then((m) => m.Collections))
const ConsoleView = late(() => import('./Console').then((m) => m.ConsoleView))
const CloseAccount = late(() => import('./CloseAccount').then((m) => m.CloseAccount))
const ClosingNotice = late(() => import('./CloseAccount').then((m) => m.ClosingNotice))
const Media = late(() => import('./Media').then((m) => m.Media))
const Inspector = late(() => import('./Media').then((m) => m.Inspector))
const Requests = late(() => import('./Requests').then((m) => m.Requests))
const ReportDialog = late(() => import('./Report').then((m) => m.ReportDialog))
const RestoredDialog = late(() => import('./EndedSharing').then((m) => m.RestoredDialog))
const AskAccess = late(() => import('./AskAccess').then((m) => m.AskAccess))
const InviteProblem = late(() => import('./InviteProblem').then((m) => m.InviteProblem))
const SettingsContent = late(() => import('./Pages').then((m) => m.SettingsContent))
const ActivityPage = late(() => import('./Pages').then((m) => m.ActivityPage))
const HomeTools = late(() => import('./Tools3').then((m) => m.HomeTools))
const ViewLibrary = late(() => import('./Tools3').then((m) => m.ViewLibrary))
const SaveView = late(() => import('./SaveView').then((m) => m.SaveView))
const SearchFilters = late(() => import('./SearchFilters').then((m) => m.SearchFilters))
const SignOutDialog = late(() => import('./SignOut').then((m) => m.SignOutDialog))
const LeaveShared = late(() => import('./LeaveShared').then((m) => m.LeaveShared))

export default function App() {
  const [route, setRoute] = useState(''),
    [ready, init] = useState(false),
    [failed, fail] = useState(false)
  const [preferredApp, prefer] = useState('')
  const [opened, track] = useState<string[]>([])
  const [menu, pop] = useState<MenuState>(),
    [side, sidebar] = useState(false),
    [modal, show] = useState(''),
    [view, see] = useState(''),
    [busy, loading] = useState(false)
  const [selected, select] = useState<string[]>([]),
    [target, choose] = useState<string[]>([]),
    [mode, action] = useState<Action>()
  const filters = useFilters(),
    { search, filter, time, scope, extra, minSize, sort, asc, list, compact } = filters,
    { query, filterBy, since, setScope, setExtra, setMinSize } = filters,
    { sortBy, direction, layout, setCompact, hasFilters, searching } = filters
  const [chosen, group] = useState(''),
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
    // When this person last looked at the activity of each workspace.
    [notice, read] = useState<Record<Space, number>>({ personal: 0, cetech: 0 })
  /** Show a short message. `stay` keeps it until it is dismissed or replaced. */
  const notify = useCallback((s: string, stay = false) => {
    clearTimeout(timer.current)
    message(s)
    // Long enough to read: about 15 characters a second, and never under 5 seconds.
    if (!stay) timer.current = setTimeout(() => message(''), Math.max(5000, 1500 + s.length * 65))
  }, [])
  const workspace = useWorkspace({
    page: route,
    // Sharing names versions by number, so it needs the history as much as the preview does.
    view: view || (mode === 'share' && target.length === 1 ? target[0]! : ''),
    online,
    busy,
    notify,
    closed: () => closed(),
    remember,
  })
  const {
      model,
      state,
      putModel,
      space,
      changeSpace,
      signed,
      setSigned,
      remote,
      entries,
      history,
    } = workspace,
    { who, setWho, syncing, setSyncing, stranded, strand } = workspace,
    { quota, team, setTeam, attach, knowTeam, reload, openSpace, waiting, seen } = workspace,
    {
      settled,
      saving,
      save,
      patch,
      notes,
      describeVersion,
      toggleOffline,
      sendFile,
      forgetUpload,
      commit,
    } = workspace,
    { mayEdit, mayChange, mayManage, mayExport, viewOnly, suspended, closesAt } = workspace
  /** For the places that take one file on the spot. Answers with its ID. */
  const sendToPrivate = (f: File, signal: AbortSignal) =>
    sendFile(f, { parent: null, path: f.name }, () => {}, signal)
  const items = model.items.filter((x) => x.space === space),
    events = model.events.filter((e) => e.space === space)
  const [start, setStart] = useState('Home')
  const [hidden, setHidden] = useState<string[]>([])
  const mediaOrder = useRef<string[]>([])
  const [inspectId, inspecting] = useState('')
  // A file someone shared with this person, being reported to DonLoft.
  const [reporting, report] = useState<Item>()
  const [viewName, nameView] = useState('')
  const collections = model.collections ?? []
  const resolved = !route && signed ? startPage(start) : destination(route, signed)
  const [section, slug] = resolved.split('/'),
    page = operatorViews.includes(section)
      ? 'Operations'
      : section === 'webhooks'
        ? 'Webhooks'
        : section === 'sent'
          ? 'Shared'
          : nav.find(([n]) => n.toLowerCase() === section)?.[0] || 'Private'
  const place: Place = section === 'sent' ? 'Sent' : page
  // What I sent is the Shared page from my side. In a team nothing there is shared with me.
  const tab = chosen || (place === 'Sent' && space === 'personal' ? 'By me' : 'All')
  // shared/<access>[/<folder inside it>]
  const [, , inside] = resolved.split('/')
  const { linked, linkNotes, outside, unlock, answer } = useLinks(section, slug, notify)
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
        () => notify('What was shared with you is ready under Shared'),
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
  // A link to one item: open it where I have it, or offer to ask for access.
  const opening = useRef('')
  const [wanted, want] = useState<Wanted>()
  useEffect(() => {
    const s = remote.current
    if (section !== 'open') opening.current = ''
    if (!connected || !signed || !s || syncing || section !== 'open' || !slug) return
    if (opening.current === slug) return
    opening.current = slug
    const mine = async () => {
      const scopes = [s.scope, s.team?.scope, ...(await s.api.scopes()).map((x) => x.id)]
      for (const scope of new Set(scopes)) {
        const e = scope && (await s.api.item(scope, slug).catch(() => undefined))
        if (!e || e.trashedAt) continue
        if (scope !== s.scope) await openSpace(scope === s.team?.scope ? 'cetech' : 'personal')
        go(
          e.kind === 'folder'
            ? 'private/' + e.id
            : e.parentId
              ? 'private/' + e.parentId
              : 'private',
        )
        if (e.kind === 'file') see(e.id)
        return true
      }
    }
    void (async () => {
      try {
        if (await mine()) return
        const x = await s.api.findShared(slug)
        if (s.space !== 'personal') await openSpace('personal')
        else await reload()
        if (x.kind === 'file' && !x.folderId) {
          const direct = state.current.items.find((y) => y.share?.access === x.accessId)
          go(direct && !direct.folder ? 'shared' : 'shared/' + x.accessId)
          if (direct && !direct.folder) see(direct.id)
        } else go('shared/' + x.accessId + (x.folderId ? '/' + x.folderId : ''))
      } catch (e) {
        go('shared')
        if (e instanceof ApiProblem && e.status === 404) want({ about: { itemId: slug } })
        else notify((e as Error).message)
      }
    })()
  })
  const folder =
    (page === 'Private' &&
      items.find(
        (x) => (x.id === slug || (!!slug && x.id === savedId(slug))) && x.folder && !x.trash,
      )) ||
    undefined
  const here = folder?.id || null
  // A folder opened before the server had saved it: go on under the ID it has there.
  useEffect(() => {
    if (!folder || !slug || folder.id === slug) return
    window.history.replaceState(window.history.state, '', '#private/' + folder.id)
    setRoute('private/' + folder.id)
  }, [folder, slug])
  // Files that arrived in the open folder are seen now.
  const arrived = here && waiting.find((w) => w.kind === 'files' && w.itemId === here)
  useEffect(() => {
    if (arrived && !syncing) seen(arrived)
  })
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
  useBackCloses(!!menu, () => pop(undefined))
  useBackCloses(side, () => sidebar(false))
  const clear = () => {
    select([])
    filters.clearFilters()
  }
  function go(dest: string) {
    closed()
    clear()
    group('')
    expandSearch(false)
    setRoute(dest)
    visit(dest)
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
  // What waits for this person, in the workspaces they can open here.
  const spaceOf = (scope: string): Space | undefined =>
    scope === remote.current?.home
      ? 'personal'
      : scope === remote.current?.team?.scope
        ? 'cetech'
        : undefined
  const asked = connected ? waiting.filter((w) => spaceOf(w.scopeId)) : []
  /** Open what waits, in the workspace it is in. */
  async function attend(w: Waiting) {
    const its = spaceOf(w.scopeId)
    if (!its) return
    try {
      if (its !== space) await openSpace(its)
    } catch (e) {
      notify((e as Error).message)
      return
    }
    if (w.kind === 'members') go('team')
    else if (w.kind === 'access') go('sent')
    else if (w.kind === 'files') go('private/' + w.itemId)
    else if (w.deliveryId) {
      go('receipt/sent/' + w.deliveryId)
      // Files in a sent link never change, so wanted changes stay until they are taken off.
      if (w.answer === 'approved') seen(w)
    } else if (state.current.items.some((x) => x.id === w.itemId)) {
      if (w.kind === 'answers') {
        ask('share', [w.itemId!])
        // Wanted changes stay on the list until there is a newer version.
        if (w.answer === 'approved') seen(w)
      } else {
        show('comments')
        see(w.itemId!)
      }
    } else notify('That file is not here any more.')
  }
  /** Save an example from the website as a file of one's own. */
  async function collectRemote(id: string) {
    go('private')
    if (!mayEdit) {
      notify(viewOnly)
      return
    }
    try {
      const x = sampleFiles.find((x) => x.id === id)
      if (!x) throw Error('This example is no longer available.')
      const answer = await fetch(x.versions[0].src)
      if (!answer.ok)
        throw Error('Could not open the example. Check your connection and try again.')
      const copy = new File([await answer.blob()], x.name, { type: x.versions[0].mime })
      const target = { parent: null, path: x.name }
      await sendFile(copy, target, () => {}, new AbortController().signal)
      notify('Saved ' + x.name + ' to ' + label(space) + ' / Private')
    } catch (e) {
      notify((e as Error).message)
    }
  }
  function collect(id: string, dest: Space) {
    if (connected) {
      void collectRemote(id)
      return
    }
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
  async function connect(dest: string, testName?: string, join = false) {
    const mode = await signInMode().catch((e) => {
      // Only opening a page makes the browser ask for the password in front of the site; a request
      // made by this page cannot, when the page itself came from this device's copy.
      if (e instanceof ApiProblem && e.code === 'site_password') return 'oidc'
      throw e
    })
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
  }
  /** Their own Storage page, where the export and the copy to other storage are. */
  async function saveFirst() {
    try {
      if (space !== 'personal') await openSpace('personal')
      show('')
      go('storage')
    } catch (e) {
      notify((e as Error).message)
    }
  }
  async function keepAccount() {
    await remote.current!.api.keepAccount()
    await reload()
    notify('Your account stays open. What you shared can be opened again.')
  }
  function exitWorkspace(everywhere = false) {
    if (busy) {
      notify('Finish or cancel active transfers before signing out.')
      return
    }
    void clearSharedIn()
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
      putModel({ ...state.current, items: [] })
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
      putModel(value)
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
        const last = localStorage.getItem(workspaceKey) === 'cetech' ? 'cetech' : 'personal'
        openSession(last)
          .then(async (s) => {
            remote.current = s
            if (!s) return
            attach(s)
            setWho(s.name)
            await reload({
              opened: () => {
                setSigned(true)
                setSyncing(false)
              },
            })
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
              // The first files may be on the screen already.
              setSigned(false)
              putModel({ ...state.current, items: [] })
              // The sign-in page explains this one, and what to do.
              if (e instanceof ApiProblem && e.code === 'site_password') return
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
            putModel({ ...state.current, items: last.items })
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
      const looked = Number(localStorage.getItem('dl33-read')) || 0
      read({
        personal: looked,
        cetech: Number(localStorage.getItem('dl33-read-team')) || looked,
      })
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
      group('')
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
    window.addEventListener('hashchange', hash)
    window.addEventListener('online', online)
    window.addEventListener('offline', online)
    window.addEventListener('storage', sync)
    window.addEventListener('keydown', keydown)
    window.addEventListener('beforeinstallprompt', before)
    setInstall(installOffer() ?? null)
    return () => {
      window.removeEventListener('hashchange', hash)
      window.removeEventListener('online', online)
      window.removeEventListener('offline', online)
      window.removeEventListener('storage', sync)
      window.removeEventListener('keydown', keydown)
      window.removeEventListener('beforeinstallprompt', before)
    }
  }, [])
  // Files from the phone's share menu also wait for a sign-in.
  const [sharedIn, setSharedIn] = useState(false)
  useEffect(() => {
    if (!ready || syncing) return
    void sharedWaiting().then(({ files, failed }) => {
      if (failed)
        notify(
          'Those files could not be kept on this device. Free some space, or upload them here.',
        )
      else if (files && signed) setSharedIn(true)
      else if (files && !isRecipient(route)) go('signin')
    })
    // Only when the page opens and when somebody signs in or out.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, syncing, signed])
  // The next visit opens the app at once when someone is signed in, and the website when not.
  const many = space === 'personal' && items.length > 200
  useEffect(() => {
    if (connected && !syncing) rememberSigned(signed, remote.current?.home, many)
  }, [signed, syncing, many])
  // Keeping DonLoft on the device downloads all of it, so that waits until the files are shown.
  const settledIn = connected ? signed && !syncing && !workspace.filling : ready
  useEffect(() => {
    if (!settledIn) return
    if (!('serviceWorker' in navigator) || process.env.NODE_ENV !== 'production') {
      loadParts()
      return
    }
    // A new version takes over open tabs at once. Offer a reload, so this tab does not keep
    // running old code against the new offline files.
    const hadController = Boolean(navigator.serviceWorker.controller)
    const changed = () => {
      if (hadController) setUpdated(true)
    }
    navigator.serviceWorker.addEventListener('controllerchange', changed)
    navigator.serviceWorker
      .register('/sw.js')
      .then(() => navigator.serviceWorker.ready)
      .then(() => installed(true))
      .catch(() => installed(false))
      // From the copy on the device, so this costs no second download.
      .finally(loadParts)
    return () => navigator.serviceWorker.removeEventListener('controllerchange', changed)
  }, [settledIn])
  useEffect(() => {
    // Settings and Help open over a page, so their addresses lead there and open them.
    if (!ready || !signed || (section !== 'settings' && section !== 'help')) return
    window.history.replaceState(null, '', '#home')
    setRoute('home')
    show(section)
  }, [ready, signed, section])
  useEffect(() => {
    document.documentElement.dataset.mode =
      dark &&
      signed &&
      section !== 'receipt' &&
      !publicPages.includes(section) &&
      !isRecipient(route)
        ? 'dark'
        : 'light'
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
  const [toLeave, leaving] = useState<Item>()
  const [restored, setRestored] = useState<EndedShare[]>()
  function closeAction() {
    finish()
    select([])
    if (page === 'Apps' && slug) go('apps')
  }
  const ask = (a: Action, ids = selected) => {
    pop(undefined)
    const chosen = items.filter((x) => ids.includes(x.id))
    const may = chosen.length ? chosen.every(mayChange) : mayChange(folder)
    if (!may && a !== 'details') {
      notify(viewOnly)
      return
    }
    see('')
    choose(ids)
    action(a)
  }
  // Files that were uploaded to be sent: once they are here and no other dialog is open, go on to the link.
  const [uploaded, sendNext] = useState<string[]>()
  useEffect(() => {
    if (!uploaded || mode || !uploaded.every((id) => items.some((x) => x.id === id))) return
    sendNext(undefined)
    ask('send', uploaded)
  })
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
    const looks = chosen.find((x) => x.share && (x.folder || x.share.role === 'viewer'))
    if (looks) {
      notify(
        looks.share!.role === 'viewer'
          ? looks.name + ' was shared for viewing, not for downloading.'
          : 'Open ' + looks.name + ' to download from it.',
      )
      return
    }
    import('../lib/download')
      .then((m) => m.download(items.map(display), chosen.map(display)))
      .then(() => notify('Download requested'))
      .catch((e) => notify(e.message))
  }
  const askMore = (x: Item) =>
    want({ about: { accessId: x.share!.access }, name: x.name, has: x.share!.role })
  /** A new version of a file shared with me for editing. */
  function updateShared(x: Item) {
    const s = remote.current,
      { access, item, revision } = x.share ?? {}
    if (!s || !access || !item || !revision) return
    const input = document.createElement('input')
    input.type = 'file'
    input.onchange = () => {
      const file = input.files?.[0]
      if (!file) return
      notify('Uploading a new version of ' + x.name)
      s.api
        .uploadShared(access, file, { replace: { id: item, revision } })
        .then(() => reload())
        .then(
          () => notify('Updated ' + x.name),
          (e) => notify((e as Error).message),
        )
    }
    input.click()
  }
  function open(x: Item) {
    if (x.trash) {
      chooseTile(x, false)
      return
    }
    if (x.folder) go(x.share ? 'shared/' + x.share.access : 'private/' + x.id)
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
  const { results, folders, files, ordered: named } = listItems(items, listing)
  const wording = useTextSearch(connected && online ? remote.current : null, search)
  const worded = textResults(items, listing, results, wording?.ids ?? [])
  const ordered = [...named, ...worded]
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
        signIn: (dest: string, o: { join: boolean; testName?: string }) =>
          connect(dest, o.testName, o.join),
      }
    : {}
  // The address as it was asked for: until the sign-in is known, `section` would be the sign-in page.
  if (!ready || (syncing && !(route && publicPages.includes(route.split('/')[0]!))))
    return <Opening says={signed ? 'Opening your files…' : undefined} />
  const requestProps = {
    model,
    space,
    token: slug || '',
    go,
    saving,
    save: (next: Item[], requests: FileRequest[], msg: string, org: Space) =>
      model === state.current && save(next, msg, undefined, org, true, { requests }),
  }
  if (connected && section === 'delivery' && slug)
    return <Delivery key={slug} token={slug} signed={signed} go={go} />
  if (connected && section === 'client' && slug)
    return <ClientPage key={slug} token={slug} signed={signed} go={go} />
  if (connected && section === 'receipt' && slug && signed && remote.current)
    return <Receipt key={resolved} at={resolved} session={remote.current} go={go} />
  if (connected && (section === 'drop' || section === 'gallery') && slug) {
    if (!outside?.done || outside.key !== section + '/' + slug)
      return (
        <main className="center" aria-busy="true">
          <p>Opening link…</p>
        </main>
      )
    if (outside.failed)
      return <Recipient problem={unanswered()} review={false} go={go} signed={signed} />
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
        send={(file, news, signal) => sendToDrop(slug, file, news, signal)}
        forget={(file) => forgetSending(slug, file)}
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
          token={slug}
          item={linked.item}
          problem={linked.problem}
          unlock={unlock}
          answer={answer}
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
      <Website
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
  if (connected && section === 'pick' && slug)
    return (
      <PickPage
        key={slug}
        id={slug}
        session={remote.current}
        {...{ items, space, mayEdit, openSpace }}
        spaces={[
          ['personal', label('personal')],
          ...(team ? [['cetech', label('cetech')] as [Space, string]] : []),
        ]}
        upload={sendToPrivate}
        leave={() => go('home')}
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
  const inShared = connected && page === 'Shared' && !!slug && !searching
  const sharedRoot = inShared ? items.find((x) => x.folder && x.share?.access === slug) : undefined
  const shared = page === 'Shared' && !searching && !sharedRoot,
    trash = page === 'Trash' && !searching
  const home = page === 'Home' && !searching
  const department = page === 'Private' && !searching ? departmentOf(items, here)?.name : undefined
  const manage = mayChange(home ? undefined : folder) && (page === 'Private' || home) && !searching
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
    filters.applyView(v)
    expandSearch(true)
    remember('dl33-list', v.compact ? 'compact' : v.list ? 'yes' : 'no')
    window.scrollTo(0, 0)
  }
  const one = (x: Item) => (
    <Tile
      key={x.id}
      x={display(x)}
      onAccess={
        !(x.folder && !connected) && !x.from && !x.trash && (shared || publicView)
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
    if (!mayChange(replace ? file(replace) : folder)) {
      notify(viewOnly)
      return
    }
    transfers.current?.pick(kind, replace)
  }
  const previewList = (
    page === 'Media' && !searching
      ? mediaOrder.current.map(file).filter((x): x is Item => !!x)
      : home
        ? items.filter((x) => !x.from && !x.folder).sort((a, b) => b.date - a.date)
        : [...files, ...worded]
  ).filter((x) => !x.trash)
  const markRead = () => {
    read({ ...notice, [space]: now })
    remember(space === 'cetech' ? 'dl33-read-team' : 'dl33-read', String(now))
    go('activity')
  }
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
        page={place}
        over={side}
        searching={searching}
        waitingCount={asked.length}
        used={used}
        limit={limit}
        connected={connected}
        operator={!!remote.current?.operator}
        go={go}
        switchSpace={trigger('space')}
        openActivity={markRead}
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
          unread={(events.find((e) => !connected || e.others)?.date ?? 0) > notice[space]}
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
          <div className={home ? 'title-row home-title' : 'title-row'} hidden={!!sharedRoot}>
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
                      ? (connected && !items.some((x) => !x.from) ? 'Welcome' : 'Welcome back') +
                        (connected ? (who ? ', ' + who : '') : ', Emmanuel')
                      : label(space) + ' workspace'
                    : page === 'Billing'
                      ? 'Plan & billing'
                      : folder?.name || place}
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
          {workspace.filling && (
            <div className="hint" role="status">
              Showing your first files. The rest are still loading.
            </div>
          )}
          {workspace.fillingTrash && (
            <div className="hint" role="status">
              Showing part of your Trash. The rest is still loading.
            </div>
          )}
          {workspace.unsure && online && !stranded && (
            <div className="hint" role="status">
              DonLoft stopped answering, so this list may be out of date. Checking again.
            </div>
          )}
          {(!online || stranded) && (
            <div className="hint">
              {connected
                ? 'Offline · Showing your files from your last visit. Files kept offline still open.'
                : 'Offline · Your changes are local to this browser.'}
            </div>
          )}
          {!searching && !here && !sharedRoot && (
            <PlaceTabs
              at={place}
              sharedCount={items.filter((x) => x.from && !x.trash).length}
              savedCount={saved.filter((v) => v.space === space).length}
              go={go}
              openViews={() => show('views')}
            />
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
          {inShared && !sharedRoot && ready && !syncing && (
            <div className="hint">
              {space === 'cetech'
                ? 'Folders shared with you open in Personal.'
                : 'That folder is not shared with you now.'}
            </div>
          )}
          {shared && (
            <div className="tabs">
              {(connected && space === 'cetech'
                ? ['All', 'With apps']
                : place === 'Sent'
                  ? ['By me', 'With apps']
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
          {closesAt && remote.current && (
            <ClosingNotice
              closesAt={closesAt}
              keep={keepAccount}
              save={page === 'Storage' && space === 'personal' ? undefined : saveFirst}
            />
          )}
          {connected && !searching && (
            <StaffNotice
              {...{ suspended, page, items, collections, space }}
              requests={model.requests}
            />
          )}
          {!searching && !sharedRoot && (
            <PageNote
              {...{ page, connected, space }}
              inFolder={!!here}
              department={department}
              departments={items.some((x) => x.department)}
              offlineReady={shell}
              trashDays={quota?.trashDays}
            />
          )}
          {connected && shared && remote.current && !syncing && (
            <AccessRequests
              key={remote.current.scope + page}
              session={remote.current}
              notify={notify}
              changed={() => void reload().catch(() => {})}
              news={
                waiting.find((w) => w.kind === 'access' && w.scopeId === remote.current?.scope)
                  ?.at ?? ''
              }
            />
          )}
          {sharedRoot && remote.current ? (
            <SharedFolder
              key={sharedRoot.id}
              session={remote.current}
              root={sharedRoot}
              leave={() => leaving(sharedRoot)}
              ask={() => askMore(sharedRoot)}
              report={report}
              {...{ inside, go, notify }}
            />
          ) : specialty ? (
            home ? (
              <Overview
                hidden={hidden}
                describe={describe}
                inspect={mediaProps.inspect}
                key={space}
                {...{ items, space, go, open, star, opened }}
                create={() => ask('new', [])}
                upload={() => picker('files')}
                busy={busy}
                send={
                  connected && space === 'personal' && mayChange(undefined)
                    ? (chosen) =>
                        ask(
                          'send',
                          chosen.map((x) => x.id),
                        )
                    : undefined
                }
                access={(x) => ask('share', [x.id])}
                menu={(x, opener) =>
                  pop({ kind: 'action', id: x.id, opener, rect: opener.getBoundingClientRect() })
                }
              >
                <WaitingList
                  items={asked}
                  place={(scope) =>
                    scope === remote.current?.scope ? undefined : label(spaceOf(scope)!)
                  }
                  open={(w) => void attend(w)}
                  done={seen}
                />
              </Overview>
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
                filesChanged={() => space === 'cetech' && void reload().catch(() => {})}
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
              <>
                <Requests
                  key={space}
                  {...requestProps}
                  email={remote.current?.sendsEmail ? remote.current.email : undefined}
                />
                {connected && remote.current && mayEdit && (
                  <ClientPages
                    key={'clients-' + space}
                    session={remote.current}
                    requests={(model.requests ?? []).filter((r) => r.space === space)}
                    {...{ items, notify }}
                    upload={(f) => sendToPrivate(f, new AbortController().signal)}
                    changed={() => void reload().catch(() => {})}
                  />
                )}
              </>
            ) : page === 'Collections' ? (
              <Collections
                key={space}
                {...{ space, items, collections, notify, saving }}
                session={remote.current}
                save={(all, msg) =>
                  model === state.current &&
                  save(model.items, msg, undefined, space, false, { collections: all })
                }
              />
            ) : page === 'Apps' && connected ? (
              <AppsPage
                session={remote.current}
                mayEdit={mayEdit || items.some(mayChange)}
                preferred={mode ? undefined : slug}
                {...{ items, go, open, notify }}
                choose={(x, app) => {
                  prefer(app)
                  ask('peer', [x.id])
                }}
                changed={() => void reload().catch(() => {})}
                upload={mayEdit ? sendToPrivate : undefined}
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
                cleanup={
                  connected && remote.current
                    ? {
                        session: remote.current,
                        changed: async (id) => {
                          workspace.history.current.delete(id)
                          await workspace.reload()
                        },
                      }
                    : undefined
                }
                loadMonths={
                  connected
                    ? async () => {
                        if (!remote.current) throw Error('Not connected')
                        return remote.current.api.usageMonths(remote.current.scope)
                      }
                    : undefined
                }
                onOpen={(id) => see(id)}
                session={connected ? remote.current : undefined}
                changed={() => void reload().catch(() => {})}
                exportBy={mayExport ? undefined : 'Only managers can export this workspace.'}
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
                <SelectionBar
                  count={selected.length}
                  cancel={() => select([])}
                  all={() => select(ordered.map((x) => x.id))}
                  restore={() => restore(selected)}
                  download={() => dl(picked)}
                  own={!publicView && picked.every((x) => !x.from)}
                  mayEdit={picked.every(mayChange)}
                  {...{ trash, mayManage, ask }}
                />
              )}
              {results.length > 0 ? (
                <FileList
                  key={place + here}
                  {...{ folders, files, list, compact, searching, sort }}
                  ordered={named}
                  tile={one}
                  collapsed={collapsed}
                  collapse={() => fold(!collapsed)}
                  openSort={trigger('sort')}
                  setLayout={(l) => {
                    layout(l !== 'no')
                    setCompact(l === 'compact')
                    remember('dl33-list', l)
                  }}
                />
              ) : worded.length > 0 ? null : (
                <EmptyPage
                  {...{ page, tab, searching, manage, clear }}
                  inFolder={!!here}
                  team={connected && space === 'cetech'}
                  department={department}
                  upload={() => picker('files')}
                  openPrivate={() => go('private')}
                />
              )}
              {searching && (
                <TextFound
                  files={worded}
                  complete={wording?.complete ?? true}
                  tile={one}
                  {...{ list, compact }}
                />
              )}
            </>
          )}
        </main>
      </div>

      <BottomDock page={place} searching={searching} inert={side} go={go} add={trigger('add')} />
      {menu && (
        <PageMenu
          menu={menu}
          close={() => pop(undefined)}
          folderName={folder?.name}
          teamOpen={!!team}
          home={home}
          isSelected={!!cur && selected.includes(cur.id)}
          shared={!!cur && describe(cur).length > 0}
          sort={{ by: sort, asc, set: sortBy, setAsc: direction }}
          file={cur}
          select={() => cur && chooseTile(cur, false)}
          restore={() => cur && restore([cur.id])}
          download={() => cur && dl([cur])}
          star={() => cur && star(cur)}
          offline={() => cur && toggleOffline(cur, display(cur))}
          inspect={() => cur && inspecting(cur.id)}
          report={() => cur && report(cur)}
          view={(what) => {
            if (!cur) return
            see(cur.id)
            show(what)
          }}
          showTransfers={() => transfers.current?.show()}
          leave={() => leaving(cur)}
          more={() => cur && askMore(cur)}
          update={() => cur && updateShared(cur)}
          {...{ space, switchTo, connected, who, busy, notify, go, show }}
          mayEdit={mayChange(cur)}
          {...{ mayManage, publicView, ask, picker }}
        />
      )}
      {reporting && remote.current && (
        <ReportDialog
          what="file"
          send={(body) =>
            remote.current!.api.reportShared(reporting.share!.access, {
              ...body,
              itemId: reporting.share!.item,
            })
          }
          close={() => report(undefined)}
        />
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
          ask={() => {
            setInviteTrouble(undefined)
            want({ about: { inviteToken: inviteTrouble.token } })
          }}
          close={() => setInviteTrouble(undefined)}
        />
      )}
      {wanted && remote.current && (
        <AskAccess session={remote.current} wanted={wanted} close={() => want(undefined)} />
      )}
      {toLeave && (
        <LeaveShared
          item={toLeave}
          close={() => leaving(undefined)}
          leave={async () => {
            const s = remote.current
            if (!s) throw Error('Sign in again to change this.')
            await s.api.leaveShared(toLeave.share!.access)
            leaving(undefined)
            go('shared')
            notify('Removed ' + toLeave.name + ' from your list')
            await reload()
          }}
        />
      )}
      {restored && (
        <RestoredDialog
          shares={restored}
          share={async (x) => {
            const s = remote.current,
              e = entries.current.get(x.fileId)
            if (!s || !e) throw Error('Reload the page and try again.')
            await s.api.grant(s.scope, e, x.principalId!, {
              role: x.role ?? 'downloader',
              versionId: x.versionId,
            })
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
      {connected &&
        mode === 'sensitive' &&
        remote.current &&
        entries.current.get(acting[0]?.id) && (
          <SensitiveDialog
            session={remote.current}
            entry={entries.current.get(acting[0].id)!}
            item={acting[0]}
            logos={logoUses(items, [acting[0].id])}
            mayManage={mayManage}
            close={closeAction}
            done={(message) => {
              closeAction()
              notify(message)
              void reload().catch(() => {})
            }}
          />
        )}
      {connected && mode === 'department' && remote.current && acting[0] && (
        <DepartmentDialog
          session={remote.current}
          folder={acting[0]}
          logos={logoUses(items, [acting[0].id])}
          close={closeAction}
          done={(message) => {
            closeAction()
            notify(message)
            void reload().catch(() => {})
          }}
        />
      )}
      {connected &&
        (mode === 'send' || mode === 'invite') &&
        remote.current &&
        acting.length > 0 && (
          <SendPanel
            session={remote.current}
            chosen={acting}
            way={waysFor(acting).includes(mode) ? mode : 'invite'}
            change={(w) =>
              ask(
                w,
                acting.map((x) => x.id),
              )
            }
            people={
              entries.current.get(acting[0].id) && (
                <RemotePeople
                  department={departmentOf(items, acting[0].id)?.name}
                  session={remote.current}
                  entry={entries.current.get(acting[0].id)!}
                  item={acting[0]}
                  notify={notify}
                  changed={() => void reload().catch(() => {})}
                />
              )
            }
            manage={() => ask('share', [acting[0].id])}
            notify={notify}
            changed={() => void reload().catch(() => {})}
            close={closeAction}
          />
        )}
      {mode &&
        mode !== 'sensitive' &&
        mode !== 'department' &&
        mode !== 'send' &&
        mode !== 'invite' &&
        !(connected && mode === 'peer') &&
        (mode === 'new' || acting.length > 0) && (
          <Actions
            people={
              connected &&
              mode === 'share' &&
              remote.current &&
              entries.current.get(acting[0]?.id) ? (
                <RemotePeople
                  department={departmentOf(items, acting[0].id)?.name}
                  session={remote.current}
                  entry={entries.current.get(acting[0].id)!}
                  item={acting[0]}
                  notify={notify}
                  changed={() => void reload().catch(() => {})}
                />
              ) : undefined
            }
            page={
              connected && remote.current && acting[0]?.publicId ? (
                <PageSettings
                  key={acting[0].publicId}
                  session={remote.current}
                  token={acting[0].publicId}
                  name={acting[0].publishedName || acting[0].name}
                  picture={category(acting[0]) === 'Images'}
                  notify={notify}
                />
              ) : undefined
            }
            sent={
              connected && remote.current && acting[0]?.sent ? (
                <SentLinks
                  session={remote.current}
                  itemId={acting[0].id}
                  notify={notify}
                  changed={() => void reload().catch(() => {})}
                />
              ) : undefined
            }
            ways={
              connected && !publicView && acting[0] ? (
                <SendWays
                  ways={waysFor(acting)}
                  now="publish"
                  change={(w) => ask(w, [acting[0].id])}
                />
              ) : undefined
            }
            links={
              connected && remote.current && entries.current.get(acting[0]?.id) ? (
                <ReviewLinks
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
            saving={saving}
            settled={() => settled.current}
          />
        )}
      {active && !active.trash && (!publicView || publication(active)) && (
        <Preview
          key={active.id}
          annotations={publicView ? undefined : notes(active)}
          initialVersions={modal === 'versions'}
          initialCompare={modal === 'compare'}
          initialComments={modal === 'comments'}
          onCompareAction={async (snapshot, ids, target, kind, days, comments) => {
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
            const made = { ...item, ...change.patch }
            if (!connected) return made
            // The server makes the link: show nothing before it has.
            const problem = await settled.current
            if (problem) throw Error(problem)
            const saved = state.current.items.find((x) => x.id === item.id)
            const [was, now] =
              kind === 'share' ? [made.link, saved?.link] : [made.publicId, saved?.publicId]
            if (!saved || (kind !== 'restore' && was === now && was !== item.publicId))
              throw Error('Saved, but its link did not arrive. Open Manage access to copy it.')
            return saved
          }}
          readOnly={publicView}
          item={display(active)}
          onClose={() => {
            see('')
            show('')
          }}
          onShare={() => {
            show('')
            ask(connected ? 'send' : 'share', [active.id])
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
                versions: [
                  ...active.versions,
                  { ...v, id: uid(), n: undefined, by: 'You', date: Date.now() },
                ],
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
        <SaveView
          name={{ value: viewName, set: nameView }}
          space={space}
          close={() => show('')}
          save={(name) => {
            const v = {
              ...{ name, id: uid(), search, filter, scope, time, sort, asc },
              ...{ list, compact, extra, minSize, space },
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
        />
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
      {modal === 'close-account' && remote.current && (
        <CloseAccount
          api={remote.current.api}
          close={() => show('')}
          closed={async () => {
            await reload()
            show('')
          }}
          keep={async () => {
            await keepAccount()
            show('')
          }}
          save={saveFirst}
          openApps={() => {
            show('')
            go('developers')
          }}
        />
      )}
      {(modal === 'settings' || modal === 'help') && (
        <Modal title={modal === 'help' ? 'Help' : 'Settings'} close={() => show('')}>
          <SettingsContent
            {...{ modal, show, go, dark, install, shell, busy, notify }}
            account={connected ? who : undefined}
            closesAt={closesAt}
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
      {sharedIn && (
        <SharedIn
          place={label(space)}
          mayAdd={mayChange(undefined) && !stranded}
          save={(files) => {
            transfers.current?.add(files, { space, parent: null })
            go('private')
          }}
          send={
            connected
              ? (files) => {
                  transfers.current?.add(files, { space, parent: null }, sendNext)
                  go('private')
                }
              : undefined
          }
          close={() => setSharedIn(false)}
        />
      )}
      <Transfers
        ref={transfers}
        space={space}
        parent={here}
        commit={commit}
        send={connected ? sendFile : undefined}
        forget={forgetUpload}
        largest={quota?.maxUpload}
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
      <Toast message={toast} dismiss={() => message('')} />
    </div>
  )
}
