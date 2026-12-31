'use client'
// Client approval, from both sides: what a visitor of a review link fills in, and what the owner sees.
import { useCallback, useEffect, useRef, useState } from 'react'
import { CheckCheck, MessageSquareText } from 'lucide-react'
import { noAnswer, type ClientAnswer, type VisitorAnswer } from '../lib/api'
import type { SendAnswer } from '../lib/remote'
import { dateTime } from './Actions'
import './link-answer.css'

const when = (iso: string) => dateTime(Date.parse(iso))
export const answerWords = (a: Pick<VisitorAnswer, 'answer'>) =>
  a.answer === 'approved' ? 'Approved' : 'Changes asked for'

const words = {
  version: { ask: 'Is this version right?', yes: 'Approve this version', what: 'this version' },
  files: { ask: 'Are these files right?', yes: 'Approve these files', what: 'these files' },
}

/** On the link's page: approve what it shows, or say what should change. */
export function AnswerLink({
  about = 'version',
  send,
  answered,
}: {
  about?: keyof typeof words
  send: SendAnswer
  /** The last answer about what is shown, from anyone with the link. */
  answered?: VisitorAnswer
}) {
  // The page of several files has the app's own buttons, not those of the front pages.
  const look =
    about === 'files' ? { main: 'btn primary', line: 'btn' } : { main: 'fbtn', line: 'fbtn line' }
  const [choice, choose] = useState<'approved' | 'changes'>()
  const [name, setName] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // Kept for a second try, so an answer whose reply was lost is not saved twice.
  const id = useRef<string>(undefined)
  const first = useRef<HTMLInputElement>(null)
  const said = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (choice) first.current?.focus()
  }, [choice])
  const change = (f: () => void) => {
    id.current = undefined
    f()
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!choice) return
    if (choice === 'changes' && !note.trim()) return setError('Write what should change.')
    setBusy(true)
    setError('')
    try {
      id.current ??= crypto.randomUUID()
      await send({
        id: id.current,
        answer: choice,
        name: name.trim(),
        ...(note.trim() ? { note: note.trim() } : {}),
      })
      id.current = undefined
      choose(undefined)
      setNote('')
      said.current?.focus()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="link-answer" aria-label="Your answer">
      <h2>{words[about].ask}</h2>
      <p ref={said} tabIndex={-1} aria-live="polite">
        {answered
          ? `${answerWords(answered)} by ${answered.name} on ${when(answered.createdAt)}.`
          : 'The person who sent this is waiting for your answer.'}
      </p>
      {!choice ? (
        <div className="front-ctas">
          <button className={look.main} onClick={() => change(() => choose('approved'))}>
            <CheckCheck /> Approve
          </button>
          <button className={look.line} onClick={() => change(() => choose('changes'))}>
            <MessageSquareText /> Ask for changes
          </button>
        </div>
      ) : (
        <form onSubmit={submit}>
          <label>
            Your name
            <input
              ref={first}
              required
              pattern=".*\S.*"
              maxLength={80}
              autoComplete="name"
              value={name}
              onChange={(e) => change(() => setName(e.target.value))}
            />
          </label>
          <label>
            {choice === 'changes' ? 'What should change?' : 'Message (optional)'}
            <textarea
              required={choice === 'changes'}
              maxLength={2000}
              rows={4}
              value={note}
              onChange={(e) => change(() => setNote(e.target.value))}
            />
          </label>
          <p>
            Your answer is about exactly {words[about].what}. The sender sees your name, the time
            and your message. Anyone with this link sees your name and answer.
          </p>
          {error && <p role="alert">{error}</p>}
          <div className="front-ctas">
            <button type="button" className={look.line} onClick={() => choose(undefined)}>
              Cancel
            </button>
            <button className={look.main} disabled={busy}>
              {busy ? 'Sending…' : choice === 'approved' ? words[about].yes : 'Send request'}
            </button>
          </div>
        </form>
      )}
    </section>
  )
}

/** Next to a new link: whether it asks for an answer. */
export function AskForAnswer({
  checked,
  change,
}: {
  checked: boolean
  change: (value: boolean) => void
}) {
  return (
    <div className="rv-permission">
      <label>
        <input type="checkbox" checked={checked} onChange={(e) => change(e.target.checked)} /> Ask
        for approval
      </label>
      <p>
        Whoever opens the link can approve the version they see or ask for changes. The name they
        type is not checked.
      </p>
    </div>
  )
}

/** For the owner: every answer about the file, newest first, links that have ended included. */
export function ClientAnswers({
  load,
  current,
  refresh,
}: {
  load: () => Promise<ClientAnswer[]>
  /** The file's version now. */
  current: string | undefined
  /** Read again when this changes. */
  refresh: unknown
}) {
  const [items, setItems] = useState<ClientAnswer[]>()
  const [error, setError] = useState('')
  const read = useCallback(
    () =>
      load().then(
        (a) => {
          setItems(a)
          setError('')
        },
        (e) =>
          setError(
            noAnswer(e)
              ? 'DonLoft did not answer. Answers from clients may be missing here.'
              : (e as Error).message,
          ),
      ),
    [load],
  )
  useEffect(() => {
    void read()
  }, [read, refresh])
  if (!items?.length && !error) return null
  return (
    <section className="client-answers" aria-label="Answers from clients">
      <h3>
        <CheckCheck /> Answers from clients
      </h3>
      {error && (
        <p role="alert" className="error">
          {error}{' '}
          <button className="textbtn" onClick={read}>
            Try again
          </button>
        </p>
      )}
      {!!items?.length && (
        <ul>
          {items.map((a) => (
            <li key={a.id}>
              <strong>
                {answerWords(a)} · v{a.versionNumber}
              </strong>
              <span>
                {a.name}, {when(a.createdAt)}
                {a.label && ` · Link for ${a.label}`}
              </span>
              {a.note && <q>{a.note}</q>}
              {a.versionId !== current && <small>The file has a newer version since.</small>}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
