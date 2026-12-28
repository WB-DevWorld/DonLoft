// The workspace sidebar: brand, workspace switcher, page groups, saved views and the storage meter.
// Moved out of the main page (App.tsx) unchanged.
import { useEffect, useRef, useState, type MouseEvent } from 'react'
import {
  Activity,
  Bookmark,
  Building2,
  ChevronDown,
  ChevronsUpDown,
  Clock3,
  Cloud,
  CloudCheck,
  Ellipsis,
  FolderClosed,
  Gauge,
  Globe2,
  HardDrive,
  House,
  Images,
  Inbox,
  Info,
  LayoutGrid,
  Plus,
  Library,
  Send,
  Shield,
  Star,
  Terminal,
  Trash2,
  UserRound,
  UsersRound,
  WalletCards,
} from 'lucide-react'
import { label } from '../lib/model'
import { bytes, type Page, type Space } from '../lib/types'
import { Logo } from './Visual'

export const nav: [Page, typeof Star][] = [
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
  ['Home', House],
  ['Billing', WalletCards],
  ['Media', Images],
  ['Collections', Library],
  ['Requests', Inbox],
  ['Developers', Terminal],
  ['Team', Shield],
  ['Operations', Gauge],
]
/** A page, or what this person sent: the Shared page from their side. */
export type Place = Page | 'Sent'
/** The pages behind each entry of the menu. Every other page is under More. */
const behind: { name: string; icon: typeof Star; pages: Place[] }[] = [
  { name: 'Home', icon: House, pages: ['Home'] },
  {
    name: 'Files',
    icon: FolderClosed,
    pages: ['Private', 'Shared', 'Recent', 'Starred', 'Offline', 'Media', 'Trash'],
  },
  { name: 'Sent', icon: Send, pages: ['Sent', 'Public', 'Collections'] },
  { name: 'Requests', icon: Inbox, pages: ['Requests'] },
  { name: 'Team', icon: Shield, pages: ['Team'] },
]
const pagesOf = (name: string) => behind.find((x) => x.name === name)!.pages
const others: Page[] = ['Activity', 'Apps', 'Storage', 'Billing', 'Developers', 'Operations']
const iconOf = (at: Place) => (at === 'Sent' ? Send : nav.find(([n]) => n === at)![1])
const words: Partial<Record<Place, string>> = {
  Sent: 'People and links',
  Billing: 'Plan & billing',
}

/** The other pages of the same menu entry, above their content. */
export function PlaceTabs(p: {
  at: Place
  sharedCount: number
  savedCount: number
  go: (dest: string) => void
  openViews: () => void
}) {
  const entry = behind.find((x) => x.pages.includes(p.at))
  if (!entry || entry.pages.length < 2) return null
  return (
    <nav className="places" aria-label={'Pages in ' + entry.name}>
      {entry.pages.map((x) => {
        const Icon = iconOf(x)
        return (
          <button
            key={x}
            aria-current={x === p.at ? 'page' : undefined}
            onClick={() => p.go(x.toLowerCase())}
          >
            <Icon />
            {words[x] ?? x}
            {x === 'Shared' && p.sharedCount > 0 && <span className="badge">{p.sharedCount}</span>}
          </button>
        )
      })}
      {entry.name === 'Files' && (
        <button onClick={p.openViews}>
          <Bookmark />
          Saved views
          {p.savedCount > 0 && <span className="badge">{p.savedCount}</span>}
        </button>
      )}
    </nav>
  )
}

export function Sidebar(p: {
  space: Space
  page: Place
  /** Opened over the page, on a small screen. */
  over: boolean
  searching: boolean
  /** Lines in the list of what waits for this person. */
  waitingCount: number
  used: number
  limit: number
  connected: boolean
  /** Operations holds company figures: on the real server only DonLoft's operators get it. */
  operator: boolean
  go: (dest: string) => void
  switchSpace: (e: MouseEvent<HTMLButtonElement>) => void
  openActivity: () => void
  openSettings: () => void
}) {
  const inOthers = !p.searching && (others as Place[]).includes(p.page)
  const [more, showMore] = useState<boolean>()
  // Opened over the page on a phone, it shows everything at once: one press fewer.
  const open = more ?? (inOthers || p.over)
  // The list is taller than most screens: bring the open page into view.
  const list = useRef<HTMLElement>(null)
  useEffect(() => {
    list.current?.querySelector('[aria-current=page]')?.scrollIntoView({ block: 'nearest' })
  }, [p.page, p.searching])
  return (
    <aside className="sidebar">
      <button className="brand" onClick={() => p.go('home')}>
        <Logo />
      </button>
      <button
        className="workspace"
        onClick={p.switchSpace}
        aria-label={label(p.space) + ', switch workspace'}
      >
        <span className="spaceIcon">{p.space === 'personal' ? <UserRound /> : <Building2 />}</span>
        {label(p.space)}
        <ChevronsUpDown size={16} className="push" />
      </button>
      <nav ref={list}>
        <div>
          {behind.map(({ name, icon: Icon, pages }) => (
            <button
              key={name}
              aria-current={!p.searching && pages.includes(p.page) ? 'page' : undefined}
              onClick={() => p.go(pages[0]!.toLowerCase())}
            >
              <Icon />
              {name}
              {name === 'Home' && p.waitingCount > 0 && (
                <span className="badge">
                  {p.waitingCount}
                  <span className="sr-only"> waiting for you</span>
                </span>
              )}
            </button>
          ))}
        </div>
        <div>
          <button aria-expanded={open} onClick={() => showMore(!open)}>
            <Ellipsis />
            More
            <ChevronDown size={16} className={'push' + (open ? ' turned' : '')} />
          </button>
          {open &&
            others
              .filter((name) => name !== 'Operations' || !p.connected || p.operator)
              .map((name) => {
                const Icon = iconOf(name)
                return (
                  <button
                    key={name}
                    aria-current={!p.searching && p.page === name ? 'page' : undefined}
                    onClick={() =>
                      name === 'Activity' ? p.openActivity() : p.go(name.toLowerCase())
                    }
                  >
                    <Icon />
                    {words[name] ?? name}
                  </button>
                )
              })}
        </div>
      </nav>
      <div className="sidebottom">
        <button className="storage" onClick={() => p.go('storage')}>
          <span>
            <Cloud />
            Storage
          </span>
          <span className="meter">
            <i style={{ width: Math.min(100, (100 * p.used) / p.limit) + '%' }} />
          </span>
          <small>
            {bytes(p.used)} of {bytes(p.limit)} used
          </small>
        </button>
        <button className="previewNotice" onClick={p.openSettings}>
          <Info size={16} />
          {p.connected ? 'DonLoft · Settings' : 'Local preview · v0.3.3'}
        </button>
      </div>
    </aside>
  )
}

/** The phone navigation bar along the bottom of the screen. */
export function BottomDock(p: {
  page: Place
  searching: boolean
  inert: boolean
  go: (dest: string) => void
  add: (e: MouseEvent<HTMLButtonElement>) => void
}) {
  return (
    <nav className="bottom-dock" aria-label="Quick navigation" inert={p.inert}>
      {(
        [
          ['Home', House],
          ['Files', FolderClosed],
          ['Add', Plus],
          ['Sent', Send],
          ['Requests', Inbox],
        ] as const
      ).map(([name, I]) =>
        name === 'Add' ? (
          <button key="add" aria-label="Add to Private" className="dock-add" onClick={p.add}>
            <I />
          </button>
        ) : (
          <button
            key={name}
            aria-current={!p.searching && pagesOf(name).includes(p.page) ? 'page' : undefined}
            onClick={() => p.go(pagesOf(name)[0]!.toLowerCase())}
          >
            <I />
            {name}
          </button>
        ),
      )}
    </nav>
  )
}
