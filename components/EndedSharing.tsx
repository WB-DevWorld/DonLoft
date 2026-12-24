'use client'
// Connected mode: moving a file to Trash ends all its sharing, and restoring brings it back to its
// owner only. These show what was shared before, so it can be shared again on purpose.
import { useState } from 'react'
import type { EndedShare, ShareRole } from '../lib/api'
import { Modal } from './Visual'
import './access-v2.css'

const WHAT: Record<EndedShare['kind'], string> = {
  person: 'could open it',
  invite: 'had an unused invitation',
  review: 'review link',
  public: 'public page',
  collection: 'was in this published collection',
  request: 'file request into this folder',
}
const COULD: Record<ShareRole, string> = {
  viewer: 'could view it',
  downloader: 'could download it',
  editor: 'could edit it',
}
const AGAIN: Record<EndedShare['kind'], string> = {
  person: 'Share again',
  invite: 'Invite again',
  review: 'New review link',
  public: 'Publish again',
  collection: 'Open collections',
  request: 'Open requests',
}

export function EndedRows(p: {
  rows: EndedShare[]
  busy: boolean
  /** Name the file on each row, when they come from several. */
  files?: boolean
  again: (x: EndedShare) => void
}) {
  return p.rows.map((x) => (
    <div className="dl-person" key={x.id}>
      <span className="dl-initial" aria-hidden="true">
        {x.label.slice(0, 1).toUpperCase()}
      </span>
      <span className="grow">
        {x.label}
        <small>
          {x.kind === 'person' && x.role ? COULD[x.role] : WHAT[x.kind]}
          {p.files && ' · ' + x.fileName}
        </small>
      </span>
      <button
        className="btn"
        disabled={p.busy}
        aria-label={`${AGAIN[x.kind]}: ${x.label}, ${x.fileName}`}
        onClick={() => p.again(x)}
      >
        {AGAIN[x.kind]}
      </button>
    </div>
  ))
}

export function RestoredDialog(p: {
  shares: EndedShare[]
  /** Give one person their version again. */
  share: (x: EndedShare) => Promise<unknown>
  /** Go where the other kinds are made. */
  open: (x: EndedShare) => void
  close: () => void
}) {
  const [left, setLeft] = useState(p.shares)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const people = left.filter((x) => x.kind === 'person')
  async function share(rows: EndedShare[]) {
    setBusy(true)
    setError('')
    for (const x of rows)
      try {
        await p.share(x)
        setLeft((l) => l.filter((y) => y !== x))
      } catch (e) {
        setError(`Could not share ${x.fileName} with ${x.label}. ${(e as Error).message}`)
      }
    setBusy(false)
  }
  return (
    <Modal title="Restored for you only" close={p.close}>
      <div className="dl-access">
        <p>
          Nobody else can open what you restored. Old links and invitations stay ended. Before
          Trash, this was shared:
        </p>
        <div className="dl-ended">
          <EndedRows
            rows={left}
            busy={busy}
            files
            again={(x) => (x.kind === 'person' ? void share([x]) : p.open(x))}
          />
          {!left.length && <p role="status">Everything is shared again.</p>}
        </div>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
      </div>
      <footer>
        {people.length > 1 && (
          <button className="btn" disabled={busy} onClick={() => void share(people)}>
            Share again with all {people.length}
          </button>
        )}
        <button className="btn primary" onClick={p.close}>
          {left.length === p.shares.length ? 'Keep it private' : 'Done'}
        </button>
      </footer>
    </Modal>
  )
}
