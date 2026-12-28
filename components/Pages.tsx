import { Fragment, useState } from 'react'
import { Activity as Event, Item, stamp } from '../lib/types'
import { ChevronRight, History, Settings2 } from 'lucide-react'
import { TypeIcon } from './Visual'
import { setLessData, useLessData } from '../lib/dataUse'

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
  closesAt,
}: SettingsProps & { account?: string; closesAt?: string }) {
  const [ask, confirm] = useState(false)
  const less = useLessData()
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
            Use Upload for files or whole folders. Follow them in Transfers, and retry there if one
            stops.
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
      {account !== undefined && (
        <div className="row">
          <span>
            Use less data
            <small className="setting-note" id="less-data">
              Lists use the smallest pictures, large files show their size before they open, and on
              Android uploads over 10 MB wait for Wi-Fi. You can always go ahead.
            </small>
          </span>
          <button
            role="switch"
            aria-label="Use less data"
            aria-describedby="less-data"
            aria-checked={less}
            className="switch push"
            onClick={() => {
              if (!setLessData(!less)) notify('This browser did not let DonLoft save this choice.')
            }}
          >
            <i />
          </button>
        </div>
      )}
      <button className="textbtn" onClick={() => show('custom')}>
        <Settings2 size={17} />
        Customize Home and start page
      </button>
      <hr />
      <h3>{shell ? 'Ready to use offline' : 'Getting ready for offline use'}</h3>
      <p>
        Choose Make available offline in a file’s menu to open it without a connection. Your device
        can clear these copies when it runs low on space.
        {install
          ? ''
          : ' To open DonLoft like an app, use your browser’s Install or Add to Home Screen option.'}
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
      {account !== undefined && (
        <button className="textbtn" onClick={() => show('close-account')}>
          {closesAt ? 'Your account is closing' : 'Close your DonLoft account'}
        </button>
      )}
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
  go,
}: {
  events: Event[]
  items: Item[]
  go: (dest: string) => void
  open: (x: Item) => void
}) {
  if (!events.length)
    return (
      <div className="empty">
        <div>
          <History />
        </div>
        <h2>No activity yet</h2>
        <p>Uploads, shares, links and other changes to your files appear here.</p>
        <button className="btn" onClick={() => go('private')}>
          Go to Private
        </button>
      </div>
    )
  const day = (date: number) =>
    stamp(date) === stamp(Date.now())
      ? 'Today'
      : stamp(date) === stamp(Date.now() - 86400000)
        ? 'Yesterday'
        : stamp(date)
  return (
    <div className="activitylog">
      {events.map((e, i) => {
        const x = items.find((x) => x.id === e.fileId && !x.trash)
        const line = (
          <>
            {x ? <TypeIcon x={x} /> : <History />}
            <span className="grow">{e.message}</span>
            <small>
              {new Date(e.date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </small>
          </>
        )
        return (
          <Fragment key={i}>
            {(!i || day(e.date) !== day(events[i - 1].date)) && <h2>{day(e.date)}</h2>}
            {x ? (
              <button className="row" onClick={() => open(x)}>
                {line}
                <ChevronRight />
              </button>
            ) : (
              <div className="row">{line}</div>
            )}
          </Fragment>
        )
      })}
    </div>
  )
}
