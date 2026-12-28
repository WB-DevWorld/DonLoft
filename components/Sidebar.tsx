// The workspace sidebar: brand, workspace switcher, page groups, saved views and the storage meter.
// Moved out of app/page.tsx unchanged.
import { useEffect, useRef, type MouseEvent } from 'react'
import {
  Activity,
  Bookmark,
  Building2,
  ChevronsUpDown,
  Clock3,
  Cloud,
  CloudCheck,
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
const groups = [
  [nav[10], ...nav.slice(0, 3)],
  [nav[12], nav[13], ...nav.slice(3, 7)],
  [nav[7], nav[14], nav[8]],
  nav.slice(15),
]

export function Sidebar(p: {
  space: Space
  page: Page
  searching: boolean
  /** Lines in the list of what waits for this person. */
  waitingCount: number
  /** Files shared with me that are not in Trash. */
  sharedCount: number
  /** Saved views in this workspace. */
  savedCount: number
  used: number
  limit: number
  connected: boolean
  /** Operations holds company figures: on the real server only DonLoft's operators get it. */
  operator: boolean
  go: (dest: string) => void
  switchSpace: (e: MouseEvent<HTMLButtonElement>) => void
  openActivity: () => void
  openViews: () => void
  openSettings: () => void
}) {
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
        {groups.map((g, i) => (
          <div key={i}>
            {i !== 0 && (
              <span className="nav-label">
                {i === 1 ? 'Library' : i === 2 ? 'Workspace' : 'Consoles'}
              </span>
            )}
            {g
              .filter(([name]) => name !== 'Operations' || !p.connected || p.operator)
              .map(([name, Icon]) => (
                <button
                  key={name}
                  aria-current={!p.searching && p.page === name ? 'page' : undefined}
                  onClick={() =>
                    name === 'Activity' ? p.openActivity() : p.go(name.toLowerCase())
                  }
                >
                  <Icon />
                  {name}
                  {name === 'Home' && p.waitingCount > 0 && (
                    <span className="badge">
                      {p.waitingCount}
                      <span className="sr-only"> waiting for you</span>
                    </span>
                  )}
                  {name === 'Shared' && <span className="badge">{p.sharedCount || ''}</span>}
                </button>
              ))}
            {i === 1 && (
              <button onClick={p.openViews}>
                <Bookmark />
                Saved views
                {p.savedCount > 0 && <span className="badge">{p.savedCount}</span>}
              </button>
            )}
          </div>
        ))}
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
  page: Page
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
          ['Private', FolderClosed],
          ['Add', Plus],
          ['Shared', UsersRound],
          ['Public', Globe2],
        ] as const
      ).map(([name, I]) =>
        name === 'Add' ? (
          <button key="add" aria-label="Add to Private" className="dock-add" onClick={p.add}>
            <I />
          </button>
        ) : (
          <button
            key={name}
            aria-current={p.page === name && !p.searching ? 'page' : undefined}
            onClick={() => p.go(name.toLowerCase())}
          >
            <I />
            {name}
          </button>
        ),
      )}
    </nav>
  )
}
