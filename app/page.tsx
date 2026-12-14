'use client'
import { useState, useRef, useEffect, ReactNode, useCallback } from 'react'
import {
  Activity,
  ArrowDownUp,
  ArrowLeft,
  Bell,
  Building2,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  CircleHelp,
  Cloud,
  CloudCheck,
  CloudUpload,
  Copy,
  Download,
  FilePlus2,
  Folder,
  FolderInput,
  FolderPlus,
  FolderUp,
  Globe2,
  Grid2X2,
  HardDrive,
  History,
  Info,
  LayoutGrid,
  List,
  LogOut,
  Menu,
  PenLine,
  RotateCcw,
  Search,
  Settings,
  SlidersHorizontal,
  Star,
  Trash2,
  Upload,
  UserRound,
  UsersRound,
  WifiOff,
  X,
  Clock3,
  FolderClosed,
  ArrowUp,
  ArrowDown,
} from 'lucide-react'
import { Item, Model, Page, Space, Version, latest, uid, bytes } from '../lib/types'
import {
  label,
  seed,
  unique,
  upload,
  relocate,
  category,
  types,
  occupied,
  lifecycle,
  key,
  ancestry,
  capacity,
  clean,
} from '../lib/model'
import { removeBlob, clearBlobs, getBlob } from '../lib/blobs'
import { publication, linkItem, sharedByMe } from '../lib/access'
import { download } from '../lib/download'
import { Tile, Modal, Logo, Thumb, Choice, IconDefs } from '../components/Visual'
import { Actions, Action } from '../components/Actions'
import Transfers, { TransferRef } from '../components/Transfers'
import Preview from '../components/Preview'
import { Welcome, SettingsContent, InfoPages } from '../components/Pages'

const nav: [Page, typeof Star][] = [
  ['Private', FolderClosed],
  ['Shared', UsersRound],
  ['Public', Globe2],
  ['Recent', Clock3],
  ['Starred', Star],
  ['Offline', CloudCheck],
  ['Trash', Trash2],
  ['Apps', LayoutGrid],
  ['Activity', Activity],
  ['Storage', HardDrive],
]
const groups = [nav.slice(0, 3), nav.slice(3, 7), nav.slice(7, 9)]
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
  const notify = useCallback((s: string) => {
    clearTimeout(timer.current)
    message(s)
    timer.current = setTimeout(() => message(''), 3600)
  }, [])
  const items = model.items.filter((x) => x.space === space),
    events = model.events.filter((e) => e.space === space)
  const [section, slug] = route.split('/'),
    page = nav.find(([n]) => n.toLowerCase() === section)?.[0] || 'Private'
  const folder =
    (page === 'Private' && items.find((x) => x.id === slug && x.folder && !x.trash)) || undefined
  const here = folder?.id || null
  const file = (id?: string) => items.find((x) => x.id === id)
  const active = file(view),
    acting = items.filter((x) => target.includes(x.id)),
    cur = file(menu?.id),
    picked = items.filter((x) => selected.includes(x.id))
  const searching = Boolean(
    search.trim() || filter !== 'All types' || time !== 'Any time' || scope !== 'All files',
  )
  const closed = () => {
    pop(undefined)
    sidebar(false)
    show('')
    select([])
    action(undefined)
    see('')
    choose([])
  }
  const clear = () => {
    query('')
    filterBy('All types')
    since('Any time')
    setScope('All files')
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
    } catch {
      notify('Could not save this preference. It will apply only in this tab.')
    }
  }
  const switchTo = (v: Space) => {
    remember('dl-space', v)
    changeSpace(v)
    go('private')
  }
  useEffect(() => {
    function update() {
      const data = localStorage.getItem(key)
      const value: Model = data ? JSON.parse(data) : seed()
      if (!data) localStorage.setItem(key, JSON.stringify(value))
      state.current = value
      setModel(value)
    }
    try {
      update()
      changeSpace(localStorage.getItem('dl-space') === 'cetech' ? 'cetech' : 'personal')
      layout(localStorage.getItem('dl-list') === 'yes')
      theme(localStorage.getItem('dl-dark') === 'yes')
      read(Number(localStorage.getItem('dl-read')) || 0)
    } catch {
      fail(true)
      return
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
      if (e.key !== key && e.key !== null) return
      try {
        update()
      } catch {
        fail(true)
      }
    }
    const keydown = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return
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
    if ('serviceWorker' in navigator && process.env.NODE_ENV === 'production')
      navigator.serviceWorker
        .register('/sw.js')
        .then(() => navigator.serviceWorker.ready)
        .then(() => installed(true))
        .catch(() => installed(false))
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
    document.documentElement.dataset.mode = dark ? 'dark' : 'light'
  }, [dark])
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
  function save(next: Item[], msg: string, id?: string, s = space, quiet = false) {
    const prev = state.current
    let stored: string | null
    try {
      stored = localStorage.getItem(key)
    } catch {
      const msg = 'Storage is unavailable. No change was saved.'
      if (quiet) throw Error(msg)
      notify(msg)
      return false
    }
    if (JSON.stringify(prev) !== stored) {
      const msg = 'Workspace changed in another tab. Reload and try again.'
      if (quiet) throw Error(msg)
      notify(msg)
      return false
    }
    const val = {
      items: next,
      events: [{ message: msg, date: Date.now(), fileId: id, space: s }, ...prev.events].slice(0, 300),
    }
    try {
      localStorage.setItem(key, JSON.stringify(val))
    } catch {
      const err = 'Browser storage full. Changes were not saved.'
      if (quiet) throw Error(err)
      notify(err)
      return false
    }
    state.current = val
    setModel(val)
    if (!quiet) notify(msg)
    return true
  }
  function patch(x: Item, props: Partial<Item>, msg: string) {
    save(
      state.current.items.map((y) => (y.id === x.id ? { ...y, ...props } : y)),
      msg,
      x.id,
    )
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
  const ask = (a: Action, ids = selected) => {
    pop(undefined)
    see('')
    choose(ids)
    action(a)
  }
  const finish = () => {
    action(undefined)
    choose([])
  }
  function apply(val: string, extra?: string) {
    const all = state.current.items,
      x = acting[0],
      t = target.length === 1 ? x?.name : target.length + ' items'
    if (mode === 'rename' || mode === 'new') {
      const name = clean(val),
        parent = x ? x.parent : here
      if (name !== unique(all, space, parent, name, x?.id))
        throw Error('That name is already in use here.')
      if (x) patch(x, { name, color: extra, date: Date.now() }, 'Renamed to ' + name)
      else {
        const id = uid()
        save(
          [
            ...all,
            { name, id, parent, space, folder: true, color: extra, date: Date.now(), versions: [] },
          ],
          'Created ' + name,
          id,
        )
      }
    }
    if (mode === 'move' || mode === 'copy')
      save(
        relocate(all, space, target, val || null, mode === 'copy'),
        (mode === 'move' ? 'Moved ' : 'Copied ') + t,
      )
    if (mode === 'trash' || mode === 'purge') {
      const next = lifecycle(all, space, target, mode === 'purge' ? 'purge' : 'trash')
      if (!save(next, mode === 'purge' ? 'Permanently deleted ' + t : 'Moved ' + t + ' to Trash')) return
      if (mode === 'purge') {
        const keep = new Set(next.flatMap((y) => y.versions.map((v) => v.src)))
        for (const src of new Set(all.flatMap((y) => y.versions.map((v) => v.src))))
          if (!src.startsWith('/') && !keep.has(src))
            removeBlob(src).catch(() => notify('Could not clear local bytes.'))
      }
    }
    if (mode === 'peer')
      patch(
        x,
        { apps: [...(x.apps || []), extra + ' v' + x.versions.length] },
        'Simulated ' + extra + ' handoff for ' + t + ' · v' + x.versions.length,
      )
    if (mode === 'details')
      patch(
        x,
        {
          tags: val
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
            .slice(0, 15),
        },
        'Updated tags',
      )
    finish()
    select([])
  }
  function restore(ids: string[]) {
    pop(undefined)
    save(
      lifecycle(model.items, space, ids, 'restore'),
      'Restored ' + (ids.length === 1 ? file(ids[0])?.name : ids.length + ' items'),
    )
    select([])
  }
  function star(x: Item) {
    patch(x, { star: !x.star }, x.star ? 'Removed from Starred' : 'Added to Starred')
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
      (n, x) => (x.link && x.expires && x.expires > now ? Math.min(n, x.expires) : n),
      Infinity,
    )
    if (!Number.isFinite(next)) return
    const t = setTimeout(() => refresh((n) => n + 1), Math.min(next - now + 20, 2147400000))
    return () => clearTimeout(t)
  }, [model, tick])
  const now = Date.now()
  const publicView = searching ? scope === 'Public' : page === 'Public'
  const display = (x: Item): Item => (publicView ? (publication(x) ?? { ...x, versions: [] }) : x)
  function visible(x: Item) {
    if (publicView && !publication(x)) return false
    if (searching) {
      if (x.trash) return false
      if (filter !== 'All types' && filter !== category(display(x))) return false
      if (time !== 'Any time' && now - display(x).date > parseInt(time) * 86400000) return false
      if (
        (scope === 'Starred' && !x.star) ||
        (scope === 'Offline' && !x.offline) ||
        (scope === 'Shared' && !(x.from || sharedByMe(x, now))) ||
        (scope === 'Public' && !x.publicId)
      )
        return false
      return search
        .toLowerCase()
        .trim()
        .split(/\s+/)
        .every((t) =>
          [x.name, ...(x.tags || []), x.from || '', category(x)].join(' ').toLowerCase().includes(t),
        )
    }
    if (page === 'Trash') return x.trash && !items.some((y) => y.id === x.parent && y.trash)
    if (x.trash) return false
    switch (page) {
      case 'Private':
        return !x.from && x.parent === here
      case 'Recent':
        return !x.folder
      case 'Shared':
        return (tab !== 'By me' && x.from) || (tab !== 'With me' && sharedByMe(x, now))
      case 'Public':
        return !!x.publicId
      case 'Starred':
        return !!x.star
      case 'Offline':
        return !!x.offline
      default:
        return false
    }
  }
  const results = items
    .filter(visible)
    .sort(
      (a, b) =>
        (asc ? 1 : -1) *
        (sort === 'Name'
          ? a.name.localeCompare(b.name, undefined, { numeric: true })
          : sort === 'Size'
            ? (latest(display(a))?.size || 0) - (latest(display(b))?.size || 0)
            : sort === 'Type'
              ? category(a).localeCompare(category(b))
              : (a.trash || display(a).date) - (b.trash || display(b).date)),
    )
  const folders = results.filter((x) => x.folder),
    files = results.filter((x) => !x.folder)
  const ordered = [...folders, ...files]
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
  if (failed)
    return (
      <main className="center">
        <Logo />
        <h1>Local storage is unavailable</h1>
        <p>
          Allow site storage in this browser and try again. Clearing site data can erase your local
          files.
        </p>
        <button className="btn primary" onClick={() => location.reload()}>
          Try again
        </button>
      </main>
    )
  if (!ready)
    return (
      <div className="splash">
        <Logo />
        <progress aria-label="Opening workspace" />
        <div className="loading-help">
          <p>Still waiting? Check your connection and allow site storage, then reopen DonLoft.</p>
          <a href="/" target="_top">
            Reopen DonLoft
          </a>
        </div>
      </div>
    )
  if (section === 'welcome') return <Welcome enter={() => go('private')} />
  if (section === 'review' || (section === 'public' && slug)) {
    const review = section === 'review'
    const x = linkItem(model.items, slug, review, now)
    const v = x && latest(x)
    const back = () => go(review ? 'shared' : 'public')
    return (
      <main className="center">
        <Logo />
        {!x || !v ? (
          <>
            <h1>Link unavailable</h1>
            <p>This preview has expired, was revoked or belongs to a different browser.</p>
          </>
        ) : (
          <>
            <div className="public-thumb">
              <Thumb x={x} />
            </div>
            <h1>{x.name}</h1>
            <p>
              {review ? 'Review link' : 'Published version'} · {bytes(v.size)} · Local preview only
            </p>
            <button className="btn primary" onClick={() => see(x.id)}>
              View file
            </button>
            {view && (
              <Preview
                item={x}
                readOnly
                onClose={() => see('')}
                onShare={() => {}}
                onStar={() => {}}
                onRestore={() => {}}
                onUpload={() => {}}
                onPeer={() => {}}
                notify={notify}
              />
            )}
          </>
        )}
        <button className="textbtn" onClick={back}>
          Back to DonLoft
        </button>
      </main>
    )
  }
  const trigger = (kind: string) => (e: React.MouseEvent<HTMLButtonElement>) =>
    pop({ kind, rect: e.currentTarget.getBoundingClientRect(), opener: e.currentTarget })
  const used = occupied(items)
  const shared = page === 'Shared' && !searching,
    trash = page === 'Trash' && !searching
  const manage = page === 'Private' && !searching
  const specialty = !searching && ['Storage', 'Activity', 'Apps'].includes(page)
  const hasFilters = time !== 'Any time' || filter !== 'All types' || scope !== 'All files'
  const one = (x: Item) => (
    <Tile
      key={x.id}
      x={display(x)}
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
  const previewList = files.filter((x) => !x.trash)
  const markRead = () => {
    read(now)
    remember('dl-read', String(now))
    go('activity')
  }
  const menuWidth = 248,
    menuHeight = menu?.kind === 'action' ? 525 : menu?.kind === 'sort' ? 285 : 260
  const menuPos = menu && {
    left: Math.max(
      8,
      Math.min(
        window.innerWidth - menuWidth - 10,
        menu.kind === 'space' ? menu.rect.left : menu.rect.right - menuWidth,
      ),
    ),
    top: Math.max(10, Math.min(window.innerHeight - menuHeight - 10, menu.rect.bottom + 7)),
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
            remember('dl-list', 'no')
          }}
          aria-label="Grid view"
          aria-pressed={!list}
        >
          <Grid2X2 />
        </button>
        <button
          onClick={() => {
            layout(true)
            remember('dl-list', 'yes')
          }}
          aria-label="List view"
          aria-pressed={list}
        >
          <List />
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
      <aside className="sidebar">
        <button className="brand" onClick={() => go('private')}>
          <Logo />
        </button>
        <button className="workspace" onClick={trigger('space')} aria-label="Switch workspace">
          <span className="spaceIcon">{space === 'personal' ? <UserRound /> : <Building2 />}</span>
          {label(space)}
          <ChevronsUpDown size={16} className="push" />
        </button>
        <nav>
          {groups.map((g, i) => (
            <div key={i}>
              {g.map(([name, Icon]) => (
                <button
                  key={name}
                  aria-current={!searching && page === name ? 'page' : undefined}
                  onClick={() => (name === 'Activity' ? markRead() : go(name.toLowerCase()))}
                >
                  <Icon />
                  {name}
                  {name === 'Shared' && (
                    <span className="badge">{items.filter((x) => x.from && !x.trash).length || ''}</span>
                  )}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebottom">
          <button className="storage" onClick={() => go('storage')}>
            <span>
              <Cloud />
              Storage
            </span>
            <span className="meter">
              <i style={{ width: (100 * used) / capacity + '%' }} />
            </span>
            <small>{bytes(used)} of 1 GB used</small>
          </button>
          <button className="previewNotice" onClick={() => show('settings')}>
            <Info size={16} />
            Local preview
          </button>
        </div>
      </aside>
      <div className="workspace-body" inert={side}>
        <header className="topbar">
          <button
            className="mobile icon"
            aria-label="Navigation"
            aria-expanded={side}
            onClick={() => sidebar(true)}
          >
            <Menu />
          </button>
          <button className="mobile brand" onClick={() => go('private')}>
            {space === 'personal' ? (
              <Logo />
            ) : (
              <span className="logo">
                <img src="/mark.svg" alt="DonLoft" />
                CETECH
              </span>
            )}
          </button>
          <button
            className="mobile icon msearch push"
            aria-label="Search"
            onClick={() => {
              expandSearch(true)
              setTimeout(() => searchRef.current?.focus(), 10)
            }}
          >
            <Search />
          </button>
          <div className="searchbox">
            <Search />
            <input
              ref={searchRef}
              aria-label="Search files and folders"
              placeholder="Search files and folders"
              value={search}
              onChange={(e) => {
                startSearch()
                query(e.target.value)
              }}
            />
            {searching ? (
              <button className="icon" aria-label="Clear search" onClick={clear}>
                <X />
              </button>
            ) : (
              <kbd>Ctrl K</kbd>
            )}
            <button
              className={'icon' + (hasFilters ? ' emphasis' : '')}
              title="Filter files"
              aria-label="Search filters"
              onClick={() => {
                startSearch()
                show('filters')
              }}
            >
              <SlidersHorizontal />
            </button>
          </div>
          <button
            className="mobile icon exitSearch"
            aria-label="Close search"
            onClick={() => {
              expandSearch(false)
              clear()
            }}
          >
            <X />
          </button>
          <div className="utilities">
            {!online && (
              <span title="You are offline">
                <WifiOff />
              </span>
            )}
            <button
              className="icon transfer"
              title="Transfers"
              aria-label="Transfers"
              onClick={() => transfers.current?.show()}
            >
              <CloudUpload />
              {busy && <i />}
            </button>
            <button className="icon" title="Activity" aria-label="Activity" onClick={markRead}>
              <Bell />
              {events[0]?.date > notice && <i />}
            </button>
            <button
              className="icon settings"
              title="Settings"
              aria-label="Settings"
              onClick={() => show('settings')}
            >
              <Settings />
            </button>
            <button
              className="account"
              title="Account menu"
              aria-label="Account menu"
              onClick={trigger('account')}
            >
              <img src="/media/emmanuel.jpg" alt="Emmanuel" />
            </button>
          </div>
        </header>
        <main className="main">
          <div className="title-row">
            <div className="title">
              {here && (
                <button
                  className="icon"
                  onClick={() => go(folder?.parent ? 'private/' + folder.parent : 'private')}
                  aria-label="Parent folder"
                >
                  <ArrowLeft />
                </button>
              )}
              <h1>{searching ? 'Search results' : folder?.name || page}</h1>
            </div>
            {manage && (
              <div className="actions">
                <button className="btn newfolder" onClick={() => ask('new', [])} aria-label="New folder">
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
            {trash && results.length > 0 && (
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
            {searching && (
              <button className="btn" onClick={clear}>
                Clear
              </button>
            )}
          </div>
          {!online && <div className="hint">Offline · Your changes are local to this browser.</div>}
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
              {['All', 'With me', 'By me'].map((t) => (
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
          {!searching && ['Shared', 'Public', 'Trash', 'Offline'].includes(page) && (
            <div className="banner">
              <Info />
              {shared
                ? 'Sharing is simulated in this browser. No invitations are sent.'
                : trash
                  ? 'Restore items without old permissions, or delete them permanently.'
                  : page === 'Public'
                    ? 'Published versions are local previews. No file is public on the internet.'
                    : 'Pinned files are stored in this browser. ' +
                      (shell
                        ? 'Offline shell ready.'
                        : 'The offline shell is not yet verified on this device.')}
            </div>
          )}
          {specialty ? (
            <InfoPages {...{ page, events, items, go, open, used, notify }} />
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
                      <button
                        className="icon red"
                        aria-label="Delete selected forever"
                        onClick={() => ask('purge')}
                      >
                        <Trash2 />
                      </button>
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
                      {!publicView && picked.every((x) => !x.from) && (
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
                <div className={list ? 'rows' : 'tiles'}>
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
                          {list ? 'All items' : searching ? 'Files (' + files.length + ')' : 'Files'}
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
                <div className="empty">
                  <div>
                    <Folder />
                  </div>
                  <h2>
                    {searching
                      ? 'No matching files'
                      : trash
                        ? 'Trash is empty'
                        : manage
                          ? 'This folder is empty'
                          : 'Nothing here yet'}
                  </h2>
                  <p>
                    {searching
                      ? 'Try another name or tag, or clear your filters.'
                      : manage
                        ? 'Drop files here or upload from your device.'
                        : page === 'Starred'
                          ? 'Star a file to keep it close.'
                          : page === 'Offline'
                            ? 'Use a file’s menu to pin it for offline access.'
                            : 'Your files will appear here.'}
                  </p>
                  <button
                    className="btn"
                    onClick={() => (searching ? clear() : manage ? picker('files') : go('private'))}
                  >
                    {searching ? 'Clear search' : manage ? 'Upload files' : 'Go to Private'}
                  </button>
                </div>
              )}
            </>
          )}
        </main>
      </div>

      {menu && (
        <>
          <button
            aria-label="Close menu"
            tabIndex={-1}
            className="shade"
            onClick={() => pop(undefined)}
          />
          <div
            className="popup"
            onKeyDown={(e) => {
              if (['ArrowDown', 'ArrowUp', 'Tab', 'Home', 'End'].includes(e.key)) {
                e.preventDefault()
                const opts = Array.from(e.currentTarget.querySelectorAll('button'))
                const forward = e.key === 'ArrowDown' || (e.key === 'Tab' && !e.shiftKey)
                opts[
                  e.key === 'Home'
                    ? 0
                    : e.key === 'End'
                      ? opts.length - 1
                      : (opts.indexOf(document.activeElement as HTMLButtonElement) +
                          (forward ? 1 : opts.length - 1)) %
                        opts.length
                ]?.focus()
              }
            }}
            style={menuPos}
            role="group"
            aria-label="Actions"
          >
            {menu.kind === 'upload' && (
              <>
                {menuBtn(<FilePlus2 />, 'Upload files', () => picker('files'))}
                {menuBtn(<FolderUp />, 'Upload folder', () => picker('folder'))}
                {menuBtn(<CloudUpload />, 'Transfers', () => transfers.current?.show())}
                <hr />
                <small>Local preview · 200 MB per file</small>
              </>
            )}
            {menu.kind === 'space' && (
              <>
                <small>Switch workspace</small>
                {(['personal', 'cetech'] as Space[]).map((s) =>
                  menuBtn(
                    s === space ? <Check /> : s === 'personal' ? <UserRound /> : <Building2 />,
                    label(s),
                    () => switchTo(s),
                  ),
                )}
              </>
            )}
            {menu.kind === 'account' && (
              <>
                <div className="profile">
                  <img className="avatar" src="/media/emmanuel.jpg" alt="" />
                  <div>
                    <b>Emmanuel</b>
                    <small>{label(space)} · Local preview</small>
                  </div>
                </div>
                <hr />
                {menuBtn(<Settings />, 'Settings', () => show('settings'))}
                {menuBtn(<CloudUpload />, 'Transfers', () => transfers.current?.show())}
                {menuBtn(<CircleHelp />, 'Help', () => show('help'))}
                {menuBtn(<LogOut />, 'Exit preview', () => go('welcome'))}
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
                {menuBtn(<CheckSquare />, selected.includes(cur.id) ? 'Deselect' : 'Select', () =>
                  chooseTile(cur, false),
                )}
                {cur.trash ? (
                  <>
                    {menuBtn(<RotateCcw />, 'Restore', () => restore([cur.id]))}
                    {menuBtn(<Trash2 />, 'Delete forever', () => ask('purge', [cur.id]), true)}
                  </>
                ) : (
                  <>
                    {menuBtn(<Download />, 'Download', () => dl([cur]))}
                    {menuBtn(<Star />, cur.star ? 'Remove from Starred' : 'Add to Starred', () =>
                      star(cur),
                    )}
                    {!cur.folder &&
                      menuBtn(
                        <CloudCheck />,
                        cur.offline ? 'Remove from Offline' : 'Make available offline',
                        async () => {
                          try {
                            if (!cur.offline) await getBlob(latest(display(cur))!.src)
                            patch(
                              cur,
                              { offline: !cur.offline },
                              cur.offline ? 'Removed offline pin' : 'Pinned on this device',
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
                            {menuBtn(<UsersRound />, 'Share', () => ask('share', [cur.id]))}
                            {menuBtn(<Globe2 />, cur.publicId ? 'Manage publication' : 'Publish', () =>
                              ask('publish', [cur.id]),
                            )}
                            {menuBtn(<LayoutGrid />, 'Use in app', () => ask('peer', [cur.id]))}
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
          </div>
        </>
      )}
      {mode && (mode === 'new' || acting.length > 0) && (
        <Actions
          mode={mode}
          all={items}
          chosen={acting}
          close={finish}
          apply={apply}
          patch={(p, msg) => patch(acting[0], p, msg)}
        />
      )}
      {active && !active.trash && (!publicView || publication(active)) && (
        <Preview
          key={active.id}
          initialVersions={modal === 'versions'}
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
            if (used + v.size > capacity) {
              notify('Not enough workspace storage')
              return
            }
            patch(
              active,
              {
                date: Date.now(),
                versions: [...active.versions, { ...v, id: uid(), by: 'You', date: Date.now() }],
              },
              'Restored as a new version',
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
      {modal === 'filters' && (
        <Modal title="Search filters" close={() => show('')}>
          <div className="filters">
            {(
              [
                ['Type', filter, filterBy, ['All types', 'Folders', ...types]],
                ['Modified in', time, since, ['Any time', '1 day', '7 days', '30 days']],
                ['Show', scope, setScope, ['All files', 'Shared', 'Public', 'Starred', 'Offline']],
              ] as [string, string, (v: string) => void, string[]][]
            ).map(([l, v, f, opts]) => (
              <div className="row" key={l}>
                {l}
                <Choice label={l} value={v} onChange={f} options={opts} />
              </div>
            ))}
          </div>
          <footer>
            <button
              className="btn"
              onClick={() => {
                clear()
                show('')
              }}
            >
              Reset
            </button>
            <button className="btn primary" onClick={() => show('')}>
              Show results
            </button>
          </footer>
        </Modal>
      )}
      {(modal === 'settings' || modal === 'help') && (
        <Modal title={modal === 'help' ? 'Help' : 'Settings'} close={() => show('')}>
          <SettingsContent
            {...{ modal, show, go, dark, install, shell, busy, notify }}
            change={() => {
              theme(!dark)
              remember('dl-dark', dark ? 'no' : 'yes')
            }}
            reset={async () => {
              try {
                await clearBlobs()
                localStorage.removeItem(key)
                sessionStorage.removeItem('donloft:transfers:v1')
                location.hash = 'private'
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
        notify={notify}
        onBusy={loading}
      />
      {drag && (
        <div className="drop">
          <CloudUpload />
          Drop to upload to {folder?.name || 'Private'}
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
