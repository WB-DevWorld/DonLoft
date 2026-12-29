'use client'
// The receipt of something sent through a link (docs/receipts.md): sent, opened, downloaded, answered
// and ended, to show or print. `receipt/sent/<delivery>` for several files, `receipt/link/<file>` for
// a file's review links and `receipt/link/<file>/<link>` for one of them.
import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, Printer } from 'lucide-react'
import {
  ApiProblem,
  noAnswer,
  type ClientAnswer,
  type DeliveryReceipt,
  type LinkReceipt,
  type ReceiptFields,
} from '../lib/api'
import type { RemoteSession } from '../lib/remote'
import { answerWords } from './LinkAnswer'
import { Logo } from './Visual'
import './receipt.css'

type Sheet = ReceiptFields & {
  id: string
  title: string
  about: string
  /** What one download is. */
  counting: string
  files: { key: string; name: string; version?: number; sha256?: string }[]
  answers: (Pick<ClientAnswer, 'id' | 'answer' | 'name' | 'note' | 'createdAt'> & {
    /** What the answer was about. */
    what: string
  })[]
}

/** With the time zone, because a receipt is often read somewhere else. */
const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  })
const times = (n: number) => (n === 1 ? 'Once' : n.toLocaleString(undefined) + ' times')

const follows = {
  pinned: '',
  latest: 'This link showed the newest version at every moment.',
  approved: 'This link showed the published version at every moment.',
}
const fromLink = (l: LinkReceipt): Sheet => ({
  ...l,
  id: l.linkId,
  title: l.name,
  counting: 'Viewing the file also counts, once an hour for the same browser and version.',
  about: ['Review link' + (l.label ? ' for ' + l.label : ''), follows[l.mode]]
    .filter(Boolean)
    .join('. '),
  files: l.version
    ? [
        {
          key: l.version.id,
          name: l.name,
          version: l.version.number,
          sha256: l.version.sha256,
        },
      ]
    : [],
  answers: l.answers.map((a) => ({ ...a, what: 'Version ' + a.versionNumber })),
})
const fromDelivery = (d: DeliveryReceipt): Sheet => ({
  ...d,
  id: d.deliveryId,
  counting: 'Viewing a file also counts, once a day for the same browser.',
  about: d.files.length === 1 ? 'One file sent in a link' : d.files.length + ' files in one link',
  files: d.files.map((f) => ({
    key: f.itemId,
    name: (f.folder ? f.folder + '/' : '') + f.name,
    version: f.versionNumber,
    sha256: f.sha256,
  })),
  answers: d.answers.map((a) => ({
    ...a,
    what: 'About ' + a.files.map((f) => f.name).join(', '),
  })),
})

function happened(x: { count?: number; firstAt?: string; lastAt?: string }, not: string) {
  // Links from before the counting: only what is known is said.
  if (x.count === undefined)
    return x.lastAt
      ? `Last on ${when(x.lastAt)}. Earlier ones were not counted.`
      : 'Not known. This link is from before DonLoft counted this.'
  if (!x.count) return not
  if (!x.firstAt || !x.lastAt)
    return times(x.count) + (x.lastAt ? `, last on ${when(x.lastAt)}` : '')
  return x.count === 1 || x.firstAt === x.lastAt
    ? `${times(x.count)}, on ${when(x.lastAt)}`
    : `${times(x.count)}, first on ${when(x.firstAt)}, last on ${when(x.lastAt)}`
}

export default function Receipt({
  at,
  session,
  go,
}: {
  at: string
  session: RemoteSession
  go: (dest: string) => void
}) {
  const [, kind, id, linkId] = at.split('/')
  const { api, scope } = session
  const [sheets, setSheets] = useState<Sheet[]>()
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    const read = async (s: string) =>
      kind === 'sent'
        ? [fromDelivery(await api.deliveryReceipt(s, id!))]
        : (await api.linkReceipts(s, id!)).map(fromLink).filter((x) => !linkId || x.id === linkId)
    setError('')
    try {
      // The address may be from another workspace than the one that is open.
      const others = async () => (await api.scopes()).map((x) => x.id).filter((s) => s !== scope)
      let found = await read(scope).catch((e) => {
        if (e instanceof ApiProblem && e.status === 404) return undefined
        throw e
      })
      if (!found)
        for (const s of await others()) {
          found = await read(s).catch(() => undefined)
          if (found) break
        }
      if (!found) throw new ApiProblem(404, 'not_found', 'No receipt here, or not one for you.')
      setSheets(found)
    } catch (e) {
      setError(noAnswer(e) ? 'DonLoft did not answer.' : (e as Error).message)
    }
  }, [api, scope, kind, id, linkId])
  useEffect(() => {
    void load()
  }, [load])

  return (
    <div className="receipt">
      <header>
        <Logo />
        <div className="receipt-do">
          <button
            className="btn"
            onClick={() => (history.length > 1 ? history.back() : go('home'))}
          >
            <ArrowLeft aria-hidden="true" /> Back
          </button>
          {!!sheets?.length && (
            <button className="btn primary" onClick={() => window.print()}>
              <Printer aria-hidden="true" /> Print or save as PDF
            </button>
          )}
        </div>
      </header>
      <main aria-busy={!sheets && !error}>
        {error ? (
          <>
            <h1>Receipt</h1>
            <p role="alert">{error}</p>
            <button className="btn" onClick={load}>
              Try again
            </button>
          </>
        ) : !sheets ? (
          <p>Opening the receipt…</p>
        ) : !sheets.length ? (
          <>
            <h1>Receipt</h1>
            <p>Nothing was sent through a review link of this file yet.</p>
          </>
        ) : (
          <>
            <h1>{sheets.length > 1 ? 'Receipts' : 'Receipt'}</h1>
            {sheets.map((x) => (
              <OneReceipt key={x.id} x={x} />
            ))}
            <p className="receipt-note">
              Times and counts are from DonLoft&apos;s records, read on{' '}
              {when(new Date().toISOString())}. Openings by one browser within an hour count as one.
              DonLoft does not know who opened a link, and does not check the names people type.
            </p>
          </>
        )}
      </main>
    </div>
  )
}

function OneReceipt({ x }: { x: Sheet }) {
  return (
    <section aria-label={'Receipt for ' + x.title}>
      <h2>{x.title}</h2>
      <p>{x.about}</p>
      <dl>
        <dt>Sent</dt>
        <dd>
          {when(x.sentAt)}
          {x.by.name && ', by ' + x.by.name}
        </dd>
        <dt>Opened</dt>
        <dd>{happened(x.opened, 'Not opened yet')}</dd>
        <dt>Downloaded</dt>
        <dd>
          {happened(x.downloaded, 'Not downloaded yet')}
          {!!x.downloaded.count && <small>{x.counting}</small>}
        </dd>
        {(x.asksForApproval || !!x.answers.length) && (
          <>
            <dt>Answered</dt>
            <dd>
              {!x.answers.length
                ? 'Asked for approval, no answer yet'
                : x.answers.map((a) => (
                    <div key={a.id} className="receipt-answer">
                      <strong>
                        {answerWords(a)} by {a.name}
                      </strong>
                      <span>{when(a.createdAt)}</span>
                      {a.note && <q>{a.note}</q>}
                      <small>{a.what}</small>
                    </div>
                  ))}
            </dd>
          </>
        )}
        <dt>{x.state === 'live' ? 'Open until' : 'Ended'}</dt>
        <dd>
          {x.state === 'ended'
            ? when(x.endedAt!) + ', ended before its last day'
            : when(x.expiresAt) + (x.state === 'expired' ? ', on its last day' : '')}
        </dd>
      </dl>
      {!!x.files.length && (
        <>
          <h3>{x.files.length === 1 ? 'The exact file' : 'The exact files'}</h3>
          <ul>
            {x.files.map((f) => (
              <li key={f.key}>
                <strong>{f.name}</strong>
                {f.version && <span>Version {f.version}</span>}
                {f.sha256 && <code>SHA-256 {f.sha256}</code>}
              </li>
            ))}
          </ul>
          <p className="receipt-note">
            The code after SHA-256 is worked out from the contents. A file with the same code is the
            same file.
          </p>
        </>
      )}
    </section>
  )
}
