'use client'
// Sending, in one place with three ways: a link anyone can open, one person by name, or a public page
// (docs/35-deliveries.md). The link holds one file, several, or a folder, as they are now.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Check,
  Copy,
  ExternalLink,
  Globe2,
  Link2,
  LockKeyhole,
  Share2,
  UserRound,
} from 'lucide-react'
import { noAnswer, type LeftOut, type SentLink } from '../lib/api'
import type { RemoteSession } from '../lib/remote'
import { bytes, type Item } from '../lib/types'
import { dateTime } from './Actions'
import { Choice, Modal, TypeIcon } from './Visual'
import './access-v2.css'
import './send.css'

export type Way = 'send' | 'invite' | 'publish'
const WAYS = {
  send: { icon: Link2, name: 'Send a link' },
  invite: { icon: UserRound, name: 'Invite a person' },
  publish: { icon: Globe2, name: 'Publish' },
}
/** Which ways there are for what was chosen. A sensitive document only goes to people by name. */
export const waysFor = (chosen: Item[]): Way[] =>
  chosen.length !== 1
    ? ['send']
    : chosen[0]!.sensitive
      ? ['invite']
      : chosen[0]!.folder
        ? ['send', 'invite']
        : ['send', 'invite', 'publish']

export function SendWays({
  ways,
  now,
  change,
}: {
  ways: Way[]
  now: Way
  change: (w: Way) => void
}) {
  if (ways.length < 2) return null
  return (
    <div className="snd-ways" role="group" aria-label="How to send it">
      {ways.map((w) => {
        const { icon: I, name } = WAYS[w]
        return (
          <button key={w} type="button" aria-pressed={w === now} onClick={() => change(w)}>
            <I size={18} aria-hidden="true" />
            {name}
          </button>
        )
      })}
    </div>
  )
}

const REASONS: Record<LeftOut['reason'], string> = {
  sensitive: 'marked as an identity, money or legal document',
  being_checked: 'still being checked for viruses',
  blocked: 'blocked, not safe to send',
}
const address = (token: string) => location.origin + location.pathname + '#delivery/' + token
const files = (n: number) => (n === 1 ? '1 file' : n.toLocaleString(undefined) + ' files')

/** Copy, look at it, and hand it to another app where the device offers that. */
function LinkRow({ token, title, label }: { token: string; title: string; label: string }) {
  const [copied, setCopied] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 2500)
    return () => clearTimeout(timer)
  }, [copied])
  const url = address(token)
  return (
    <div className="snd-link">
      <input
        ref={field}
        readOnly
        value={url}
        aria-label={label}
        onFocus={(e) => e.target.select()}
      />
      <button
        type="button"
        className="btn primary"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(url)
            setCopied(true)
          } catch {
            field.current?.focus()
          }
        }}
      >
        {copied ? <Check /> : <Copy />}
        <span aria-live="polite">{copied ? 'Copied' : 'Copy link'}</span>
      </button>
      {typeof navigator.share === 'function' && (
        <button
          type="button"
          className="btn"
          onClick={() => void navigator.share({ title, url }).catch(() => {})}
        >
          <Share2 /> Share…
        </button>
      )}
      <a className="btn" href={url} target="_blank" rel="noreferrer">
        <ExternalLink /> See what they see
      </a>
    </div>
  )
}

/** Links that were sent and still open: what they hold, how often they were used, and ending them. */
export function SentLinks({
  session,
  itemId,
  skip,
  notify,
  changed,
}: {
  session: RemoteSession
  /** Only links that hold this file. */
  itemId?: string
  /** One that is shown elsewhere in the dialog already. */
  skip?: string
  notify: (message: string) => void
  changed: () => void
}) {
  const { api, scope } = session
  const [links, setLinks] = useState<SentLink[]>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const load = useCallback(
    () =>
      api.sentLinks(scope, itemId).then(
        (all) => {
          setLinks(all)
          return true
        },
        (e) => {
          setError((e as Error).message)
          return false
        },
      ),
    [api, scope, itemId],
  )
  useEffect(() => {
    void load()
  }, [load, skip])
  const shown = links?.filter((l) => l.id !== skip)
  if (!shown?.length && !error) return null
  const list = (
    <>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {shown?.map((l) => (
        <article key={l.id} className="snd-sent" aria-label={l.title}>
          <div className="dl-access-row">
            <strong className="grow">{l.title}</strong>
            <button
              type="button"
              className="dl-revoke"
              disabled={busy}
              aria-label={'Withdraw the link to ' + l.title}
              onClick={async () => {
                setBusy(true)
                setError('')
                try {
                  await api.endSentLink(scope, l.id)
                  notify('Withdrew the link to ' + l.title)
                  await load()
                  changed()
                } catch (e) {
                  setError((e as Error).message)
                  // It may have ended although the answer was lost, so show how things really are.
                  if (noAnswer(e) && (await load()))
                    setError('DonLoft did not answer at first. This list now shows how things are.')
                } finally {
                  setBusy(false)
                }
              }}
            >
              Withdraw
            </button>
          </div>
          <p>
            {files(l.fileCount)} · {bytes(l.bytes)} · until {dateTime(Date.parse(l.expiresAt))}
            {l.hasPassword && (
              <>
                {' · '}
                <LockKeyhole size={13} aria-hidden="true" /> Password
              </>
            )}
          </p>
          <p>
            {l.maxDownloads
              ? `${l.downloads.toLocaleString(undefined)} of ${l.maxDownloads.toLocaleString(undefined)} downloads used`
              : l.downloads
                ? `Opened or downloaded ${l.downloads === 1 ? 'once' : l.downloads.toLocaleString(undefined) + ' times'}`
                : 'Not downloaded yet'}
          </p>
          {l.token && <LinkRow token={l.token} title={l.title} label={'Link to ' + l.title} />}
        </article>
      ))}
    </>
  )
  return itemId ? (
    <section aria-label="Links you sent">
      <h3>
        <Link2 /> Links you sent
      </h3>
      <p>Anyone with one of these links can open and download what is in it.</p>
      {list}
    </section>
  ) : (
    <details className="dl-past snd-all">
      <summary>Links that are still open ({shown?.length ?? 0})</summary>
      {list}
    </details>
  )
}

const none = { title: '', message: '', password: '', max: '' }
type Props = {
  session: RemoteSession
  chosen: Item[]
  way: 'send' | 'invite'
  change: (w: Way) => void
  /** The people panel of the one file or folder. */
  people?: ReactNode
  notify: (message: string) => void
  changed: () => void
  /** Review links and everything else that is shared of one file. */
  manage?: () => void
  close: () => void
}
export default function Send(p: Props) {
  const { session, chosen, way, notify, changed, close } = p
  const { api, scope } = session
  const [days, setDays] = useState('7 days')
  const [more, setMore] = useState(none)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [made, setMade] = useState<SentLink & { leftOut: LeftOut[] }>()
  // One key for one form: pressing again after a lost answer finds the same link.
  const once = useRef<{ key: string; body: string }>(undefined)
  const done = useRef<HTMLDivElement>(null)
  const one = chosen.length === 1 ? chosen[0] : undefined
  const what = one
    ? one.folder
      ? 'this folder'
      : 'this file'
    : 'these ' + chosen.length + ' items'
  const set = (part: Partial<typeof none>) => setMore({ ...more, ...part })
  useEffect(() => {
    if (made) done.current?.focus()
  }, [made])

  async function send(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    const body = {
      items: chosen.map((x) => ({ itemId: x.id })),
      days: parseInt(days) as 1 | 7 | 30,
      ...(more.title.trim() ? { title: more.title.trim() } : {}),
      ...(more.message.trim() ? { message: more.message.trim() } : {}),
      ...(more.password ? { password: more.password } : {}),
      ...(more.max ? { maxDownloads: Number(more.max) } : {}),
    }
    const text = JSON.stringify(body)
    if (once.current?.body !== text) once.current = { key: crypto.randomUUID(), body: text }
    try {
      const link = await api.sendLink(scope, body, once.current.key)
      setMade(link)
      changed()
      // Not every browser allows this after a wait. The button beside the link always works.
      navigator.clipboard?.writeText(address(link.token!)).then(
        () => notify('Link copied'),
        () => {},
      )
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title="Send" close={close} wide>
      <div className="dl-access-file">
        <span>{one ? <TypeIcon x={one} /> : <Copy />}</span>
        <div>
          <strong>{one ? one.name : chosen.length + ' items'}</strong>
          <small>
            {one
              ? one.folder
                ? 'Folder'
                : bytes(one.versions.at(-1)?.size ?? 0)
              : chosen
                  .slice(0, 3)
                  .map((x) => x.name)
                  .join(', ') + (chosen.length > 3 ? ` and ${chosen.length - 3} more` : '')}
          </small>
        </div>
      </div>
      <SendWays ways={waysFor(chosen)} now={way} change={p.change} />
      <div className="dl-access">
        {way === 'invite' ? (
          p.people
        ) : made ? (
          <div ref={done} tabIndex={-1} className="snd-made" role="group" aria-label="Your link">
            <h3>
              <Check /> Your link is ready
            </h3>
            <p>
              Anyone with it can open and download {files(made.fileCount)} until{' '}
              {dateTime(Date.parse(made.expiresAt))}. No account needed.
              {made.hasPassword && ' Send the password separately. It is not shown again.'}
            </p>
            <LinkRow token={made.token!} title={made.title} label="Link" />
            {!!made.leftOut.length && (
              <div role="alert" className="snd-left">
                <strong>
                  {made.leftOut.length === 1
                    ? '1 file was left out'
                    : files(made.leftOut.length) + ' were left out'}
                </strong>
                <ul>
                  {made.leftOut.map((f, i) => (
                    <li key={i}>
                      {f.name}: {REASONS[f.reason]}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ) : (
          <form className="snd-form" onSubmit={send}>
            <p>
              <strong>Anyone with the link</strong> can open and download {what}, without an
              account. They get {one ? 'it' : 'them'} as {one ? 'it is' : 'they are'} now: later
              changes stay with you.
            </p>
            <div className="snd-go">
              <Choice
                label="The link works for"
                value={days}
                onChange={setDays}
                options={['1 day', '7 days', '30 days']}
              />
              <button className="btn primary" disabled={busy}>
                <Link2 /> {busy ? 'Making the link…' : 'Create link'}
              </button>
            </div>
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            <details className="dl-link-limits">
              <summary>Title, message, password and download limit</summary>
              <label className="field">
                Title
                <input
                  maxLength={80}
                  autoComplete="off"
                  placeholder={one ? one.name : 'What you are sending (optional)'}
                  value={more.title}
                  onChange={(e) => set({ title: e.target.value })}
                />
              </label>
              <label className="field">
                Message
                <textarea
                  rows={3}
                  maxLength={1000}
                  placeholder="Shown above the files (optional)"
                  value={more.message}
                  onChange={(e) => set({ message: e.target.value })}
                />
              </label>
              <label className="field">
                Password
                <input
                  type="text"
                  minLength={6}
                  maxLength={128}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="At least 6 characters (optional)"
                  value={more.password}
                  onChange={(e) => set({ password: e.target.value })}
                />
                <small>Send it separately from the link. It is not shown again.</small>
              </label>
              <label className="field">
                Download limit
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={100000}
                  step={1}
                  placeholder="No limit"
                  value={more.max}
                  onChange={(e) => set({ max: e.target.value })}
                />
                <small>Each person counts once a day, however many files they take.</small>
              </label>
            </details>
            {one && !one.folder && p.manage && (
              <p>
                For comments, or a link that follows your changes,{' '}
                <button type="button" className="textbtn" onClick={p.manage}>
                  make a review link
                </button>
              </p>
            )}
          </form>
        )}
        {way === 'send' && (
          <SentLinks {...{ session, notify, changed }} skip={made?.id} key={made?.id} />
        )}
        <p className="dl-keep">Withdrawing a link does not delete copies already downloaded.</p>
        <footer>
          <button className="btn" onClick={close}>
            Done
          </button>
        </footer>
      </div>
    </Modal>
  )
}
