// The workspace a person has open: its files, the server session behind them, and every way to
// change them. The demo keeps the same model in this browser and has no session. Pages read
// `model` and change it through `save` or `patch`. Moved out of the main page (App.tsx) unchanged.
import { useEffect, useRef, useState } from 'react'
import { Item, Model, Space, Version, latest } from './types'
import { together } from './together'
import type { About } from './about'
import { getBlob } from './blobs'
import { mayChange as changeable, refusedIn } from './departments'
import { label, nameTeam, unique, upload, clean } from './model'
import { annotationScope, applyAnnotation, type AnnotationAccess, type Thread } from './annotations'
import type { Quota } from '../components/StoragePlan'
import { workspaceKey } from './journeys'
import {
  connected,
  itemOf,
  clearEndedCopies,
  fileThreads,
  markKept,
  pinOffline,
  rememberWorkspace,
  loadWorkspace,
  onSessionEnded,
  onSharedEnded,
  openSession,
  plan,
  planExtras,
  run,
  savedId,
  roleIn,
  closingIn,
  standingIn,
  suspendedIn,
  sessionIn,
  teamClosed,
  teamIn,
  type RemoteSession,
  type TeamSpace,
  type Op,
} from './remote'
import { type Additions, changedModel, changedElsewhere, keepModel, undone } from './store'
import { ApiProblem, noAnswer, type Carry, type Entry, type Revision, type Waiting } from './api'

const empty: Model = { items: [], events: [] }

/** How often a page in use asks whether something changed, and at least how long after the last. */
const LOOK_MS = 30_000,
  OPENED_MS = 3_000

/** The pages that show or count everything in Trash. */
const usesTrash = (route: string) => ['trash', 'storage', 'billing'].includes(route.split('/')[0]!)

type Page = {
  /** The address of the open page. */
  page: string
  /** The file open in the preview or being shared: its version history is loaded. */
  view: string
  online: boolean
  /** Whether files are being transferred. The workspace cannot be switched meanwhile. */
  busy: boolean
  notify: (message: string, stay?: boolean) => void
  /** Close every menu, dialog and preview. */
  closed: () => void
  /** Keep a preference in this browser. */
  remember: (name: string, value: string) => void
}

/** The id of one of the person's own files, or nothing for a file shared with them. */
const ownId = (id: string) => (/^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(id) ? id : undefined)
/** The threads, with those of one file replaced. */
const withThreads = (all: Thread[], itemId: string, own: Thread[]) => [
  ...all.filter((t) => t.itemId !== itemId),
  ...own,
]

export function useWorkspace({ page, view, online, busy, notify, closed, remember }: Page) {
  const [model, setModel] = useState<Model>(empty),
    // The same model for code that runs after a wait, when `model` may be out of date.
    state = useRef<Model>(empty)
  /** Replace the model and draw it. */
  function putModel(next: Model) {
    state.current = next
    setModel(next)
  }
  const [space, changeSpace] = useState<Space>('personal')
  const [signed, setSigned] = useState(false)
  // Connected mode: the signed-in session, the server's entries and loaded version histories.
  const remote = useRef<RemoteSession | null>(null),
    entries = useRef(new Map<string, Entry>()),
    history = useRef(new Map<string, Revision[]>())
  const [who, setWho] = useState(''),
    [syncing, setSyncing] = useState(connected),
    // Connected mode without a connection: the last file list, read-only.
    [stranded, strand] = useState(false),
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
    putModel(val)
  }
  /** Take files that are no longer shared with me off the screen: these, or all of them. */
  function dropShared(ids?: string[]) {
    const gone = (x: Item) => (ids ? ids.includes(x.id) : x.from !== undefined)
    if (!state.current.items.some(gone)) return
    const val = { ...state.current, items: state.current.items.filter((x) => !gone(x)) }
    putModel(val)
    if (remote.current) rememberWorkspace(remote.current, val.items).catch(() => {})
  }
  // Changes the server has not answered yet. Links made here have no real address until then.
  const [saving, setSaving] = useState(0)
  // What waits for this person everywhere, and the state the open workspace was loaded in.
  const [waiting, setWaiting] = useState<Waiting[]>([]),
    mark = useRef<string | undefined>(undefined),
    looked = useRef(0)
  /** The rest of a large workspace is still on its way. */
  const [filling, setFilling] = useState(false)
  // How many times the workspace is being read right now.
  // What is open now, for code that runs after a wait.
  const seenNow = useRef({ page, view })
  seenNow.current = { page, view }
  /** There is more in Trash than this list holds. It is read when a page needs it. */
  const [moreTrash, setMoreTrash] = useState(false)
  const reading = useRef(0),
    // Readings get a number when they start, so that a slow one never replaces a newer list.
    started = useRef(0),
    shown = useRef(0)
  /**
   * Read the open workspace again. `quiet`: nobody asked for it, so a change made on this page
   * meanwhile wins, and the next look tries again. `opened` is called as soon as the first files
   * can be shown, before all of them are here.
   */
  async function reload(how: { quiet?: boolean; opened?: () => void } = {}) {
    reading.current++
    try {
      await load(how)
    } finally {
      reading.current--
      if (how.opened) setFilling(false)
    }
  }
  async function load({ quiet, opened }: { quiet?: boolean; opened?: () => void } = {}) {
    const s = remote.current
    if (!s) return
    const turn = ++started.current
    const before = state.current
    const known = new Set(history.current.keys())
    const { page, view: file } = seenNow.current
    let loaded
    try {
      loaded = await Promise.all([
        loadWorkspace(
          s,
          history.current,
          showKept,
          opened &&
            ((some, more) => {
              if (remote.current !== s || turn < shown.current) return
              entries.current = some.entries
              putModel({ ...state.current, items: some.items })
              setFilling(more)
              opened()
            }),
          { allTrash: usesTrash(page), file: ownId(file) },
        ),
        s.api.usage(s.scope).catch(() => undefined),
        // A team can let someone in, change what they may do, or end their access at any time.
        s.api.scopes().catch(() => undefined),
        s.api.waiting().catch(() => undefined),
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
      return load()
    }
    const [r, u, scopes, news] = loaded
    // Signed out, or signed in as someone else, while this was loading.
    if (remote.current !== s) return
    if (quiet && state.current !== before) return
    if (turn < shown.current) return
    shown.current = turn
    if (news) {
      looked.current = Date.now()
      setWaiting(news.items)
      mark.current = news.scopes.find((x) => x.scopeId === s.scope)?.mark
    }
    if (scopes && (s.space === 'personal' || teamIn(scopes))) knowTeam(s, teamIn(scopes))
    // Asked, or kept after all, perhaps on another device.
    const own = scopes?.find((x) => x.id === s.home)
    if (own) s.closesAt = own.closesAt
    if (u)
      setQuota({
        used: u.usedBytes,
        limit: u.limitBytes,
        maxUpload: u.maxUploadBytes,
        plan: u.plan,
        trashDays: u.trashDays,
      })
    setMoreTrash(r.moreTrash)
    entries.current = r.entries
    // The versions of a file opened meanwhile arrived too late for this list: keep them.
    const items = r.items.map((x) => {
      const h = history.current.get(x.id),
        e = r.entries.get(x.id)
      if (!h || !e || known.has(x.id)) return x
      if (h.some((v) => v.id === e.versionId)) return markKept([itemOf(e, h, s)])[0]!
      history.current.delete(x.id)
      return x
    })
    // The same for its answered comments.
    const now = ownId(seenNow.current.view)
    const threads =
      now && now !== file
        ? withThreads(r.threads, now, state.current.threads?.filter((t) => t.itemId === now) ?? [])
        : r.threads
    const val = {
      ...state.current,
      items,
      collections: r.collections,
      requests: r.requests,
      threads,
      events: r.events ?? state.current.events,
    }
    putModel(val)
    rememberWorkspace(s, items).catch(() => {})
    clearEndedCopies(s).catch(() => {})
  }
  /**
   * Has someone else changed anything? One small question; the workspace is read again only when
   * the answer is yes. It is asked when the person opens a page or uses this one, never on a timer:
   * that would keep an unused sign-in alive.
   */
  async function look(after: number) {
    const s = remote.current
    if (!s || document.visibilityState !== 'visible' || !navigator.onLine) return
    if (syncing || saving || busy || reading.current || Date.now() - looked.current < after) return
    looked.current = Date.now()
    try {
      const news = await s.api.waiting()
      if (remote.current !== s) return
      setWaiting(news.items)
      const now = news.scopes.find((x) => x.scopeId === s.scope)?.mark
      // Or let into a team since this page was opened.
      const joined = !s.team && news.scopes.some((x) => x.scopeId !== s.home)
      if (now !== mark.current || joined) await reload({ quiet: true })
    } catch {
      // No answer: the page stays as it is, and the next look asks again.
    }
  }
  const lookNow = useRef(look)
  useEffect(() => {
    lookNow.current = look
  })
  useEffect(() => {
    if (!connected || !signed) return
    const used = () => void lookNow.current(LOOK_MS)
    const events = ['focus', 'pointerdown', 'pointermove', 'keydown'] as const
    for (const e of events) window.addEventListener(e, used, { passive: true })
    document.addEventListener('visibilitychange', used)
    return () => {
      for (const e of events) window.removeEventListener(e, used)
      document.removeEventListener('visibilitychange', used)
    }
  }, [signed])
  /** The person opened another page of the workspace: show it as it is now. */
  useEffect(() => {
    if (connected && signed) void lookNow.current(OPENED_MS)
  }, [page, signed])
  /** Take something off my list, everything up to what was shown. */
  function seen(w: Waiting) {
    setWaiting((all) => all.filter((x) => x !== w))
    remote.current?.api.waitingSeen(w).catch(() => {
      // It was not kept: the list says so again at the next look.
      looked.current = 0
      mark.current = undefined
    })
  }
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
        putModel(val)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [view, model])
  // The list has only the open comments; the answered ones of a file come when it is opened.
  useEffect(() => {
    const s = remote.current,
      id = ownId(view)
    if (!s || !id) return
    let live = true
    fileThreads(s, id).then(
      (all) => {
        if (!live || remote.current !== s) return
        putModel({ ...state.current, threads: withThreads(state.current.threads ?? [], id, all) })
      },
      () => {},
    )
    return () => {
      live = false
    }
  }, [view, signed])
  // The rest of Trash comes when a page shows it.
  const wantsTrash = connected && moreTrash && usesTrash(page)
  useEffect(() => {
    if (!wantsTrash) return
    let timer: ReturnType<typeof setTimeout>
    const get = () => reload().catch(() => (timer = setTimeout(get, 10_000)))
    void get()
    return () => clearTimeout(timer)
  }, [wantsTrash])
  // New files wait for the virus check, usually for seconds. Look again for up to about six minutes,
  // less and less often: asking for ever would keep an unused sign-in alive.
  const looks = useRef(0)
  const checking = model.items.some((x) => latest(x)?.held === 'checking')
  useEffect(() => {
    if (!checking) {
      looks.current = 0
      return
    }
    if (looks.current >= 12) return
    const timer = setTimeout(
      () => {
        looks.current++
        reload().catch(() => {})
      },
      5000 * (1 + looks.current),
    )
    return () => clearTimeout(timer)
  }, [checking, model])
  // The sign-in ended (signed out in another app, access removed, or unused for hours): hide the files.
  useEffect(() => {
    onSessionEnded((api) => {
      if (remote.current?.api !== api) return
      remote.current = null
      putModel({ ...state.current, items: [] })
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
  /** Connected mode: open the person's own workspace or their team's. */
  async function openSpace(v: Space) {
    const s = remote.current
    if (!s) throw Error('You’re offline. You can switch workspace when DonLoft is back online.')
    if (busy) throw Error('Finish or cancel active transfers before switching workspace.')
    closed()
    const next = sessionIn(s, v)
    setSyncing(true)
    attach(next)
    putModel({ ...state.current, items: [], events: [], collections: [], requests: [] })
    remember(workspaceKey, next.space)
    try {
      await reload()
    } finally {
      setSyncing(false)
    }
  }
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
  /**
   * The latest change: resolves when the server has answered and the list is loaded again, with
   * what went wrong, or '' when the change was made.
   */
  const settled = useRef<Promise<string>>(Promise.resolve(''))
  // The list could not be read again after a change, so what is on the screen may be out of date.
  const [unsure, setUnsure] = useState(false)
  useEffect(() => {
    if (!unsure) return
    let live = true
    const look = () =>
      reload().then(
        () => live && setUnsure(false),
        () => {},
      )
    const timer = setInterval(look, 10000)
    window.addEventListener('online', look)
    return () => {
      live = false
      clearInterval(timer)
      window.removeEventListener('online', look)
    }
  }, [unsure])
  function save(
    next: Item[],
    msg: string,
    id?: string,
    s = space,
    quiet = false,
    additions: Additions = {},
    withdraw: string[] = [],
    /** The server commands this action means; without them they are worked out from the change. */
    intents?: Op[] | string,
  ) {
    if (filling) {
      const msg = 'Your files are still loading. Try again in a moment.'
      if (quiet) throw Error(msg)
      notify(msg)
      return false
    }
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
    const val = changedModel(prev, next, additions, withdraw, {
      message: msg,
      fileId: id,
      space: s,
    })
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
    putModel(val)
    const session = remote.current
    if (connected && session && all.length) {
      // Show the change at once, then settle on what the server holds.
      setSaving((n) => n + 1)
      settled.current = run(session, entries.current, all)
        .then(
          () => {
            if (!quiet) notify(msg)
            return ''
          },
          (e) => {
            const problem = noAnswer(e)
              ? 'DonLoft did not answer, so this may not have been saved. Check it before you rely on it.'
              : (e as Error).message
            // When the sign-in ended meanwhile, the message about that is the one to read.
            if (remote.current === session) notify(problem, true)
            return problem
          },
        )
        .then(async (problem) => {
          try {
            await reload()
            setUnsure(false)
          } catch {
            if (remote.current !== session) return problem
            // Nothing says how things stand now. Never leave an unconfirmed change on the screen.
            if (problem) putModel(undone(state.current, prev, val))
            setUnsure(true)
          }
          return problem
        })
        .finally(() => setSaving((n) => n - 1))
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
    putModel(val)
    notify(message)
  }
  // Several files are sent at once. Each takes its name and folders in turn, so that two never make
  // the same folder or take the same name, and one reading of the list serves all that arrived.
  const sending = useRef({ files: 0, folders: new Map<string, string>(), names: new Set<Item>() })
  const inTurn = useRef<Promise<unknown>>(Promise.resolve())
  const reloadNow = useRef(reload)
  reloadNow.current = reload
  const [refresh] = useState(() => together(() => reloadNow.current()))
  /** Connected upload: make any folders in the path, then send the file to the server. */
  async function sendFile(
    file: File,
    target: { parent: string | null; replaceId?: string; path: string },
    onProgress: (sent: number) => void,
    signal: AbortSignal,
    carry?: Carry,
  ) {
    const s = remote.current
    if (!s) throw Error('Sign in again to upload.')
    if (filling) throw Error('Your files are still loading. Try again in a moment.')
    const now = sending.current
    let name: string
    let saved: { fileId: string }
    let taken: Item | undefined
    now.files++
    try {
      if (target.replaceId) {
        const e = entries.current.get(target.replaceId)
        if (!e) throw Error('Original file unavailable.')
        name = e.name
        saved = await s.api.upload(s.scope, file, { replace: e }, onProgress, signal, carry)
        history.current.delete(e.id)
      } else {
        const place = async () => {
          const parts = target.path.split('/').map(clean),
            leaf = parts.pop()!
          let parent = target.parent
          // A folder made just now: wait until the server has it, and use its ID there.
          if (parent && !entries.current.has(parent)) {
            const problem = await settled.current
            if (problem) throw Error(problem)
            parent = savedId(parent)
          }
          for (const part of parts) {
            // Made for another file a moment ago; the list may not have it yet.
            const at = parent + '/' + part.toLowerCase(),
              made = now.folders.get(at)
            if (made) {
              parent = made
              continue
            }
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
            now.folders.set(at, e.id)
            entries.current.set(e.id, e)
            state.current = {
              ...state.current,
              items: [...state.current.items, itemOf(e, undefined, s)],
            }
            parent = e.id
          }
          const name = unique([...state.current.items, ...now.names], s.space, parent, leaf)
          taken = { id: 'sending', space: s.space, parent, name, date: 0, versions: [] }
          now.names.add(taken)
          return { name, parentId: parent }
        }
        const mine = inTurn.current.then(place)
        inTurn.current = mine.catch(() => {})
        const to = await mine
        name = to.name
        saved = await s.api.upload(s.scope, file, to, onProgress, signal, carry)
      }
      carry?.arrived?.()
      await refresh()
    } finally {
      if (taken) now.names.delete(taken)
      if (!--now.files) now.folders.clear()
    }
    notify((target.replaceId ? 'Updated ' : 'Uploaded ') + name)
    return saved.fileId
  }
  /** What arrived of a cancelled upload is removed now, not when it expires. */
  function forgetUpload(id: string) {
    const s = remote.current
    if (s) void s.api.cancelUpload(s.scope, id).catch(() => {})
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
  /** Keep a file on this device, or stop keeping it. `shownAs` is the file as this page shows it. */
  async function toggleOffline(x: Item, shownAs: Item) {
    if (connected) {
      const on = !x.offline
      try {
        await pinOffline(x, on)
        showKept()
        // The file may have changed while its copy was downloading.
        const old = on && !state.current.items.find((y) => y.id === x.id)?.offline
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
      if (!x.offline) await getBlob(latest(shownAs)!.src)
      patch(x, { offline: !x.offline }, x.offline ? 'Removed from Offline' : 'Kept on this device')
    } catch {
      notify('Could not open the local copy.')
    }
  }
  const suspended = connected ? suspendedIn(remote.current) : undefined
  const closesAt = connected ? remote.current?.closesAt : undefined
  const closing = connected ? closingIn(remote.current) : undefined
  /** A suspended or closing workspace can still be exported by whoever could before. */
  const mayExport = !connected || standingIn(remote.current) === 'owner'
  const role =
    suspended || closing
      ? 'viewer'
      : connected && space === 'cetech'
        ? (team?.role ?? 'viewer')
        : 'owner'
  const mayEdit = role !== 'viewer'
  const mayManage = role === 'owner'
  /** The same for one item, or for what is in a folder: in a department, the role there counts. */
  const mayChange = (x?: Item) => !suspended && !closing && changeable(role, x)
  const viewOnly = suspended
    ? 'DonLoft suspended this workspace. You can open and download its files, and change nothing.'
    : closing
      ? 'Your account is closing. You can open and download your files. Keep your account to change them.'
      : 'You can view files in ' + label(space) + '. Ask a workspace manager for editing access.'
  /** Why the server would refuse these changes in a team's workspace, or nothing. */
  function notAllowed(ops: Op[]) {
    // A suspended or closing workspace can only be read, whatever its folders allow.
    if (suspended || closing) return ops.some((o) => o.kind !== 'marks') ? viewOnly : ''
    return refusedIn(ops, state.current.items, roleIn(remote.current), viewOnly)
  }
  return {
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
    who,
    setWho,
    syncing,
    setSyncing,
    stranded,
    strand,
    quota,
    team,
    setTeam,
    attach,
    knowTeam,
    showKept,
    reload,
    waiting,
    seen,
    openSpace,
    settled,
    saving: saving > 0 || unsure,
    unsure,
    filling,
    /** The rest of what is in Trash is on its way. */
    fillingTrash: wantsTrash,
    save,
    patch,
    notes,
    describeVersion,
    toggleOffline,
    sendFile,
    forgetUpload,
    commit,
    mayEdit,
    mayChange,
    mayManage,
    mayExport,
    suspended,
    closesAt,
    viewOnly,
  }
}
