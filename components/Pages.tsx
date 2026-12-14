import { useState } from 'react'
import { Activity as Event, Item, bytes, stamp } from '../lib/types'
import { capacity, category, types, occupied } from '../lib/model'
import { Info, History, LockKeyhole, Globe2, ChevronRight, CloudCheck } from 'lucide-react'
import { Logo, TypeIcon, Modal } from './Visual'
import { peers } from './Actions'
import { saveAs } from '../lib/blobs'
export function Welcome({ enter }: { enter: () => void }) {
  const [login, show] = useState(false)
  return (
    <div className="welcome">
      <header>
        <Logo />
        <a
          href="#learn"
          onClick={(e) => {
            e.preventDefault()
            document.getElementById('learn')?.scrollIntoView()
          }}
        >
          How it works
        </a>
        <button className="btn" onClick={() => show(true)}>
          Sign in
        </button>
      </header>
      <main>
        <article>
          <h1>One home for every version.</h1>
          <p>
            Keep originals private, share work in progress and choose exactly which version to publish.
          </p>
          <button className="btn primary" onClick={enter}>
            Explore DonLoft
          </button>
          <small>Local preview · Your files stay in this browser.</small>
        </article>
        <div className="collage">
          <img src="/media/studio.jpg" alt="Arched courtyard" />
          <img src="/media/coast.jpg" alt="Blue shoreline" />
          <div>
            <CloudCheck />
            Coastline.jpg
          </div>
        </div>
      </main>
      <section id="learn">
        <article>
          <LockKeyhole />
          <h2>Start in Private</h2>
          <p>Organize work by folder, search by tag and keep a separate company workspace.</p>
        </article>
        <article>
          <History />
          <h2>Keep your edits</h2>
          <p>
            Add a version to an existing file and restore an earlier one without losing the latest edit.
          </p>
        </article>
        <article>
          <Globe2 />
          <h2>Choose what to share</h2>
          <p>
            Try a temporary review link or pin a specific version to a public page. Both are simulated
            here.
          </p>
        </article>
      </section>
      {login && (
        <Modal title="Open your workspace" close={() => show(false)}>
          <p>
            AccessLobby sign-in is simulated. Use a sample profile to try DonLoft without entering
            credentials.
          </p>
          <button className="btn primary" onClick={enter}>
            Continue as Emmanuel
          </button>
        </Modal>
      )}
    </div>
  )
}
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
          Open a folder or file with one click. Use the three dots to select several items, move files,
          manage versions or create a link.
        </p>
        <h3>Keyboard</h3>
        <p>Ctrl or ⌘ + K opens search. Shift-click selects a range. Escape closes the current panel.</p>
        <h3>Uploads</h3>
        <p>
          Use Upload for files or entire folders. Files up to 200 MB fit this preview if your device has
          space. Use Transfers to retry interrupted work.
        </p>
        <h3>Privacy</h3>
        <p>
          Use sample files only. Anyone using this browser profile may see them. Downloads are local.
          Invitations, public pages and handoffs are simulations.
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
        <button className="textbtn push" onClick={() => show('help')}>
          Help
        </button>
      </div>
      <hr />
      {ask ? (
        <>
          <p>
            This removes uploads and changes from both workspaces. Download anything you want to keep
            first.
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
export function InfoPages({
  page,
  events,
  items,
  go,
  open,
  used,
  notify,
}: {
  page: string
  events: Event[]
  items: Item[]
  go: (s: string) => void
  open: (x: Item) => void
  used: number
  notify: (s: string) => void
}) {
  if (page === 'Apps')
    return (
      <>
        <p className="banner">
          <Info />
          Handoffs are simulations. No data leaves your browser.
        </p>
        <div className="appgrid">
          {peers.map(({ name, text, icon: I }) => (
            <article key={name}>
              <I />
              <h2>{name}</h2>
              <p>{text}</p>
              <button
                className="textbtn"
                onClick={() => {
                  go('private')
                  notify('Choose a file, then select “Use in app” from its menu.')
                }}
              >
                Browse files
              </button>
            </article>
          ))}
        </div>
        <h2>Recent handoffs</h2>
        <div className="activitylog">
          {items.some((x) => x.apps?.length && !x.trash) ? (
            items
              .filter((x) => x.apps?.length && !x.trash)
              .map((x) => (
                <button className="row" key={x.id} onClick={() => open(x)}>
                  <TypeIcon x={x} />
                  <span className="grow">{x.name}</span>
                  <small>{x.apps?.join(', ')}</small>
                </button>
              ))
          ) : (
            <p>No handoffs in this workspace yet.</p>
          )}
        </div>
      </>
    )
  if (page === 'Activity')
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
  return (
    <div className="storagepage">
      <h2>{bytes(used)} of 1 GB used</h2>
      <div className="meter">
        <i style={{ width: (100 * used) / capacity + '%' }} />
      </div>
      <p>
        Preview allowance per workspace. All saved versions and items in Trash count. Browser limits may
        be lower.
      </p>
      {types.map((t) => (
        <div className="row" key={t}>
          {t}
          <span className="push">{bytes(occupied(items.filter((x) => category(x) === t)))}</span>
        </div>
      ))}
      <button className="row" onClick={() => go('trash')}>
        Included in Trash <span className="push">{bytes(occupied(items.filter((x) => x.trash)))}</span>
        <ChevronRight />
      </button>
      <p>
        Save a catalogue of your files, folders, versions and tags. This JSON file does not include file
        contents or share links.
      </p>
      <button
        className="btn"
        onClick={() =>
          saveAs(
            new Blob(
              [
                JSON.stringify(
                  items
                    .filter((x) => !x.from)
                    .map(({ name, parent, id, space, versions, tags, trash, folder, date }) => ({
                      id,
                      name,
                      folder,
                      parent,
                      space,
                      versions: versions.map(({ id, size, date, mime }) => ({ id, size, date, mime })),
                      tags,
                      trash,
                      date,
                    })),
                  null,
                  2,
                ),
              ],
              { type: 'application/json' },
            ),
            'DonLoft-catalogue.json',
          )
        }
      >
        Export catalogue
      </button>
    </div>
  )
}
