import { useState } from 'react'
import { Activity as Event, Item, bytes, stamp } from '../lib/types'
import { capacity, category, types, occupied } from '../lib/model'
import { Info, History, LockKeyhole, Globe2, ChevronRight, CloudCheck } from 'lucide-react'
import { Logo, TypeIcon, Modal } from './Visual'

type SettingsProps = {
  modal: string
  show: (s: string) => void
  go: (s: string) => void
  dark: boolean
  install: any
  shell: boolean
  busy: boolean
  notify: (s: string) => void
  change: () => void
  reset: () => void
}
export function SettingsContent({
  modal,
  show,
  go,
  dark,
  install,
  shell,
  busy,
  notify,
  change,
  reset,
  account,
}: SettingsProps & { account?: string }) {
  const [ask, confirm] = useState(false)
  if (modal === 'help')
    return (
      <>
        <p>
          Open a folder or file with one click. Use the three dots to select several items, move
          files, manage versions or create a link.
        </p>
        <h3>Keyboard</h3>
        <p>
          Ctrl or ⌘ + K opens search. Shift-click selects a range. Escape closes the current panel.
        </p>
        <h3>Uploads</h3>
        {account !== undefined ? (
          <p>
            Use Upload for files or entire folders. Each part is checked as it reaches DonLoft. Use
            Transfers to retry interrupted work.
          </p>
        ) : (
          <p>
            Use Upload for files or entire folders. Files up to 200 MB fit this preview if your
            device has space. Use Transfers to retry interrupted work.
          </p>
        )}
        <h3>Privacy</h3>
        {account !== undefined ? (
          <p>
            Your files are stored by DonLoft and only you can open them unless you share them. See
            the <a href="/legal/privacy/">privacy notice</a>.
          </p>
        ) : (
          <p>
            Use sample files only. Anyone using this browser profile may see them. Downloads are
            local. Invitations, public pages and handoffs are simulations.
          </p>
        )}
        <footer>
          <button className="btn" onClick={() => show('settings')}>
            Settings
          </button>
        </footer>
      </>
    )
  return (
    <>
      <div className="profile">
        {account !== undefined ? (
          <span className="avatar initials" aria-hidden="true">
            {(account || '?').slice(0, 1).toUpperCase()}
          </span>
        ) : (
          <img className="avatar" src="/media/emmanuel.jpg" alt="" />
        )}
        <div>
          <b>{account ?? 'Emmanuel'}</b>
          <small>
            {account !== undefined ? 'AccessLobby account' : 'AccessLobby preview account'}
          </small>
        </div>
      </div>
      {account === undefined && (
        <p className="hint">
          Use test files only. This browser holds all data. There is no cloud backup, real sign-in
          or external sharing.
        </p>
      )}
      <div className="row">
        Dark mode
        <button
          role="switch"
          aria-label="Dark mode"
          aria-checked={dark}
          className="switch push"
          onClick={change}
        >
          <i />
        </button>
      </div>
      <hr />
      <h3>{shell ? 'Offline shell ready' : 'Offline setup'}</h3>
      <p>
        Keep a file in Offline for quick access. Browser storage can be cleared by your device.{' '}
        {install ? '' : 'Use your browser’s install or Add to Home Screen option where available.'}
      </p>
      {install && (
        <button
          className="btn"
          onClick={() => install.prompt().catch(() => notify('Use your browser’s install menu.'))}
        >
          Install DonLoft
        </button>
      )}
      <div className="row">
        <button className="textbtn" onClick={() => go('storage')}>
          View storage
        </button>
        <button className="textbtn" onClick={() => go('billing')}>
          Plan & billing
        </button>
        {account !== undefined && (
          <button className="textbtn" onClick={() => go('webhooks')}>
            Webhooks
          </button>
        )}
        <button className="textbtn push" onClick={() => show('help')}>
          Help
        </button>
      </div>
      <hr />
      {ask ? (
        <>
          <p>
            {account !== undefined
              ? 'This clears saved views and display settings in this browser. Your files on DonLoft stay.'
              : 'This removes uploads and changes from both workspaces. Download anything you want to keep first.'}
          </p>
          <div className="row">
            <button className="btn" onClick={() => confirm(false)}>
              Cancel
            </button>
            <button className="btn danger" disabled={busy} onClick={reset}>
              {account !== undefined ? 'Clear browser settings' : 'Delete local data'}
            </button>
          </div>
        </>
      ) : (
        <button disabled={busy} className="red" onClick={() => confirm(true)}>
          {account !== undefined ? 'Clear this browser’s settings' : 'Reset local preview'}
        </button>
      )}
    </>
  )
}
export function ActivityPage({
  events,
  items,
  open,
}: {
  events: Event[]
  items: Item[]
  open: (x: Item) => void
}) {
  if (!events.length)
    return (
      <div className="activitylog">
        <p className="row">
          <History />
          <span className="grow">
            Nothing yet. Uploads, shares, links and other changes will appear here.
          </span>
        </p>
      </div>
    )
  return (
    <div className="activitylog">
      {events.map((e, i) => {
        const x = items.find((x) => x.id === e.fileId && !x.trash)
        return (
          <button key={i} className="row" disabled={!x} onClick={() => x && open(x)}>
            {x ? <TypeIcon x={x} /> : <History />}
            <span className="grow">{e.message}</span>
            <small>
              {stamp(e.date)} ·{' '}
              {new Date(e.date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </small>
            {x && <ChevronRight />}
          </button>
        )
      })}
    </div>
  )
}
