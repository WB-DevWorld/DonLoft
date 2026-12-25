'use client'
// Apps that keep their files in DonLoft (docs/31-apps.md). Connected mode only: everything here
// is read from and saved to the server. AccessLobby says who an app is; this page gives it storage.
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { AppWindow, Copy, Plus } from 'lucide-react'
import type { AppList, AppSpace, ConnectedApp } from '../lib/api'
import { accessLobbyId, appState } from '../lib/apps'
import type { RemoteSession } from '../lib/remote'
import { bytes } from '../lib/types'
import { Modal } from './Visual'
import Webhooks from './Webhooks'
import './webhooks.css'
import './developers.css'

const GUIDE = 'https://github.com/WB-DevWorld/DonLoft/blob/main/docs/31-apps.md'
const when = (iso: string, time = true) =>
  new Date(iso).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    ...(time ? { hour: '2-digit', minute: '2-digit' } : { year: 'numeric' }),
  })
type Dialog = { kind: 'add' } | { kind: 'edit' | 'off'; app: ConnectedApp }
type Notify = (message: string) => void

export default function Developers({
  session,
  notify,
  practice,
}: {
  session: RemoteSession | null
  notify: Notify
  practice: ReactNode
}) {
  return (
    <>
      {session ? (
        <Apps key={session.scope} session={session} notify={notify} />
      ) : (
        <p className="hint">Sign in and connect to the internet to see your apps.</p>
      )}
      <details className="dev-practice">
        <summary>Practice a handoff</summary>
        {practice}
      </details>
    </>
  )
}

function Apps({ session, notify }: { session: RemoteSession; notify: Notify }) {
  const { api } = session
  const [list, setList] = useState<AppList | null>(null)
  const [error, setError] = useState('')
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    try {
      setList(await api.apps())
      setError('')
    } catch (e) {
      setError((e as Error).message)
    }
  }, [api])
  useEffect(() => {
    void load()
  }, [load])

  async function turn(app: ConnectedApp, state: 'on' | 'off') {
    setBusy(true)
    try {
      await api.changeApp(app.id, { state })
      setDialog(null)
      notify(app.name + (state === 'on' ? ' switched on' : ' switched off'))
      await load()
    } catch (e) {
      notify((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="wh dev">
      <div className="wh-top">
        <p>
          Let an app keep its files in DonLoft. Each app gets storage of its own and never sees
          yours. It signs in through AccessLobby, so there is no DonLoft password to look after.{' '}
          <a href={GUIDE} target="_blank" rel="noreferrer">
            Guide for the app’s developer
          </a>
        </p>
        {list?.mayConnect && (
          <button className="btn primary" onClick={() => setDialog({ kind: 'add' })}>
            <Plus size={17} /> Connect an app
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="wh-error">
          {error}{' '}
          <button className="textbtn" onClick={load}>
            Try again
          </button>
        </p>
      )}
      {!list && !error && <p role="status">Loading your apps…</p>}
      {list?.items.length === 0 && (
        <div className="wh-empty">
          <AppWindow aria-hidden="true" />
          <h2>No apps yet</h2>
          <p>
            {list.mayConnect
              ? 'Register the app in AccessLobby under Services and AI agents, then connect it here.'
              : 'Connecting apps is open to chosen people for now. To be added, send this DonLoft account ID to whoever manages the DonLoft server:'}
            {!list.mayConnect && (
              <>
                {' '}
                <code>{session.me}</code>
              </>
            )}
          </p>
        </div>
      )}
      {list?.items.map((a) => (
        <Card
          key={a.id}
          app={a}
          signIn={list.signIn}
          session={session}
          notify={notify}
          busy={busy}
          turn={(state) => (state === 'off' ? setDialog({ kind: 'off', app: a }) : turn(a, 'on'))}
          edit={() => setDialog({ kind: 'edit', app: a })}
        />
      ))}
      {(dialog?.kind === 'add' || dialog?.kind === 'edit') && (
        <Editor
          session={session}
          app={dialog.kind === 'edit' ? dialog.app : undefined}
          mayConnect={!!list?.mayConnect}
          close={() => setDialog(null)}
          saved={async (message) => {
            setDialog(null)
            notify(message)
            await load()
          }}
        />
      )}
      {dialog?.kind === 'off' && (
        <Modal title={`Switch off ${dialog.app.name}?`} close={() => setDialog(null)}>
          <p>
            The app stops opening and storing files at once, for everyone who uses it. Its files
            stay, and you can switch it on again.
          </p>
          <footer>
            <button className="btn" onClick={() => setDialog(null)}>
              Cancel
            </button>
            <button className="btn danger" disabled={busy} onClick={() => turn(dialog.app, 'off')}>
              Switch off
            </button>
          </footer>
        </Modal>
      )}
    </div>
  )
}

function Card({
  app,
  signIn,
  session,
  notify,
  busy,
  turn,
  edit,
}: {
  app: ConnectedApp
  signIn: AppList['signIn']
  session: RemoteSession
  notify: Notify
  busy: boolean
  turn: (state: 'on' | 'off') => void
  edit: () => void
}) {
  const [open, setOpen] = useState<'' | 'details' | 'spaces' | 'webhooks'>(
    app.lastSeenAt ? '' : 'details',
  )
  const state = appState(app)
  const share = Math.min(100, app.limitBytes ? (app.usedBytes / app.limitBytes) * 100 : 0)
  const details = [
    ['DonLoft address', location.origin],
    ...(signIn
      ? [
          ['AccessLobby sign-in address', signIn.issuer],
          ['DonLoft’s name in AccessLobby', signIn.clientId],
        ]
      : []),
    ['App ID in AccessLobby', app.accessLobbyId],
  ] as [string, string][]
  async function copy() {
    try {
      await navigator.clipboard.writeText(details.map(([k, v]) => `${k}: ${v}`).join('\n'))
      notify('Connection details copied')
    } catch {
      notify('Select the details and copy them')
    }
  }
  const toggle = (what: 'details' | 'spaces' | 'webhooks') => () =>
    setOpen(open === what ? '' : what)
  return (
    <section className="wh-card" aria-label={app.name}>
      <header>
        <h2 className="wh-url">{app.name}</h2>
        <span className={'wh-state ' + state.tone}>{state.label}</span>
      </header>
      <p>
        {bytes(app.usedBytes)} of {bytes(app.limitBytes)} used
        {app.lastSeenAt && ' · last signed in ' + when(app.lastSeenAt)}
      </p>
      <div className="dev-meter" aria-hidden="true">
        <span style={{ width: share + '%' }} />
      </div>
      {state.note && <p className="wh-note">{state.note}</p>}
      <div className="wh-actions">
        {app.state === 'on' ? (
          <button className="btn" disabled={busy} onClick={() => turn('off')}>
            Switch off
          </button>
        ) : (
          <button className="btn primary" disabled={busy} onClick={() => turn('on')}>
            Switch on
          </button>
        )}
        <button className="btn" onClick={edit}>
          Edit
        </button>
        <button className="textbtn" aria-expanded={open === 'details'} onClick={toggle('details')}>
          Connection details
        </button>
        <button className="textbtn" aria-expanded={open === 'spaces'} onClick={toggle('spaces')}>
          Shops and customers
        </button>
        <button
          className="textbtn"
          aria-expanded={open === 'webhooks'}
          onClick={toggle('webhooks')}
        >
          Webhooks
        </button>
      </div>
      {open === 'details' && (
        <div className="dev-details">
          <dl>
            {details.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
            {app.identityEndsAt && (
              <div>
                <dt>Registered until</dt>
                <dd>{when(app.identityEndsAt, false)}</dd>
              </div>
            )}
          </dl>
          <p>None of these is a secret. The app’s private key stays on its own server.</p>
          <button className="btn" onClick={copy}>
            <Copy size={16} /> Copy details
          </button>
        </div>
      )}
      {open === 'spaces' && <Spaces app={app} session={session} />}
      {open === 'webhooks' && (
        <div className="dev-details">
          <Webhooks
            session={{ ...session, scope: app.id }}
            notify={notify}
            files="this app’s files"
          />
        </div>
      )}
    </section>
  )
}

/** The separate storages the app made for the shops or customers it serves. */
function Spaces({ app, session: { api } }: { app: ConnectedApp; session: RemoteSession }) {
  const [list, setList] = useState<AppSpace[] | null>(null)
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    try {
      setList((await api.appSpaces(app.id)).items)
      setError('')
    } catch (e) {
      setError((e as Error).message)
    }
  }, [api, app.id])
  useEffect(() => {
    void load()
  }, [load])
  return (
    <div className="dev-details">
      {error ? (
        <p role="alert" className="wh-error">
          {error}{' '}
          <button className="textbtn" onClick={load}>
            Try again
          </button>
        </p>
      ) : !list ? (
        <p role="status">Loading…</p>
      ) : list.length === 0 ? (
        <p>
          This app keeps all its files together. An app that serves several shops or customers can
          give each one separate storage.
        </p>
      ) : (
        <>
          <p>The app keeps the files of each of these apart. Their space is not counted above.</p>
          <dl>
            {list.map((s) => (
              <div key={s.id}>
                <dt>{s.name}</dt>
                <dd>
                  {bytes(s.usedBytes)} of {bytes(s.limitBytes)} used
                </dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </div>
  )
}

function Editor({
  session: { api },
  app,
  mayConnect,
  close,
  saved,
}: {
  session: RemoteSession
  app?: ConnectedApp
  mayConnect: boolean
  close: () => void
  saved: (message: string) => Promise<void>
}) {
  const [name, setName] = useState(app?.name ?? '')
  const [id, setId] = useState(app?.accessLobbyId ?? '')
  const [site, setSite] = useState(app?.website ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const found = accessLobbyId(id)
    if (!found)
      return setError('Enter the app’s ID from AccessLobby. It has 32 letters and digits.')
    setBusy(true)
    setError('')
    try {
      if (app) {
        await api.changeApp(app.id, {
          name: name.trim(),
          accessLobbyId: found,
          website: site.trim() || null,
        })
        await saved('App saved')
      } else {
        await api.connectApp({
          name: name.trim(),
          accessLobbyId: found,
          ...(site.trim() ? { website: site.trim() } : {}),
        })
        await saved(name.trim() + ' connected')
      }
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <Modal title={app ? 'Edit app' : 'Connect an app'} close={close}>
      <form className="wh-form dev-form" onSubmit={submit}>
        <label>
          Name
          <input
            required
            autoFocus
            maxLength={80}
            placeholder="Tool Tracker"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          App ID in AccessLobby
          <input
            required
            maxLength={300}
            autoComplete="off"
            spellCheck={false}
            readOnly={!mayConnect}
            value={id}
            onChange={(e) => setId(e.target.value)}
          />
        </label>
        <small>
          {app
            ? 'Change this only when the app was registered again. The earlier registration loses access and the files stay.'
            : 'In AccessLobby, open Services and AI agents and choose the app. Its ID is the last part of the page’s address.'}
        </small>
        <label>
          App’s website (optional)
          <input
            type="url"
            maxLength={300}
            autoComplete="off"
            placeholder="https://"
            value={site}
            onChange={(e) => setSite(e.target.value)}
          />
        </label>
        <small>
          Needed when the app asks people to choose a file: they go back to this site afterwards.
        </small>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <footer>
          <button type="button" className="btn" onClick={close}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy}>
            {app ? 'Save' : 'Connect app'}
          </button>
        </footer>
      </form>
    </Modal>
  )
}
