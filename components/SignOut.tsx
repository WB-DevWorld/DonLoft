// The sign-out dialog: connected DonLoft, or the local preview. Moved out of the main page (App.tsx) unchanged.
import { Modal } from './Visual'

export function SignOutDialog(p: {
  connected: boolean
  busy: boolean
  /** Sign out; `everywhere` also ends the AccessLobby session. */
  signOut: (everywhere?: boolean) => void
  openSettings: () => void
  close: () => void
}) {
  return p.connected ? (
    <Modal title="Sign out of DonLoft?" close={p.close}>
      <p>Your files stay safe on DonLoft. Sign in again with AccessLobby to reach them.</p>
      <p>
        On a shared computer, also sign out of AccessLobby so nobody else can use your account in
        this browser.
      </p>
      <footer>
        <button className="btn" disabled={p.busy} onClick={() => p.signOut(true)}>
          Sign out everywhere
        </button>
        <button className="btn primary" disabled={p.busy} onClick={() => p.signOut()}>
          Sign out of DonLoft
        </button>
      </footer>
    </Modal>
  ) : (
    <Modal title="Sign out of this preview?" close={p.close}>
      <p>
        Your uploads and changes stay in this browser. Anyone using this browser profile can reopen
        both sample workspaces.
      </p>
      <p>
        On a shared device, save any files you need, then use <b>Reset local preview</b> in Settings
        to remove local data.
      </p>
      <footer>
        <button className="btn" onClick={p.openSettings}>
          Open Settings
        </button>
        <button className="btn primary" disabled={p.busy} onClick={() => p.signOut()}>
          Sign out
        </button>
      </footer>
    </Modal>
  )
}
