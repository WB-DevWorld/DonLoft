// What someone sees through a review link or a published file's link. The website is Website.tsx.
import { ApiProblem, noAnswer } from '../lib/api'
import { connected, type SendAnswer } from '../lib/remote'
import type { AnnotationAccess } from '../lib/annotations'
import { CloudOff } from 'lucide-react'
import { useRef, useState } from 'react'
import { Download, LockKeyhole } from 'lucide-react'
import { Logo, Thumb, TypeIcon } from './Visual'
import Preview from './Preview'
import { Item, bytes, latest } from '../lib/types'
import { sourceLine } from '../lib/about'
import { downloadVersion } from '../lib/blobs'
import { ReportLink } from './Report'
import { AnswerLink } from './LinkAnswer'
import './front.css'

export function Reader({
  item,
  close,
  annotations,
}: {
  item: Item
  close: () => void
  annotations?: AnnotationAccess
}) {
  const [error, setError] = useState('')
  return (
    <>
      <Preview
        item={item}
        readOnly
        annotations={annotations}
        onClose={close}
        onShare={() => {}}
        onRestore={() => {}}
        onPeer={() => {}}
        onUpload={() => {}}
        onStar={() => {}}
        notify={setError}
      />
      {error && (
        <div role="status" className="toast">
          {error}
        </div>
      )}
    </>
  )
}
function LinkPassword({ unlock }: { unlock: (password: string) => Promise<void> }) {
  const [password, setPassword] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const field = useRef<HTMLInputElement>(null)
  return (
    <>
      <span className="front-symbol">
        <LockKeyhole />
      </span>
      <h1>This link has a password</h1>
      <p>Enter the password you were given. If you do not have it, ask whoever sent the link.</p>
      <form
        className="recipient-password"
        onSubmit={async (e) => {
          e.preventDefault()
          setBusy(true)
          setError('')
          try {
            await unlock(password)
          } catch (e) {
            setError(e instanceof ApiProblem ? e.message : 'Could not check it. Try again.')
            setBusy(false)
            field.current?.select()
          }
        }}
      >
        <label>
          Password
          <input
            ref={field}
            type="password"
            autoComplete="off"
            required
            maxLength={128}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <button className="fbtn" disabled={busy || !password}>
          Open link
        </button>
      </form>
    </>
  )
}
/** A visitor's link could not be read. Never say that it ended: nobody knows yet. */
function NoAnswer() {
  return (
    <>
      <span className="front-symbol">
        <CloudOff />
      </span>
      <h1>DonLoft did not answer</h1>
      <p>This says nothing about the link. Check your connection and try again.</p>
      <button className="fbtn" onClick={() => location.reload()}>
        Try again
      </button>
    </>
  )
}
export function Recipient({
  annotations,
  item,
  problem,
  unlock,
  answer,
  review,
  go,
  signed,
  token,
}: {
  item?: Item
  /** Why the link did not open. */
  problem?: ApiProblem
  unlock?: (password: string) => Promise<void>
  /** Sends an answer, on a link that asks for one. */
  answer?: SendAnswer
  /** The link's own code, to report what it shows. */
  token?: string
  annotations?: AnnotationAccess
  review: boolean
  go: (s: string) => void
  signed: boolean
}) {
  const [read, set] = useState(false),
    [error, warn] = useState('')
  const v = item && latest(item)
  return (
    <div className="front recipient">
      <header className="front-inner mast">
        <button onClick={() => go(signed ? 'home' : 'welcome')}>
          <Logo />
        </button>
        <button className="fbtn line" onClick={() => go(signed ? 'home' : 'welcome')}>
          Back to DonLoft
        </button>
      </header>
      <main className="recipient-pane">
        {problem?.code === 'password_required' && unlock ? (
          <LinkPassword unlock={unlock} />
        ) : problem && (noAnswer(problem) || problem.status >= 500) ? (
          <NoAnswer />
        ) : !item || !v ? (
          <>
            <span className="front-symbol">
              <LockKeyhole />
            </span>
            <h1>
              {problem?.code === 'download_limit'
                ? 'Download limit reached'
                : problem?.code === 'being_checked'
                  ? 'Still being checked'
                  : 'Link unavailable'}
            </h1>
            <p>
              {problem?.code === 'download_limit'
                ? 'This link could be used a set number of times, and all of them are used. Ask the person who sent it for a new one.'
                : problem?.code === 'being_checked'
                  ? 'DonLoft is still checking this file for viruses. Open the link again in a few minutes.'
                  : problem?.status === 429
                    ? problem.message
                    : connected
                      ? 'This link may have expired or been withdrawn. Ask the person who sent it for a new one.'
                      : 'This link may have expired or been withdrawn. Local links only open in the browser profile where they were made.'}
            </p>
            <button className="fbtn" onClick={() => go('help-center')}>
              Get help
            </button>
          </>
        ) : (
          <>
            <button
              className="cover-screen"
              aria-label={'Preview ' + item.name}
              disabled={item.spent}
              onClick={() => set(true)}
            >
              {item.limited ? <TypeIcon x={item} /> : <Thumb x={item} />}
            </button>
            <span className="kicker">
              {review
                ? 'Review link · ' + (item.reviewLabel || 'Fixed version')
                : 'Published file · Fixed version'}
            </span>
            <h1>{item.pageTitle || item.name}</h1>
            {(item.pageDescription || v.about?.description) && (
              <p className="recipient-about">{item.pageDescription || v.about?.description}</p>
            )}
            {sourceLine(v.about) && <p className="recipient-about">{sourceLine(v.about)}</p>}
            <p>
              {bytes(v.size)} · {connected ? 'Shared from DonLoft' : 'Local link preview'}
            </p>
            {item.limited && (
              <p>
                {item.spent
                  ? 'All downloads of this link are used, so the file cannot be opened here again. You can still answer.'
                  : 'This link has a download limit. Viewing the file counts as a download.'}
              </p>
            )}
            {review && annotations && (
              <p>
                Comments are visible to the owner and anyone using this link
                {connected ? '.' : ' in this browser profile.'}
              </p>
            )}
            {!item.spent && (
              <div className="front-ctas">
                <button className="fbtn" onClick={() => set(true)}>
                  {review && annotations ? 'View and comment' : 'View file'}
                </button>
                <button
                  className="fbtn line"
                  onClick={() =>
                    downloadVersion(v, item.name).catch(() =>
                      warn(
                        connected
                          ? 'Could not download the file. Try again.'
                          : 'Could not find the file on this device.',
                      ),
                    )
                  }
                >
                  <Download />
                  Download
                </button>
              </div>
            )}
            {error && <p role="alert">{error}</p>}
            {item.asks && answer && <AnswerLink send={answer} answered={item.asks.answered} />}
            {connected && token && <ReportLink what="file" path={token} hidden={review} />}
            {read && (
              <Reader
                key={v.id}
                item={item}
                annotations={review ? annotations : undefined}
                close={() => set(false)}
              />
            )}
          </>
        )}
      </main>
    </div>
  )
}
