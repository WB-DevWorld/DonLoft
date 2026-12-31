'use client'
import { useEffect, useRef, useState } from 'react'
import {
  ArrowUpFromLine,
  CheckCircle2,
  Clock3,
  Copy,
  FolderOpen,
  Inbox,
  LockKeyhole,
  Plus,
  X,
} from 'lucide-react'
import { bytes, type Space, type Model } from '../lib/types'
import { label } from '../lib/model'
import {
  activeRequest,
  acceptFiles,
  closeRequest,
  createRequest,
  receiveFiles,
  validateSubmission,
  type RequestCommit,
} from '../lib/requests'
import { Logo, Modal } from './Visual'
import { ReportLink } from './Report'
import { connected, type SendNews } from '../lib/remote'
import './requests.css'

type Props = {
  model: Model
  space: Space
  go: (dest: string) => void
  token: string
  save: RequestCommit
  /** A change is on its way to the server: what it makes has no address yet. */
  saving?: boolean
  /** Connected mode: send a file to the server instead of this browser. */
  send?: (file: File, news: (n: SendNews) => void, signal: AbortSignal) => Promise<void>
  /** Connected mode: remove what arrived of a file the sender took off the list. */
  forget?: (file: File) => Promise<void>
  /** Connected mode, when the server sends email: the owner's verified address. */
  email?: string
}
const date = (n: number) =>
  new Date(n).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
function useClock(expiries: number[]) {
  const [now, setNow] = useState(Date.now)
  const next = Math.min(...expiries.filter((x) => x > now))
  useEffect(() => {
    if (!Number.isFinite(next)) return
    const timeout = setTimeout(
      () => setNow(Date.now()),
      Math.max(1, Math.min(next - Date.now(), 86400000)),
    )
    return () => clearTimeout(timeout)
  }, [next, now])
  return now
}
export function Requests(props: Props) {
  return <Owner key={props.space} {...props} />
}
function Owner({ model, space, go, save, email, saving }: Props) {
  const now = useClock(
    model.requests?.filter((r) => r.token && r.space === space).map((r) => r.expires) ?? [],
  )
  const [creating, setCreating] = useState(false)
  const [title, setTitle] = useState('')
  const [days, setDays] = useState('7')
  const [tell, setTell] = useState(true)
  const [error, fail] = useState('')
  const [copy, setCopy] = useState('')
  const [notice, setNotice] = useState('')
  const [closing, setClosing] = useState('')
  const all = model.requests ?? []
  const requests = all.filter((r) => r.space === space)
  const current = requests.find((r) => r.id === closing)
  return (
    <div className="dl-requests">
      <section className="dl-request-intro">
        <span className="dl-request-mark">
          <Inbox size={27} />
        </span>
        <div>
          <h2>Collect files privately</h2>
          <p>
            Ask for files with a link. Whatever people send arrives in a new folder in your{' '}
            {label(space)} files.
          </p>
        </div>
        <button
          className="btn primary"
          onClick={() => {
            fail('')
            setCreating(true)
          }}
        >
          <Plus />
          New request
        </button>
      </section>
      <p className="dl-request-note">
        <LockKeyhole size={16} />{' '}
        {connected
          ? 'Anyone with a request link can send files, without an account. They cannot see or download anything.'
          : 'Upload-only links work in this browser profile for the preview. Use test files.'}
      </p>
      {!requests.length ? (
        <div className="dl-request-empty">
          <h3>No requests yet</h3>
          <p>Use one to collect photos, receipts or drafts. You choose when it closes.</p>
        </div>
      ) : (
        requests.map((r) => {
          const folder = model.items.find(
            (x) => x.id === r.folderId && x.space === space && x.folder && !x.trash,
          )
          const active = !!r.token && !!folder && r.expires > now
          const url = location.origin + location.pathname + '#drop/' + r.token
          return (
            <article key={r.id}>
              <div className="dl-request-heading">
                <h3>{r.title}</h3>
                <span className={active ? 'is-open' : ''}>
                  {!r.token || !folder ? 'Closed' : active ? 'Open' : 'Expired'}
                </span>
              </div>
              <p>
                {r.received} received{' '}
                {r.token && (
                  <>
                    {' '}
                    · {active ? 'Expires' : 'Expired'} {date(r.expires)}
                  </>
                )}
                {active && r.notify && <> · Emails you when files arrive</>}
              </p>
              <div className="dl-request-actions">
                {folder && (
                  <button
                    className="btn"
                    title={folder.name}
                    onClick={() => go('private/' + r.folderId)}
                  >
                    <FolderOpen />
                    Open folder
                  </button>
                )}
                {active && (
                  <>
                    <button className="btn" disabled={saving} onClick={() => go('drop/' + r.token)}>
                      Open upload page
                    </button>
                    <button
                      className="btn"
                      disabled={saving}
                      onClick={async () => {
                        if (copy === r.id) {
                          setCopy('')
                          return
                        }
                        setCopy(r.id)
                        try {
                          await navigator.clipboard.writeText(url)
                          setNotice('Link copied.')
                        } catch {
                          setNotice('Select and copy this link manually.')
                        }
                      }}
                    >
                      <Copy />
                      {copy === r.id ? 'Hide link' : 'Copy link'}
                    </button>
                    <button
                      className="textbtn red"
                      onClick={() => {
                        fail('')
                        setClosing(r.id)
                      }}
                    >
                      Close request
                    </button>
                  </>
                )}
              </div>
              {active && !saving && copy === r.id && (
                <>
                  <p role="status">{notice}</p>
                  <input
                    className="dl-request-url"
                    aria-label="Copy upload link"
                    value={url}
                    readOnly
                    autoFocus
                    onFocus={(e) => e.target.select()}
                    onClick={(e) => e.currentTarget.select()}
                  />
                </>
              )}
            </article>
          )
        })
      )}
      {creating && (
        <Modal title="New file request" close={() => setCreating(false)}>
          <form
            className="dl-request-form"
            onSubmit={(e) => {
              e.preventDefault()
              try {
                const next = createRequest(
                  model.items,
                  all,
                  space,
                  title,
                  Number(days),
                  Date.now(),
                  !!email && tell,
                )
                if (!save(next.items, next.requests, 'Created a file request', space))
                  throw Error('Could not create this request. Reload and try again.')
                setCreating(false)
                setTitle('')
                setDays('7')
              } catch (err) {
                fail(err instanceof Error ? err.message : 'Could not save.')
              }
            }}
          >
            <label>
              Public request title
              <input
                autoFocus
                required
                pattern=".*\S.*"
                maxLength={80}
                placeholder="Campaign photos"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <p>
              Anyone with this link can see the title and submit files. You’ll find them in a new
              folder in Private.
            </p>
            <label>
              Close after
              <select value={days} onChange={(e) => setDays(e.target.value)}>
                <option value="1">1 day</option>
                <option value="7">7 days</option>
                <option value="30">30 days</option>
              </select>
            </label>
            {email && (
              <label className="dl-request-tell">
                <input type="checkbox" checked={tell} onChange={(e) => setTell(e.target.checked)} />
                <span>Email {email} when files arrive</span>
              </label>
            )}
            {error && (
              <p role="alert" className="red">
                {error}
              </p>
            )}
            <footer>
              <button type="button" className="btn" onClick={() => setCreating(false)}>
                Cancel
              </button>
              <button className="btn primary">Create request</button>
            </footer>
          </form>
        </Modal>
      )}
      {current && (
        <Modal title="Close this request?" close={() => setClosing('')}>
          <p>
            The link for {current.title} will stop accepting uploads. Files already received stay in
            Private.
          </p>
          {error && (
            <p role="alert" className="red">
              {error}
            </p>
          )}
          <footer>
            <button className="btn" onClick={() => setClosing('')}>
              Cancel
            </button>
            <button
              className="btn danger"
              onClick={() => {
                try {
                  if (
                    save(
                      model.items,
                      closeRequest(all, space, current.id),
                      'Closed a file request',
                      space,
                    )
                  ) {
                    setClosing('')
                    return
                  }
                } catch {
                  /* fall through */
                }
                fail('Could not close this request. Reload and try again.')
              }}
            >
              Close request
            </button>
          </footer>
        </Modal>
      )}
    </div>
  )
}

export function Drop(props: Props) {
  return <SubmitFiles key={props.token} {...props} />
}
/** How far one chosen file is. `problem` is why the server did not take it. */
type Progress = { sent?: number; done?: boolean; problem?: string }
function SubmitFiles({ model, token, go, save, send, forget }: Props) {
  const now = useClock(model.requests?.filter((r) => r.token === token).map((r) => r.expires) ?? [])
  const r = activeRequest(model, token, now)
  const [files, list] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  const [done, sent] = useState(false)
  const [error, fail] = useState('')
  const [progress, setProgress] = useState(new Map<File, Progress>())
  const [waiting, setWaiting] = useState(false)
  const note = (file: File, p: Progress) => setProgress((all) => new Map(all).set(file, p))
  const input = useRef<HTMLInputElement>(null)
  const flight = useRef<AbortController | null>(null)
  useEffect(() => () => flight.current?.abort(), [])
  useEffect(() => {
    if (!busy) return
    const ask = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', ask)
    return () => window.removeEventListener('beforeunload', ask)
  }, [busy])
  function choose(batch: File[]) {
    if (!batch.length || busy) return
    try {
      validateSubmission([...files, ...batch], r?.takes)
      list([...files, ...batch])
      fail('')
    } catch (err) {
      fail(err instanceof Error ? err.message : 'Unable to add files.')
    }
  }
  const unsent = files.filter((f) => !progress.get(f)?.done).length
  async function submit() {
    if (flight.current || !files.length || !r) return
    const controller = new AbortController()
    flight.current = controller
    setBusy(true)
    fail('')
    try {
      if (send) {
        // One that is refused does not keep the others back.
        let refused = 0
        for (const file of files) {
          if (progress.get(file)?.done) continue
          note(file, { sent: 0 })
          try {
            await send(
              file,
              (n) => ('waiting' in n ? setWaiting(n.waiting) : note(file, { sent: n.sent })),
              controller.signal,
            )
            note(file, { done: true })
          } catch (err) {
            if (controller.signal.aborted) throw err
            refused++
            note(file, { problem: err instanceof Error ? err.message : 'Not sent. Try again.' })
          }
        }
        if (refused)
          throw Error(refused === 1 ? 'One file was not sent.' : refused + ' files were not sent.')
      } else await receiveFiles(model, token, files, save, controller.signal)
      sent(true)
      list([])
      setProgress(new Map())
    } catch (err) {
      if (controller.signal.aborted) fail('Stopped. Press Send to carry on from here.')
      else fail(err instanceof Error ? err.message : 'Unable to send. Try again.')
    } finally {
      flight.current = null
      setBusy(false)
      setWaiting(false)
    }
  }
  return (
    <main
      className="dl-receive"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => e.preventDefault()}
    >
      <button aria-label="DonLoft home" onClick={() => go('welcome')}>
        <Logo />
      </button>
      <section>
        {!r ? (
          <>
            <LockKeyhole />
            <h1>Request unavailable</h1>
            <p>
              {connected
                ? 'This request may be closed or expired. Ask the sender for a new link.'
                : 'This request may be closed, expired or open in a different browser profile.'}
            </p>
            <button className="btn" onClick={() => go('welcome')}>
              Go to DonLoft
            </button>
          </>
        ) : done ? (
          <>
            <CheckCircle2 />
            <h1>Files received</h1>
            <p>
              {connected
                ? 'Your files were delivered. The person who asked for them can see them now.'
                : 'Your test files were saved in this browser.'}
            </p>
            <button className="btn" onClick={() => sent(false)}>
              Send more files
            </button>
          </>
        ) : (
          <>
            <span className="dl-request-mark">
              <Inbox size={26} />
            </span>
            <h1>{r.title}</h1>
            <p>
              <Clock3 size={15} /> Open until {date(r.expires)}
            </p>
            <input
              ref={input}
              aria-label="Select request files"
              hidden
              type="file"
              multiple
              accept={r.takes ? r.takes.types.map((x) => '.' + x).join() : acceptFiles}
              onChange={(e) => {
                choose(Array.from(e.target.files || []))
                e.target.value = ''
              }}
            />
            <button
              className="dl-receive-choose"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                choose(Array.from(e.dataTransfer.files))
              }}
              onClick={() => input.current?.click()}
              disabled={busy}
            >
              <ArrowUpFromLine />
              <strong>Choose files</strong>
              <span>or drop them here</span>
            </button>
            <small>
              {r.takes ? (
                <>
                  Up to {r.takes.files} files, {bytes(r.takes.bytes)} each
                  <br />
                  Photos, video, audio, documents and ZIP
                </>
              ) : (
                <>
                  Up to 10 files · 25 MB total
                  <br />
                  JPG, PNG, WebP, MP4, MP3, PDF or TXT
                </>
              )}
            </small>
            {files.map((file, i) => {
              const p = progress.get(file)
              const percent = Math.floor((100 * (p?.sent ?? 0)) / file.size)
              return (
                <div className="dl-receive-file" key={i}>
                  <span>
                    {file.name}
                    {p?.problem && <small className="red">{p.problem}</small>}
                  </span>
                  <small>
                    {p?.done ? 'Sent' : p?.sent !== undefined ? percent + '%' : bytes(file.size)}
                  </small>
                  {!p?.done && (
                    <button
                      className="icon"
                      aria-label={'Remove ' + file.name}
                      disabled={busy}
                      onClick={() => {
                        const left = files.filter((_, j) => i !== j)
                        fail('')
                        // Everything that is left has arrived already.
                        if (left.length && left.every((f) => progress.get(f)?.done)) {
                          sent(true)
                          list([])
                          setProgress(new Map())
                        } else list(left)
                        void forget?.(file)
                      }}
                    >
                      <X size={18} />
                    </button>
                  )}
                  {busy && p?.sent !== undefined && (
                    <progress aria-label={'Sending ' + file.name} max={100} value={percent} />
                  )}
                </div>
              )
            })}
            {waiting && (
              <p role="status">Waiting for the connection. Sending carries on by itself.</p>
            )}
            {error && (
              <p role="alert" className="red">
                {error}
              </p>
            )}
            {!!files.length && (
              <button className="btn primary" disabled={!unsent || busy} onClick={submit}>
                {busy ? (send ? 'Sending…' : 'Saving…') : unsent === 1 ? 'Send file' : 'Send files'}
              </button>
            )}
            {busy && send && (
              <button className="btn" onClick={() => flight.current?.abort()}>
                Stop
              </button>
            )}
            {!!files.length && send && (
              <p>
                If this page closes, open the link again within a day and choose the same file. It
                carries on where it stopped.
              </p>
            )}
            <p>
              {connected
                ? 'Upload only. You will not see other people’s files.'
                : 'Upload-only preview. Use test files. Nothing leaves this browser.'}
            </p>
            {connected && <ReportLink what="file request" path={'drop/' + token} hidden />}
          </>
        )}
      </section>
    </main>
  )
}
