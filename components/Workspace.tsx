import { attention } from '../lib/views'
import { appUses, hasActiveUse } from '../lib/usage'
import { sharedByMe } from '../lib/access'
import { connected } from '../lib/remote'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowDownToLine,
  ChevronRight,
  Ellipsis,
  FolderOpen,
  Globe2,
  History,
  LayoutGrid,
  LockKeyhole,
  Search,
  Star,
  UsersRound,
  X,
  Clock3,
  File,
  Image,
  FileText,
  Video,
  Music,
  FileBadge,
  Check,
  CircleHelp,
} from 'lucide-react'
import { Item, bytes, latest, Space, stamp } from '../lib/types'
import { label, category, ancestry } from '../lib/model'
import { audience, pinnedNumber } from '../lib/usage'
import { Look } from './Look'
import { Thumb, TypeIcon, FolderArt, Modal } from './Visual'
import { peers } from './peers'
import './workspace.css'

type Handlers = {
  items: Item[]
  go: (dest: string) => void
  open: (x: Item) => void
  access: (x: Item) => void
  space: Space
}
type Options = (x: Item, btn: HTMLButtonElement) => void
const kinds = [
  ['All files', File],
  ['Images', Image],
  ['Documents', FileText],
  ['Video', Video],
  ['Audio', Music],
] as const
function relative(date: number) {
  const ago = Math.floor(Math.max(0, Date.now() - date) / 60000)
  return ago < 1
    ? 'Just now'
    : ago < 60
      ? ago + ' min ago'
      : ago < 1440
        ? Math.floor(ago / 60) + 'h ago'
        : stamp(date).slice(0, -5)
}
export function Overview({
  items,
  space,
  go,
  open,
  menu,
  access,
  star,
  opened,
  create,
  upload,
  send,
  busy,
  hidden,
  describe,
  inspect,
  children,
}: Handlers & {
  /** What waits for this person, at the top. */
  children?: ReactNode
  hidden: string[]
  describe: (x: Item) => string[]
  inspect: (x: Item) => void
  menu: Options
  star: (x: Item) => void
  opened: string[]
  create: () => void
  upload: () => void
  /** Connected mode: make a link to these. */
  send?: (files: Item[]) => void
  /** Files are being uploaded. */
  busy: boolean
}) {
  const [kind, filter] = useState('All files')
  const pending = attention(items)
  const owned = items.filter((x) => !x.trash && !x.from)
  const received = items
    .filter((x) => !x.trash && x.from)
    .sort((a, b) => b.date - a.date)
    .slice(0, 6)
  const dirs = owned
    .filter((x) => x.folder && !x.parent)
    .sort((a, b) => b.date - a.date)
    .slice(0, 4)
  const files = owned.filter((x) => !x.folder).sort((a, b) => b.date - a.date)
  const quick = [...new Set([...opened.map((id) => files.find((x) => x.id === id)), ...files])]
    .filter((x): x is Item => !!x)
    .slice(0, 4)
  // Once the first files are here, go on to the link by itself.
  const firstFiles = useRef(false)
  useEffect(() => {
    if (!firstFiles.current || busy || !files.length) return
    firstFiles.current = false
    send?.(files)
  })
  const chooseFirst = () => {
    firstFiles.current = true
    upload()
  }
  // Someone who has a few files, has let nobody see one yet and got none from others, has not met
  // what DonLoft is for.
  const first =
    send &&
    !received.length &&
    files.length <= 5 &&
    files.every((x) => !describe(x).length) &&
    files[0]
  const recent = files.filter((x) => kind === 'All files' || category(x) === kind).slice(0, 8)
  return (
    <div className="overview">
      {children}
      {((!owned.length && !received.length) ||
        (!!owned.length && !files.length && hidden.includes('Folders')) ||
        (!!owned.length &&
          !dirs.length &&
          hidden.includes('Recent files') &&
          hidden.includes('Quick access'))) && (
        <div className="empty">
          <div>
            <FolderOpen />
          </div>
          <h2>{!files.length && send ? 'Send your first file' : 'Make this space yours'}</h2>
          <p>
            {!files.length && send
              ? 'Choose one or more files. You get a link that anyone can open without an account, and you see what they see. Until you send the link, only you can open the files.'
              : connected
                ? 'Upload your first files, or start with a folder. Only you can see them until you share them.'
                : 'Add a test file to Private or start with a folder.'}
          </p>
          <button className="btn primary" onClick={!files.length && send ? chooseFirst : upload}>
            {!files.length && send ? 'Choose files' : 'Upload files'}
          </button>
          <button className="btn" onClick={create}>
            Create folder
          </button>
        </div>
      )}
      {first && !!owned.length && (
        <section className="first-send" aria-label="Send your first file">
          <div>
            <h2>Send your first file</h2>
            <p>
              Make a link to {first.name}. Anyone with it can open the file without an account, and
              you see what they see.
            </p>
          </div>
          <button className="btn primary" onClick={() => send!([first])}>
            Send it
          </button>
        </section>
      )}
      {!!pending.length && !hidden.includes('Access reminders') && (
        <details className="attention3">
          <summary>Access reminders · {pending.length}</summary>
          {pending.map(({ file, note }) => (
            <button key={file.id} onClick={() => inspect(file)}>
              {file.name}
              <small>{note}</small>
            </button>
          ))}
        </details>
      )}
      {!!received.length && !hidden.includes('Shared with me') && (
        <section>
          <div className="desk-section">
            <h2>Shared with me</h2>
            <button aria-label="View all shared with me" onClick={() => go('shared')}>
              View all
              <ChevronRight />
            </button>
          </div>
          <ul className="received">
            {received.map((x) => (
              <li key={x.id}>
                <button className="file-named" onClick={() => open(x)}>
                  <span>
                    <TypeIcon x={x} />
                  </span>
                  <span>
                    <b>{x.name}</b>
                    <small>From {x.from}</small>
                  </span>
                </button>
                <span className="changed" title={stamp(x.date)}>
                  {relative(x.date)}
                </span>
                <button
                  aria-label={'More options for ' + x.name}
                  className="icon"
                  onClick={(e) => menu(x, e.currentTarget)}
                >
                  <Ellipsis />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {!!quick.length && !hidden.includes('Quick access') && (
        <section>
          <div className="desk-section">
            <h2>Quick access</h2>
            <button onClick={() => go('recent')}>
              View recent
              <ChevronRight />
            </button>
          </div>
          <div className="quick-grid">
            {quick.map((x) => (
              <article key={x.id} className="quick-item">
                <button className="quick-main" onClick={() => open(x)}>
                  <span className="sr-only">Open </span>
                  <span className="quick-art" aria-hidden="true">
                    <Thumb x={x} />
                  </span>
                  <span className="quick-line">
                    <TypeIcon x={x} />
                    <b>{x.name}</b>
                  </span>
                </button>
                <button
                  className={'quick-star' + (x.star ? ' favorite' : '')}
                  aria-label={(x.star ? 'Unstar ' : 'Star ') + x.name}
                  aria-pressed={!!x.star}
                  onClick={() => star(x)}
                >
                  <Star fill={x.star ? 'currentColor' : 'none'} />
                </button>
                <button
                  className="icon quick-menu"
                  aria-label={'Actions for ' + x.name}
                  onClick={(e) => menu(x, e.currentTarget)}
                >
                  <Ellipsis />
                </button>
              </article>
            ))}
          </div>
        </section>
      )}
      {!!dirs.length && !hidden.includes('Folders') && (
        <section>
          <div className="desk-section">
            <h2>Folders</h2>
            <button onClick={() => go('private')}>
              View all
              <ChevronRight />
            </button>
          </div>
          <div className="home-folders">
            {dirs.map((x) => (
              <article
                key={x.id}
                style={{ '--folder-color': x.color || '#488ff8' } as React.CSSProperties}
              >
                <button className="open-dir" onClick={() => open(x)}>
                  <FolderArt color={x.color} />
                  <span>
                    <b>{x.name}</b>
                    <small>{items.filter((y) => y.parent === x.id && !y.trash).length} items</small>
                  </span>
                </button>
                <button
                  className="icon"
                  aria-label={'Actions for ' + x.name}
                  onClick={(e) => menu(x, e.currentTarget)}
                >
                  <Ellipsis />
                </button>
              </article>
            ))}
          </div>
        </section>
      )}
      {!!files.length && !hidden.includes('Recent files') && (
        <section>
          <div className="desk-section recent-title">
            <h2>Recent files</h2>
            <div className="quick-types" aria-label="Filter recent files">
              {kinds.map(([k, I]) => (
                <button key={k} aria-pressed={kind === k} onClick={() => filter(k)}>
                  {k !== 'All files' && <I />}
                  {k}
                </button>
              ))}
            </div>
          </div>
          <div className="desk-table">
            <div className="dt-labels">
              <span>Name</span>
              <span>Access</span>
              <span>Modified</span>
              <span>Size</span>
            </div>
            {recent.map((x) => (
              <div className="recent-row" key={x.id}>
                <button className="file-named" onClick={() => open(x)}>
                  <span>
                    <TypeIcon x={x} />
                  </span>
                  <span>
                    <b>{x.name}</b>
                    <small>
                      {items.find((f) => f.id === x.parent)?.name || 'Private'} · {label(space)}
                    </small>
                  </span>
                </button>
                <button
                  className="access-cell"
                  title={'Manage access to ' + x.name}
                  onClick={() => access(x)}
                >
                  {x.publicId ? (
                    <Globe2 />
                  ) : hasActiveUse(x) ? (
                    <LayoutGrid />
                  ) : sharedByMe(x) ? (
                    <UsersRound />
                  ) : (
                    <LockKeyhole />
                  )}
                  <span>{describe(x).join(' · ') || 'Private'}</span>
                </button>
                <span className="changed" title={stamp(x.date)}>
                  {relative(x.date)}
                </span>
                <span className="file-size">{bytes(latest(x)?.size || 0)}</span>
                <button
                  aria-label={'More options for ' + x.name}
                  className="icon"
                  onClick={(e) => menu(x, e.currentTarget)}
                >
                  <Ellipsis />
                </button>
              </div>
            ))}
            {!recent.length && (
              <div className="none">
                No recent {kind.toLowerCase()} in this workspace.{' '}
                <button className="textbtn" onClick={() => filter('All files')}>
                  Show all files
                </button>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  )
}

/** The browser-only preview's Apps page. On a real server it is components/AppsPage.tsx. */
export function AppsHub({
  items,
  space,
  open,
  access,
  go,
  preferred,
  choose,
}: { preferred?: string; choose: (x: Item, app: string) => void } & Handlers) {
  const [query, search] = useState('')
  const peer = peers.find((x) => encodeURIComponent(x.name) === preferred)
  const used = items.filter((x) => !x.trash && x.apps?.length)
  const eligible = items.filter(
    (x) =>
      !x.trash &&
      !x.folder &&
      !x.from &&
      [x.name, category(x), ...(x.tags || [])].some((s) =>
        s.toLowerCase().includes(query.trim().toLowerCase()),
      ),
  )
  return (
    <div className="hub">
      <p>
        Choose a file and approve one version for a specific task. This preview sends no data and no
        credits are used.
      </p>
      <div className="peer-grid">
        {peers.map(({ icon: I, name, text }) => (
          <button
            key={name}
            onClick={() => {
              search('')
              go('apps/' + encodeURIComponent(name))
            }}
          >
            <I />
            <b>{name}</b>
            <span>{text}</span>
            <strong>Choose a file</strong>
          </button>
        ))}
      </div>
      <h2>App access history</h2>
      {used.length ? (
        used.map((x) => (
          <div className="uses" key={x.id}>
            <button onClick={() => open(x)}>
              <TypeIcon x={x} />
              {x.name}
            </button>
            <small>
              {appUses(x)
                .map((a) => a.app + ' · ' + a.target + ' · v' + a.revision + ' · ' + a.status)
                .join(' / ')}
            </small>
            <button className="textbtn" onClick={() => access(x)}>
              Manage access
            </button>
          </div>
        ))
      ) : (
        <p>No files are in use by another app in {label(space)}.</p>
      )}
      {peer && (
        <Modal title={'Choose a file for ' + peer.name} close={() => go('apps')}>
          <p>
            {label(space)} · {peer.text}
          </p>
          <label className="picker-search">
            <Search />
            <input
              aria-label="Find a file"
              value={query}
              onChange={(e) => search(e.target.value)}
              placeholder="Search by name, tag or type"
            />
          </label>
          <div className="picker-files">
            {eligible.map((x) => (
              <button key={x.id} onClick={() => choose(x, peer.name)}>
                <Look x={x} />
                <span>
                  {x.name}
                  <small>
                    {['Private', ...ancestry(items, x.parent).map((y) => y.name)].join(' / ')}
                  </small>
                </span>
                <small>v{x.versions.length}</small>
              </button>
            ))}
            {!eligible.length && (
              <p>No matching files you own. Try a different name or add a file to Private.</p>
            )}
          </div>
          <footer>
            <button className="btn" onClick={() => go('apps')}>
              Cancel
            </button>
          </footer>
        </Modal>
      )}
    </div>
  )
}
