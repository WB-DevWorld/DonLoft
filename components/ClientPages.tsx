'use client'
// For the sender: one private page for each client, with what was sent and what is asked for
// (docs/client-pages.md). On the Requests page, connected mode only.
import { useCallback, useEffect, useRef, useState } from 'react'
import { BookUser, Plus } from 'lucide-react'
import { noAnswer, type ClientPageInfo, type SentDelivery } from '../lib/api'
import type { RemoteSession } from '../lib/remote'
import type { FileRequest } from '../lib/requests'
import { latest, type Item } from '../lib/types'
import { LocalLink } from './Actions'
import { firstLogo, LogoPicker, SAME } from './LogoPicker'
import { Modal } from './Visual'
import './client-page.css'

const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })

type Props = {
  session: RemoteSession
  requests: FileRequest[]
  items: Item[]
  /** Save a file in Private and answer with its ID. */
  upload: (file: File) => Promise<string>
  /** What a file is used for has changed. */
  changed: () => void
  notify: (message: string) => void
}

export default function ClientPages({ session, requests, items, upload, changed, notify }: Props) {
  const { api, scope } = session
  const [pages, setPages] = useState<ClientPageInfo[]>()
  const [sent, setSent] = useState<SentDelivery[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [editing, edit] = useState<ClientPageInfo | 'new'>()
  const [ending, end] = useState<ClientPageInfo>()
  const load = useCallback(async () => {
    try {
      const [p, d] = await Promise.all([api.clientPages(scope), api.deliveries(scope)])
      setPages(p)
      setSent(d)
      setError('')
      return true
    } catch (e) {
      setError((e as Error).message)
      return false
    }
  }, [api, scope])
  useEffect(() => {
    void load()
  }, [load])

  /** Do it, then show how things are on the server, also when its answer was lost. */
  async function act(run: () => Promise<unknown>, message: string) {
    setBusy(true)
    setError('')
    try {
      await run()
      notify(message)
      await load()
      return true
    } catch (e) {
      setError((e as Error).message)
      if (noAnswer(e) && (await load()))
        setError('DonLoft did not answer at first. This list now shows how things are.')
      return false
    } finally {
      setBusy(false)
    }
  }
  const open = requests.filter((r) => r.token && r.expires > Date.now())
  return (
    <section className="dl-requests client-pages" aria-label="Pages for clients">
      <div className="dl-request-intro">
        <span className="dl-request-mark" aria-hidden="true">
          <BookUser size={27} />
        </span>
        <div>
          <h2>A page for each client</h2>
          <p>
            One private link with everything you sent a client and everything you ask them for,
            under your own name and logo. They need no account.
          </p>
        </div>
        <button className="btn primary" disabled={!pages} onClick={() => edit('new')}>
          <Plus /> New client page
        </button>
      </div>
      {error && (
        <p role="alert" className="red">
          {error}{' '}
          <button className="textbtn" onClick={load}>
            Try again
          </button>
        </p>
      )}
      {pages?.map((p) => (
        <article key={p.id} aria-label={'Page for ' + p.name}>
          <div className="dl-request-heading">
            <h3>{p.name}</h3>
            <span className={p.takenDown ? '' : 'is-open'}>{p.takenDown ? 'Blocked' : 'Open'}</span>
          </div>
          <p>
            From {p.sender} · Open until {day(p.expiresAt)}
            {p.hasPassword && ' · Password'}
            {!p.logo && ' · No logo'}
          </p>
          {p.logoHidden && (
            <p role="status">
              <strong>Your client does not see the logo now.</strong> Its file is blocked, still
              being checked, or in a department. Choose another under Change.
            </p>
          )}
          {p.takenDown ? (
            <p role="status">{p.takenDown.message}</p>
          ) : (
            <LocalLink token={p.token} at="client" />
          )}
          {p.items.length ? (
            <ul className="client-items">
              {p.items.map((x) => (
                <li key={x.id}>
                  <span>
                    <strong>{x.title}</strong>
                    <br />
                    <small>
                      {x.kind === 'delivery' ? 'Sent files' : 'File request'} ·{' '}
                      {x.live ? 'Open until ' + day(x.expiresAt) : 'Ended, not shown to the client'}
                    </small>
                  </span>
                  <button
                    className="textbtn"
                    disabled={busy}
                    aria-label={'Take off ' + x.title + ' from the page for ' + p.name}
                    onClick={() =>
                      act(
                        () => api.takeOffClientPage(scope, p.id, x.id),
                        'Took “' + x.title + '” off the page',
                      )
                    }
                  >
                    Take off
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p>Nothing on it yet.</p>
          )}
          {!p.takenDown && (
            <AddThing
              busy={busy}
              page={p}
              choices={[
                ...sent
                  .filter((d) => !p.items.some((x) => x.id === d.id))
                  .map((d) => ({ kind: 'delivery' as const, id: d.id, title: d.title })),
                ...open
                  .filter((r) => !p.items.some((x) => x.id === r.id))
                  .map((r) => ({ kind: 'request' as const, id: r.id, title: r.title })),
              ]}
              add={(x) =>
                act(
                  () => api.addToClientPage(scope, p.id, { kind: x.kind, id: x.id }),
                  'Put “' + x.title + '” on the page for ' + p.name,
                )
              }
            />
          )}
          <div className="dl-request-actions">
            {!p.takenDown && (
              <button className="btn" onClick={() => edit(p)}>
                Change
              </button>
            )}
            <button className="textbtn red" onClick={() => end(p)}>
              Withdraw page
            </button>
          </div>
        </article>
      ))}
      {editing && (
        <PageForm
          page={editing === 'new' ? undefined : editing}
          last={pages?.[0]}
          me={session.name}
          {...{ items, upload }}
          close={() => edit(undefined)}
          save={async (body, key) => {
            const was = editing === 'new' ? undefined : editing
            await (was
              ? api.changeClientPage(scope, was.id, body)
              : api.createClientPage(
                  scope,
                  {
                    ...body,
                    days: body.days ?? 90,
                    password: body.password ?? undefined,
                    logo: body.logo ?? undefined,
                  },
                  key,
                ))
            notify(was ? 'Changed the page for ' + body.name : 'Made a page for ' + body.name)
            edit(undefined)
            changed()
            await load()
          }}
        />
      )}
      {ending && (
        <Modal title={'Withdraw the page for ' + ending.name + '?'} close={() => end(undefined)}>
          <p>
            The link stops working at once and cannot be opened again. The files you sent keep their
            own links until you end those.
          </p>
          <footer>
            <button className="btn" onClick={() => end(undefined)}>
              Cancel
            </button>
            <button
              className="btn primary"
              disabled={busy}
              onClick={async () => {
                if (await act(() => api.endClientPage(scope, ending.id), 'Withdrew the page'))
                  changed()
                end(undefined)
              }}
            >
              Withdraw page
            </button>
          </footer>
        </Modal>
      )}
    </section>
  )
}

type Thing = { kind: 'delivery' | 'request'; id: string; title: string }
function AddThing({
  page,
  choices,
  busy,
  add,
}: {
  page: ClientPageInfo
  choices: Thing[]
  busy: boolean
  add: (x: Thing) => Promise<boolean>
}) {
  const [id, pick] = useState('')
  const chosen = choices.find((x) => x.id === id)
  if (!choices.length) return null
  return (
    <form
      className="client-add"
      onSubmit={async (e) => {
        e.preventDefault()
        if (chosen && (await add(chosen))) pick('')
      }}
    >
      <label>
        Put on this page
        <select
          required
          aria-label={'Put on the page for ' + page.name}
          value={chosen ? id : ''}
          onChange={(e) => pick(e.target.value)}
        >
          <option value="">Choose…</option>
          {(['delivery', 'request'] as const).map((kind) => {
            const some = choices.filter((x) => x.kind === kind)
            return some.length ? (
              <optgroup key={kind} label={kind === 'delivery' ? 'Sent files' : 'File requests'}>
                {some.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.title}
                  </option>
                ))}
              </optgroup>
            ) : null
          })}
        </select>
      </label>
      <button className="btn" disabled={busy}>
        Add
      </button>
    </form>
  )
}

type Body = {
  name: string
  sender: string
  message: string
  days?: 30 | 90 | 365
  password?: string | null
  logo?: { itemId: string; versionId: string } | null
}
function PageForm({
  page,
  last,
  me,
  items,
  upload,
  save,
  close,
}: {
  page?: ClientPageInfo
  /** The page made last: its sender and logo are the best first guess. */
  last?: ClientPageInfo
  me: string
  items: Item[]
  upload: (file: File) => Promise<string>
  save: (body: Body, key: string) => Promise<void>
  close: () => void
}) {
  const from = page ?? last
  const [name, setName] = useState(page?.name ?? '')
  const [sender, setSender] = useState(from?.sender ?? me)
  const [message, setMessage] = useState(page?.message ?? '')
  const [days, setDays] = useState(page ? '' : '90')
  const [password, setPassword] = useState('')
  const [open, setOpen] = useState(false)
  const tried = useRef<{ what: string; key: string }>(undefined)
  // What the page has already stays a choice. A new page does not start with one that is not shown.
  const [first] = useState(() =>
    firstLogo(items, page || !last?.logoHidden ? from?.logo : undefined),
  )
  const [logo, setLogo] = useState(first.value)
  const [uploading, setUploading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    const picture = items.find((x) => x.id === logo)
    const wanted = picture
      ? { itemId: picture.id, versionId: latest(picture)!.id }
      : logo === SAME
        ? from!.logo!
        : null
    // Left as it is, it is not sent: the rest can change while its file may not be shown.
    const same = !!page && (page.logo?.versionId ?? null) === (wanted?.versionId ?? null)
    try {
      const body: Body = {
        name: name.trim(),
        sender: sender.trim(),
        message: message.trim(),
        ...(days ? { days: Number(days) as Body['days'] } : {}),
        ...(open ? { password: null } : password ? { password } : {}),
        ...(same ? {} : { logo: wanted }),
      }
      // A second try of the same form is the same page.
      const what = JSON.stringify(body)
      if (tried.current?.what !== what) tried.current = { what, key: crypto.randomUUID() }
      await save(body, tried.current.key)
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <Modal title={page ? 'Change the page for ' + page.name : 'New client page'} close={close}>
      <form className="dl-request-form client-form" onSubmit={submit}>
        <label>
          Client
          <input
            autoFocus
            required
            pattern=".*\S.*"
            maxLength={80}
            autoComplete="off"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          Your name or business
          <input
            required
            pattern=".*\S.*"
            maxLength={80}
            autoComplete="organization"
            value={sender}
            onChange={(e) => setSender(e.target.value)}
          />
        </label>
        <LogoPicker
          {...{ items, upload }}
          now={first.now}
          value={logo}
          change={setLogo}
          busy={setUploading}
        />
        <label>
          Message (optional)
          <input
            maxLength={1000}
            autoComplete="off"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
          />
        </label>
        <label>
          {page ? 'Open until ' + day(page.expiresAt) : 'Close after'}
          <select value={days} onChange={(e) => setDays(e.target.value)}>
            {page && <option value="">Leave as it is</option>}
            {[30, 90, 365].map((n) => (
              <option key={n} value={n}>
                {page ? n + ' days from now' : n + ' days'}
              </option>
            ))}
          </select>
        </label>
        <label>
          {page?.hasPassword ? 'New password' : 'Password (optional)'}
          <input
            minLength={6}
            maxLength={128}
            autoComplete="off"
            spellCheck={false}
            disabled={open}
            placeholder={page?.hasPassword ? 'Leave empty to keep the one it has' : ''}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {page?.hasPassword && (
          <label className="dl-request-tell">
            <input type="checkbox" checked={open} onChange={(e) => setOpen(e.target.checked)} />
            <span>Remove the password</span>
          </label>
        )}
        {error && (
          <p role="alert" className="red">
            {error}
          </p>
        )}
        <footer>
          <button type="button" className="btn" onClick={close}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || uploading}>
            {busy ? 'Saving…' : page ? 'Save changes' : 'Make page'}
          </button>
        </footer>
      </form>
    </Modal>
  )
}
