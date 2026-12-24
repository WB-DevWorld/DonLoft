// Connected mode: ask the owner of something for access, or for more than I have.
import { useState } from 'react'
import type { ShareRole } from '../lib/api'
import type { RemoteSession } from '../lib/remote'
import { Choice, Modal } from './Visual'
import './access-requests.css'

/** What it is about, and what I already have. */
export type Wanted = {
  about: { itemId: string } | { inviteToken: string } | { accessId: string }
  name?: string
  has?: ShareRole
}
const WANT: Record<ShareRole, string> = {
  viewer: 'View',
  downloader: 'View and download',
  editor: 'Edit',
}
const after: Record<ShareRole, ShareRole[]> = {
  viewer: ['downloader', 'editor'],
  downloader: ['editor'],
  editor: [],
}

export function AskAccess(p: { session: RemoteSession; wanted: Wanted; close: () => void }) {
  const { about, name, has } = p.wanted
  const roles = has ? after[has] : (['viewer', 'downloader', 'editor'] as const)
  const [role, setRole] = useState<ShareRole>(has ? roles[0]! : 'downloader')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState(false)
  if (sent)
    return (
      <Modal title="Request sent" close={p.close}>
        <p role="status">
          If you get access, {name ? <b>{name}</b> : 'it'} shows up under Shared. DonLoft does not
          tell you when the answer is no.
        </p>
        <footer>
          <button className="btn primary" onClick={p.close}>
            Done
          </button>
        </footer>
      </Modal>
    )
  return (
    <Modal title={has ? 'Ask for more access' : 'Ask for access'} close={p.close}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          setBusy(true)
          setError('')
          p.session.api
            .askAccess({ ...about, role, ...(message.trim() ? { message: message.trim() } : {}) })
            .then(
              () => setSent(true),
              (e) => setError((e as Error).message),
            )
            .finally(() => setBusy(false))
        }}
      >
        <p>
          {has
            ? `You can ${has === 'viewer' ? 'view' : 'view and download'} ${name ?? 'this'} now.`
            : name
              ? `You do not have access to ${name}.`
              : 'You do not have access to what this link opens, or it is no longer there.'}{' '}
          The people who manage it see your name
          {p.session.email ? ` and ${p.session.email}` : ''}, and decide.
        </p>
        <Choice
          label="What you want to do"
          value={WANT[role]}
          options={roles.map((r) => WANT[r])}
          onChange={(v) => setRole(roles.find((r) => WANT[r] === v) ?? role)}
        />
        <textarea
          className="ask-note"
          aria-label="Message (optional)"
          placeholder="Message (optional)"
          maxLength={500}
          rows={3}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
        />
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <footer>
          <button type="button" className="btn" onClick={p.close}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy}>
            Send request
          </button>
        </footer>
      </form>
    </Modal>
  )
}
