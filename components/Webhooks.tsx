'use client'
// Settings for telling other apps about file changes (docs/30-webhooks.md). Reached from Settings
// in connected mode; everything here is read from and saved to the server.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Copy, KeyRound, Plus, Webhook as WebhookIcon } from 'lucide-react'
import type { Webhook, WebhookDelivery } from '../lib/api'
import type { RemoteSession } from '../lib/remote'
import {
  deliveryProblem,
  EVENT_GROUPS,
  eventsSummary,
  eventWords,
  groupState,
  nextLook,
  stateWords,
} from '../lib/webhooks'
import { Modal } from './Visual'
import './webhooks.css'

const GUIDE = 'https://github.com/WB-DevWorld/DonLoft/blob/main/docs/30-webhooks.md'
const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })

type Dialog = { kind: 'add' } | { kind: 'edit' | 'secret' | 'remove'; hook: Webhook }

export default function Webhooks({
  session,
  manager = true,
  notify,
  files = 'your files',
}: {
  session: RemoteSession | null
  /** Whether this person manages the workspace. */
  manager?: boolean
  notify: (message: string) => void
  files?: string
}) {
  if (!session)
    return (
      <p className="hint">
        Webhooks need a connection to your DonLoft account. Sign in to use them.
      </p>
    )
  if (!manager) return <p className="hint">Only this workspace’s managers can set up webhooks.</p>
  return <List key={session.scope} session={session} notify={notify} files={files} />
}

function List({
  session,
  notify,
  files,
}: {
  session: RemoteSession
  notify: (m: string) => void
  files: string
}) {
  const { api, scope } = session
  const [hooks, setHooks] = useState<Webhook[] | null>(null)
  const [error, setError] = useState('')
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [secret, setSecret] = useState<{ id: string; value: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      setHooks(await api.webhooks(scope))
      setError('')
    } catch (e) {
      setError((e as Error).message)
    }
  }, [api, scope])
  useEffect(() => {
    void load()
  }, [load])

  async function act(run: () => Promise<unknown>, message: string) {
    setBusy(true)
    try {
      await run()
      notify(message)
      await load()
    } catch (e) {
      notify((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const saved = async (message: string, made?: { id: string; secret: string }) => {
    if (made) setSecret({ id: made.id, value: made.secret })
    setDialog(null)
    notify(message)
    await load()
  }

  return (
    <div className="wh">
      <div className="wh-top">
        <p>
          A webhook tells another app when {files} change. DonLoft sends a signed message to the
          address you choose. Messages say what changed, never file names or contents.{' '}
          <a href={GUIDE} target="_blank" rel="noreferrer">
            Guide for the app’s developer
          </a>
        </p>
        <button className="btn primary" onClick={() => setDialog({ kind: 'add' })}>
          <Plus size={17} /> Add webhook
        </button>
      </div>
      {error && (
        <p role="alert" className="wh-error">
          {error}{' '}
          <button className="textbtn" onClick={load}>
            Try again
          </button>
        </p>
      )}
      {!hooks && !error && <p role="status">Loading your webhooks…</p>}
      {hooks?.length === 0 && (
        <div className="wh-empty">
          <WebhookIcon aria-hidden="true" />
          <h2>No webhooks yet</h2>
          <p>Add one when another app asks for a DonLoft webhook.</p>
        </div>
      )}
      {hooks?.map((w) => (
        <Card
          key={w.id}
          hook={w}
          session={session}
          busy={busy}
          notify={notify}
          act={act}
          reload={load}
          secret={secret?.id === w.id ? secret.value : ''}
          hideSecret={() => setSecret(null)}
          ask={(kind) => setDialog({ kind, hook: w })}
        />
      ))}
      {(dialog?.kind === 'add' || dialog?.kind === 'edit') && (
        <Editor
          session={session}
          hook={dialog.kind === 'edit' ? dialog.hook : undefined}
          close={() => setDialog(null)}
          saved={saved}
        />
      )}
      {dialog?.kind === 'secret' && (
        <NewSecret
          session={session}
          hook={dialog.hook}
          close={() => setDialog(null)}
          saved={saved}
        />
      )}
      {dialog?.kind === 'remove' && (
        <Modal title="Remove this webhook?" close={() => setDialog(null)}>
          <p className="wh-url">{dialog.hook.url}</p>
          <p>The app stops hearing about changes, and messages still waiting are dropped.</p>
          <footer>
            <button className="btn" onClick={() => setDialog(null)}>
              Cancel
            </button>
            <button
              className="btn danger"
              disabled={busy}
              onClick={() =>
                act(async () => {
                  await api.removeWebhook(scope, dialog.hook.id)
                  setDialog(null)
                }, 'Webhook removed')
              }
            >
              Remove
            </button>
          </footer>
        </Modal>
      )}
    </div>
  )
}

function Card({
  hook: w,
  session: { api, scope },
  busy,
  notify,
  act,
  reload,
  secret,
  hideSecret,
  ask,
}: {
  hook: Webhook
  session: RemoteSession
  busy: boolean
  notify: (m: string) => void
  act: (run: () => Promise<unknown>, message: string) => Promise<void>
  reload: () => Promise<void>
  secret: string
  hideSecret: () => void
  ask: (kind: 'edit' | 'secret' | 'remove') => void
}) {
  const [open, setOpen] = useState(false)
  const [log, setLog] = useState<WebhookDelivery[] | null>(null)
  const [problem, setProblem] = useState('')
  const state = stateWords(w)

  const read = useCallback(async () => {
    try {
      setLog(await api.webhookDeliveries(scope, w.id))
      setProblem('')
    } catch (e) {
      setProblem((e as Error).message)
    }
  }, [api, scope, w.id])

  // While the list is open, look again until every message has its answer.
  const wait = open && w.state === 'active' ? nextLook(log ?? []) : 0
  const again = useRef({ read, reload })
  again.current = { read, reload }
  useEffect(() => {
    if (!wait) return
    const timer = setInterval(() => {
      void again.current.read()
      void again.current.reload()
    }, wait)
    return () => clearInterval(timer)
  }, [wait])

  async function show() {
    setOpen(!open)
    if (!open) await read()
  }
  async function test() {
    await act(() => api.testWebhook(scope, w.id), 'Test message on its way')
    setOpen(true)
    await read()
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(secret)
      notify('Secret copied')
    } catch {
      notify('Select the secret and copy it')
    }
  }

  return (
    <section className="wh-card" aria-label={'Webhook ' + w.url}>
      <header>
        <h2 className="wh-url">{w.url}</h2>
        <span className={'wh-state ' + state.tone}>{state.label}</span>
      </header>
      <p>
        {eventsSummary(w.events)}
        {' · '}
        {w.lastSuccessAt ? 'last received ' + when(w.lastSuccessAt) : 'nothing received yet'}
      </p>
      {state.note && <p className="wh-note">{state.note}</p>}
      {secret && (
        <div className="wh-secret" role="group" aria-label="Signing secret">
          <p>
            <KeyRound size={16} aria-hidden="true" /> <b>Signing secret.</b> Give this to the app so
            it can check that messages really come from DonLoft. It is shown only now.
          </p>
          <div>
            <input
              readOnly
              value={secret}
              aria-label="Signing secret"
              onFocus={(e) => e.target.select()}
            />
            <button className="btn" onClick={copy}>
              <Copy size={16} /> Copy
            </button>
            <button className="btn" onClick={hideSecret}>
              I saved it
            </button>
          </div>
        </div>
      )}
      <div className="wh-actions">
        {w.state === 'active' ? (
          <>
            <button className="btn" disabled={busy} onClick={test}>
              Send a test
            </button>
            <button
              className="btn"
              disabled={busy}
              onClick={() =>
                act(() => api.changeWebhook(scope, w.id, { state: 'paused' }), 'Webhook paused')
              }
            >
              Pause
            </button>
          </>
        ) : (
          <button
            className="btn primary"
            disabled={busy}
            onClick={() =>
              act(() => api.changeWebhook(scope, w.id, { state: 'active' }), 'Webhook switched on')
            }
          >
            Switch on
          </button>
        )}
        <button className="btn" onClick={() => ask('edit')}>
          Edit
        </button>
        <button className="btn" onClick={() => ask('secret')}>
          New secret
        </button>
        <button className="btn red" onClick={() => ask('remove')}>
          Remove
        </button>
        <button className="textbtn" aria-expanded={open} onClick={show}>
          {open ? 'Hide messages' : 'Show messages'}
        </button>
      </div>
      {open && (
        <div className="wh-log">
          {problem && (
            <p role="alert" className="wh-error">
              {problem}
            </p>
          )}
          {!log && !problem && <p role="status">Loading messages…</p>}
          {log?.length === 0 && <p>No messages in the last 30 days.</p>}
          {!!log?.length && (
            <ul>
              {log.map((d) => (
                <li key={d.eventId}>
                  <span>
                    <b>{eventWords(d.type)}</b>
                    <small>{when(d.occurredAt)}</small>
                  </span>
                  <span className={d.state === 'failed' || d.lastError ? 'wh-bad' : ''}>
                    {d.state === 'delivered'
                      ? 'Received'
                      : d.state === 'failed'
                        ? 'Not received. ' + deliveryProblem(d) + '.'
                        : w.state !== 'active'
                          ? 'Waiting until you switch this on'
                          : d.lastError
                            ? `${deliveryProblem(d)}. Trying again ${when(d.nextAttemptAt!)}.`
                            : 'On its way'}
                  </span>
                  {d.state === 'failed' && (
                    <button
                      className="btn"
                      disabled={busy}
                      onClick={async () => {
                        await act(() => api.retryWebhook(scope, w.id, d.eventId), 'Sending again')
                        await read()
                      }}
                    >
                      Send again
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {log?.length === 100 && <p>Showing the latest 100.</p>}
        </div>
      )}
    </section>
  )
}

type Saved = (message: string, made?: { id: string; secret: string }) => Promise<void>

function Editor({
  session: { api, scope },
  hook,
  close,
  saved,
}: {
  session: RemoteSession
  hook?: Webhook
  close: () => void
  saved: Saved
}) {
  const [url, setUrl] = useState(hook?.url ?? '')
  const [all, setAll] = useState(!hook?.events.length)
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set(hook?.events ?? []))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  function toggle(types: string[]) {
    const next = new Set(chosen)
    const add = groupState(types, chosen) !== 'all'
    for (const t of types) {
      if (add) next.add(t)
      else next.delete(t)
    }
    setChosen(next)
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    // An empty list means every change, so choosing nothing must not be sent.
    if (!all && !chosen.size) return setError('Choose at least one kind of change.')
    setBusy(true)
    setError('')
    const body = { url: url.trim(), events: all ? [] : [...chosen] }
    try {
      if (hook) {
        await api.changeWebhook(scope, hook.id, body)
        await saved('Webhook saved')
      } else await saved('Webhook added', await api.addWebhook(scope, body))
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <Modal title={hook ? 'Edit webhook' : 'Add webhook'} close={close}>
      <form className="wh-form" onSubmit={submit}>
        <label>
          Address
          <input
            required
            autoFocus
            type="url"
            maxLength={2048}
            placeholder="https://example.com/donloft"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
        </label>
        <small>The other app gives you this. It must start with https://.</small>
        <fieldset>
          <legend>Tell this app about</legend>
          <label className="check3">
            <input type="radio" name="wh-what" checked={all} onChange={() => setAll(true)} />
            All changes
          </label>
          <label className="check3">
            <input type="radio" name="wh-what" checked={!all} onChange={() => setAll(false)} />
            Only some
          </label>
          {!all && (
            <div className="wh-groups">
              {EVENT_GROUPS.map((g) => {
                const s = groupState(g.types, chosen)
                return (
                  <label className="check3" key={g.label}>
                    <input
                      type="checkbox"
                      checked={s === 'all'}
                      ref={(el) => {
                        if (el) el.indeterminate = s === 'some'
                      }}
                      onChange={() => toggle(g.types)}
                    />
                    <span>
                      {g.label}
                      <small>{g.detail}</small>
                    </span>
                  </label>
                )
              })}
            </div>
          )}
        </fieldset>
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
            {hook ? 'Save' : 'Add webhook'}
          </button>
        </footer>
      </form>
    </Modal>
  )
}

function NewSecret({
  session: { api, scope },
  hook,
  close,
  saved,
}: {
  session: RemoteSession
  hook: Webhook
  close: () => void
  saved: Saved
}) {
  const [leaked, setLeaked] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function make() {
    setBusy(true)
    setError('')
    try {
      await saved('New secret ready', await api.newWebhookSecret(scope, hook.id, leaked ? 0 : 24))
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <Modal title="Make a new signing secret?" close={close}>
      <p>
        {leaked
          ? 'The old secret stops working at once. The app refuses messages until it has the new one.'
          : 'The old secret keeps working for 24 hours, so the app has time to switch.'}
      </p>
      <label className="check3">
        <input type="checkbox" checked={leaked} onChange={() => setLeaked(!leaked)} />
        The old secret may have leaked. Stop it now
      </label>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <footer>
        <button className="btn" onClick={close}>
          Cancel
        </button>
        <button className="btn primary" disabled={busy} onClick={make}>
          Make new secret
        </button>
      </footer>
    </Modal>
  )
}
