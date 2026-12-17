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
}: SettingsProps) {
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
        <p>
          Use Upload for files or entire folders. Files up to 200 MB fit this preview if your device
          has space. Use Transfers to retry interrupted work.
        </p>
        <h3>Privacy</h3>
        <p>
          Use sample files only. Anyone using this browser profile may see them. Downloads are
          local. Invitations, public pages and handoffs are simulations.
        </p>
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
        <img className="avatar" src="/media/emmanuel.jpg" alt="" />
        <div>
          <b>Emmanuel</b>
          <small>AccessLobby preview account</small>
        </div>
      </div>
      <p className="hint">
        Use test files only. This browser holds all data. There is no cloud backup, real sign-in or
        external sharing.
      </p>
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
        <button className="textbtn push" onClick={() => show('help')}>
          Help
        </button>
      </div>
      <hr />
      {ask ? (
        <>
          <p>
            This removes uploads and changes from both workspaces. Download anything you want to
            keep first.
          </p>
          <div className="row">
            <button className="btn" onClick={() => confirm(false)}>
              Cancel
            </button>
            <button className="btn danger" disabled={busy} onClick={reset}>
              Delete local data
            </button>
          </div>
        </>
      ) : (
        <button disabled={busy} className="red" onClick={() => confirm(true)}>
          Reset local preview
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
