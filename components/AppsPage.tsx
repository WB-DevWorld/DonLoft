'use client'
// Handing files to connected apps (docs/31-apps.md). Connected mode only: every app, state and row
// comes from the server. An app that has not signed in is never shown as if it could get a file.
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { AppWindow, Search, Upload } from 'lucide-react'
import type { Handoff, HandoffApp, UsedFor } from '../lib/api'
import { handoffAppWords, handoffWords, when } from '../lib/apps'
import { ancestry, category } from '../lib/model'
import { HANDOFF_DAYS } from '../lib/sensitive'
import type { RemoteSession } from '../lib/remote'
import { bytes, latest, type Item } from '../lib/types'
import { Look } from './Look'
import { Choice, Modal } from './Visual'
import './webhooks.css'
import './apps-page.css'

export const TERMS = { '1 day': 1, '7 days': 7, '30 days': 30, '90 days': 90 } as const

export default function AppsPage({
  session,
  items,
  mayEdit,
  preferred,
  go,
  open,
  choose,
  changed,
  upload,
  notify,
}: {
  session: RemoteSession | null
  items: Item[]
  /** In a team, viewers can't hand its files over. */
  mayEdit: boolean
  /** The app a file is being chosen for. */
  preferred?: string
  go: (dest: string) => void
  open: (x: Item) => void
  choose: (x: Pick<Item, 'id'>, app: string) => void
  changed: () => void
  /** Save a file in Private and answer with its ID. Absent where none can be added. */
  upload?: (file: File, signal: AbortSignal) => Promise<string>
  notify: (message: string) => void
}) {
  if (!session) return <p className="hint">Sign in and connect to the internet to see your apps.</p>
  if (!mayEdit)
    return (
      <p className="hint">
        You can open this team’s files, but only editors can give them to apps.
      </p>
    )
  return (
    <Apps
      key={session.scope}
      {...{ session, items, preferred, go, open, choose, changed, upload, notify }}
    />
  )
}

function Apps({
  session: { api, scope, me },
  items,
  preferred,
  go,
  open,
  choose,
  changed,
  upload,
  notify,
}: {
  session: RemoteSession
  items: Item[]
  preferred?: string
  go: (dest: string) => void
  open: (x: Item) => void
  choose: (x: Pick<Item, 'id'>, app: string) => void
  changed: () => void
  /** Save a file in Private and answer with its ID. Absent where none can be added. */
  upload?: (file: File, signal: AbortSignal) => Promise<string>
  notify: (message: string) => void
}) {
  const [apps, setApps] = useState<HandoffApp[]>()
  const [rows, setRows] = useState<Handoff[]>([])
  const [more, setMore] = useState<string>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    try {
      const [a, page] = await Promise.all([api.handoffApps(), api.handoffs(scope)])
      setApps(a)
      setRows(page.items)
      setMore(page.nextCursor)
      setError('')
    } catch (e) {
      setError((e as Error).message)
    }
  }, [api, scope])
  // The list of files changes after a handoff made here, so look again then.
  useEffect(() => {
    void load()
  }, [load, items])

  async function act(run: () => Promise<void>) {
    setBusy(true)
    try {
      await run()
    } catch (e) {
      notify((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const stop = (h: Handoff) =>
    act(async () => {
      await api.endHandoff(scope, h.id)
      notify(`${h.app.name} can’t download ${h.fileName} any more`)
      await load()
      changed()
    })
  const older = () =>
    act(async () => {
      const page = await api.handoffs(scope, more)
      setRows((r) => [...r, ...page.items])
      setMore(page.nextCursor)
    })
  const target = apps?.find((a) => a.id === preferred && a.state === 'ready')
  return (
    <div className="wh">
      <div className="wh-top">
        <p>
          Give an app one version of a file. It can download that version until the date you choose,
          or until you stop it. It never sees your other files.
        </p>
      </div>
      {error && (
        <p role="alert" className="wh-error">
          {error}{' '}
          <button className="textbtn" onClick={load}>
            Try again
          </button>
        </p>
      )}
      {!apps && !error && <p role="status">Loading your apps…</p>}
      {apps?.length === 0 && (
        <div className="wh-empty">
          <AppWindow aria-hidden="true" />
          <h2>No app is connected yet</h2>
          <p>
            An app shows up here once it is connected to DonLoft. Until then no app can get your
            files.
          </p>
          <button className="btn" onClick={() => go('developers')}>
            Connect an app
          </button>
        </div>
      )}
      {apps?.map((a) => {
        const w = handoffAppWords(a)
        return (
          <section className="wh-card" aria-label={a.name} key={a.id}>
            <header>
              <h2 className="wh-url">{a.name}</h2>
              <span className={'wh-state ' + w.tone}>{w.label}</span>
            </header>
            <p>{w.note}</p>
            {a.state === 'ready' && (
              <div className="wh-actions">
                <button className="btn primary" onClick={() => go('apps/' + a.id)}>
                  Choose a file
                </button>
              </div>
            )}
          </section>
        )
      })}
      {apps && (apps.length > 0 || rows.length > 0) && (
        <section className="ap-log" aria-label="Files given to apps">
          <h2>Files given to apps</h2>
          {!rows.length && <p>None yet.</p>}
          <ul>
            {rows.map((h) => {
              const file = items.find((x) => x.id === h.fileId && !x.trash)
              return (
                <li key={h.id}>
                  <div>
                    {file ? (
                      <button className="textbtn" onClick={() => open(file)}>
                        {h.fileName}
                      </button>
                    ) : (
                      <b>{h.fileName}</b>
                    )}
                    <span>
                      Version {h.versionNumber} to {h.app.name}
                      {h.by.id !== me && ', by ' + (h.by.name || 'someone')}
                    </span>
                    {h.note && <span>“{h.note}”</span>}
                    {h.records && (
                      <span>
                        Used for <Records of={h.records} />
                      </span>
                    )}
                    <small>{handoffWords(h)}</small>
                  </div>
                  {h.state === 'active' && (
                    <button
                      className="btn"
                      disabled={busy}
                      aria-label={`Stop ${h.app.name} from downloading ${h.fileName}`}
                      onClick={() => stop(h)}
                    >
                      Stop
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
          {more && (
            <button className="btn" disabled={busy} onClick={older}>
              Show older
            </button>
          )}
        </section>
      )}
      {target && (
        <PickFile
          app={target}
          items={items}
          upload={upload}
          close={() => go('apps')}
          choose={(x) => choose(x, target.id)}
        />
      )}
    </div>
  )
}

/** The app's own names for what uses a file, with their pages on its website. */
export function Records({ of }: { of: UsedFor[] }) {
  return of.map((r, i) => (
    <span key={i}>
      {i > 0 && ', '}
      {r.url ? (
        <a href={r.url} target="_blank" rel="noreferrer">
          {r.label}
        </a>
      ) : (
        r.label
      )}
    </span>
  ))
}

function PickFile({
  app,
  items,
  upload,
  close,
  choose,
}: {
  app: HandoffApp
  items: Item[]
  upload?: (file: File, signal: AbortSignal) => Promise<string>
  close: () => void
  choose: (x: Pick<Item, 'id'>) => void
}) {
  const input = useId()
  const [doing, say] = useState('')
  const [error, fail] = useState('')
  const flight = useRef<AbortController>(undefined)
  // Closing the dialog stops the upload.
  useEffect(() => () => flight.current?.abort(), [])
  async function add(f: File) {
    const here = (flight.current = new AbortController()).signal
    say(`Uploading ${f.name}…`)
    fail('')
    try {
      const id = await upload!(f, here)
      if (!here.aborted) choose({ id })
    } catch (e) {
      if (here.aborted) return
      fail((e as Error).message)
      say('')
    }
  }
  const [query, search] = useState('')
  const wanted = query.trim().toLowerCase()
  const found = items.filter(
    (x) =>
      !x.trash &&
      !x.folder &&
      !x.from &&
      [x.name, category(x), ...(x.tags || [])].some((s) => s.toLowerCase().includes(wanted)),
  )
  return (
    <Modal title={'Choose a file for ' + app.name} close={close}>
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
        {found.map((x) => (
          <button key={x.id} onClick={() => choose(x)}>
            <Look x={x} />
            <span>
              {x.name}
              <small>
                {['Private', ...ancestry(items, x.parent).map((y) => y.name)].join(' / ')}
              </small>
            </span>
          </button>
        ))}
        {!found.length && (
          <p>No matching files. Try a different name{upload && ', or upload the file'}.</p>
        )}
      </div>
      <p role="status">{doing}</p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <footer>
        <button className="btn" onClick={close}>
          Cancel
        </button>
        {upload && (
          <>
            <label className="btn" htmlFor={input}>
              <Upload size={17} /> Upload a file
            </label>
            <input
              id={input}
              className="ap-upload"
              type="file"
              disabled={!!doing}
              onChange={(e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (f) void add(f)
              }}
            />
          </>
        )}
      </footer>
    </Modal>
  )
}

/** The last step: one file, one app, how long. Opened from the Apps page and from a file's menu. */
export function HandOver({
  session: { api, scope },
  item,
  preferred,
  close,
  done,
  go,
}: {
  session: RemoteSession
  item: Item
  preferred?: string
  close: () => void
  done: (message: string) => void
  go: (dest: string) => void
}) {
  const [apps, setApps] = useState<HandoffApp[]>()
  const [picked, pick] = useState(preferred ?? '')
  const [term, setTerm] = useState('7 days')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let open = true
    api.handoffApps().then(
      (a) => open && setApps(a),
      (e) => open && setError((e as Error).message),
    )
    return () => {
      open = false
    }
  }, [api])
  const version = latest(item)
  const ready = apps?.filter((a) => a.state === 'ready') ?? []
  const resting = (apps?.length ?? 0) - ready.length
  const app = ready.find((a) => a.id === picked) ?? (ready.length === 1 ? ready[0] : undefined)
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!app || !version) return
    setBusy(true)
    setError('')
    try {
      await api.handOver(scope, item.id, {
        appId: app.id,
        versionId: version.id,
        days: TERMS[term as keyof typeof TERMS],
        ...(note.trim() ? { note: note.trim() } : {}),
      })
      done(`${app.name} can now download ${item.name}`)
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <Modal title="Give to an app" close={close}>
      <form className="wh-form ap-form" onSubmit={submit}>
        <p>
          <b>{item.name}</b> · {version && bytes(version.size)}
        </p>
        {!apps && !error && <p role="status">Loading your apps…</p>}
        {apps && !ready.length && (
          <p>
            {resting
              ? 'None of your apps can receive files now. The Apps page shows why.'
              : 'No app is connected yet, so there is nothing to give this file to.'}
          </p>
        )}
        {ready.length > 0 && (
          <>
            <fieldset>
              <legend>App</legend>
              {ready.map((a) => (
                <label key={a.id}>
                  <input
                    type="radio"
                    name="app"
                    required
                    checked={app?.id === a.id}
                    onChange={() => pick(a.id)}
                  />
                  {a.name}
                </label>
              ))}
            </fieldset>
            <label>
              What it is for (optional)
              <input
                maxLength={160}
                autoComplete="off"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
            <div>
              It can download the file for
              <Choice
                label="The app can download the file for"
                value={term}
                onChange={setTerm}
                options={Object.keys(TERMS).filter(
                  (t) => !item.sensitive || TERMS[t as keyof typeof TERMS] <= HANDOFF_DAYS,
                )}
              />
            </div>
            <p>
              The app gets this version only, with the file’s name, your name and your note. You can
              stop it on the Apps page, but a copy it already downloaded stays with the app.
            </p>
          </>
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <footer>
          <button type="button" className="btn" onClick={close}>
            Cancel
          </button>
          {ready.length > 0 ? (
            <button className="btn primary" disabled={busy}>
              {app ? 'Give to ' + app.name : 'Give to app'}
            </button>
          ) : (
            apps && (
              <button type="button" className="btn primary" onClick={() => go('apps')}>
                Open Apps
              </button>
            )
          )}
        </footer>
      </form>
    </Modal>
  )
}
