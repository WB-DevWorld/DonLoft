// Connected mode: why an invitation link did not open its file, and what to do about it.
import { Modal } from './Visual'

export type InviteTrouble = { token: string; code: string; message: string }

export function InviteProblem(p: {
  trouble: InviteTrouble
  /** The address this person is signed in with, when AccessLobby verified it. */
  email?: string
  verifyEmailUrl?: string
  /** Sign in again and return to the invitation. */
  signInAgain?: () => void
  signOut: () => void
  /** Ask the owner instead. */
  ask: () => void
  close: () => void
}) {
  const { code, message } = p.trouble
  if (code === 'email_not_verified')
    return (
      <Modal title="Verify your email first" close={p.close}>
        <p>
          This invitation is for one email address. Verify yours with AccessLobby, then sign in
          again to open it.
        </p>
        <footer>
          {p.signInAgain && (
            <button className="btn" onClick={p.signInAgain}>
              I verified it, sign in again
            </button>
          )}
          {p.verifyEmailUrl && (
            <a className="btn primary" href={p.verifyEmailUrl} target="_blank" rel="noreferrer">
              Verify my email
            </a>
          )}
        </footer>
      </Modal>
    )
  if (code === 'wrong_recipient')
    return (
      <Modal title="This invitation is for someone else" close={p.close}>
        <p>
          It names a different email address than {p.email ? <b>{p.email}</b> : 'yours'}. If you
          have another account, sign out and open the invitation link again.
        </p>
        <p>Otherwise, ask for access with {p.email ?? 'this account'}.</p>
        <footer>
          <button className="btn" onClick={p.signOut}>
            Sign out
          </button>
          <button className="btn primary" onClick={p.ask}>
            Ask for access
          </button>
        </footer>
      </Modal>
    )
  return (
    <Modal title="This invitation did not open" close={p.close}>
      <p>{message}</p>
      <footer>
        {['invite_used', 'invite_expired', 'not_found'].includes(code) && (
          <button className="btn" onClick={p.ask}>
            Ask for access
          </button>
        )}
        <button className="btn primary" onClick={p.close}>
          Close
        </button>
      </footer>
    </Modal>
  )
}
