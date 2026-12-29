// The workspace top bar: mobile menu and brand, search box, transfers, activity, settings and the
// account menu. Moved out of the main page (App.tsx) unchanged.
import type { MouseEvent, RefObject } from 'react'
import {
  Bell,
  CloudUpload,
  Menu,
  Search,
  Settings,
  SlidersHorizontal,
  WifiOff,
  X,
} from 'lucide-react'
import { label } from '../lib/model'
import type { Space } from '../lib/types'
import { Logo } from './Visual'

export function Topbar(p: {
  space: Space
  side: boolean
  connected: boolean
  /** The signed-in person's name, when connected. */
  who: string
  online: boolean
  busy: boolean
  /** Activity newer than the last time the person looked. */
  unread: boolean
  searchRef: RefObject<HTMLInputElement | null>
  search: string
  searching: boolean
  hasFilters: boolean
  openNav: () => void
  go: (dest: string) => void
  openMobileSearch: () => void
  closeMobileSearch: () => void
  type: (value: string) => void
  clear: () => void
  openFilters: () => void
  openTransfers: () => void
  openActivity: () => void
  openSettings: () => void
  openAccount: (e: MouseEvent<HTMLButtonElement>) => void
}) {
  return (
    <header className="topbar">
      <button
        className="mobile icon"
        aria-label="Navigation"
        aria-expanded={p.side}
        onClick={p.openNav}
      >
        <Menu />
      </button>
      <button className="mobile brand" onClick={() => p.go('home')}>
        {p.space === 'personal' ? (
          <Logo />
        ) : (
          <span className="logo">
            <img src="/mark.svg" alt="DonLoft" />
            {label(p.space)}
          </span>
        )}
      </button>
      <button className="mobile icon msearch push" aria-label="Search" onClick={p.openMobileSearch}>
        <Search />
      </button>
      <div className="searchbox">
        <Search />
        <input
          ref={p.searchRef}
          aria-label="Search files and folders"
          placeholder="Search files and folders"
          value={p.search}
          onChange={(e) => p.type(e.target.value)}
        />
        {p.searching ? (
          <button className="icon" aria-label="Clear search" onClick={p.clear}>
            <X />
          </button>
        ) : (
          <kbd>Ctrl K</kbd>
        )}
        <button
          className={'icon' + (p.hasFilters ? ' emphasis' : '')}
          title="Filter files"
          aria-label="Search filters"
          onClick={p.openFilters}
        >
          <SlidersHorizontal />
        </button>
      </div>
      <button
        className="mobile icon exitSearch"
        aria-label="Close search"
        onClick={p.closeMobileSearch}
      >
        <X />
      </button>
      <div className="utilities">
        {!p.online && (
          <span className="offline-mark" title="You are offline">
            <WifiOff />
          </span>
        )}
        <button
          className="icon transfer"
          title="Transfers"
          aria-label="Transfers"
          onClick={p.openTransfers}
        >
          <CloudUpload />
          {p.busy && <i />}
        </button>
        <button className="icon" title="Activity" aria-label="Activity" onClick={p.openActivity}>
          <Bell />
          {p.unread && <i />}
        </button>
        <button
          className="icon settings"
          title="Settings"
          aria-label="Settings"
          onClick={p.openSettings}
        >
          <Settings />
        </button>
        <button
          className="account"
          title="Account menu"
          aria-label="Account menu"
          onClick={p.openAccount}
        >
          {p.connected ? (
            <span className="avatar initials" aria-hidden="true">
              {(p.who || '?').slice(0, 1).toUpperCase()}
            </span>
          ) : (
            <img src="/media/emmanuel.jpg" alt="Emmanuel" />
          )}
        </button>
      </div>
    </header>
  )
}
