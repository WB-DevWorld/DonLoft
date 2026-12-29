// Signing in to a DonLoft server, or creating an account.
import { useEffect, useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { configuredApi, SIGN_IN_REFUSALS, switchAccountUrl, SWITCHING_KEY } from '../lib/api'
import { signInMode } from '../lib/remote'
import type { DoorProps } from './Website'

export default function SignInForm({
  signup,
  title,
  pending,
  signIn,
  go,
}: {
  signup: boolean
  title: string
  pending?: string
  signIn: NonNullable<DoorProps['signIn']>
  go: (path: string) => void
}) {
  const [name, setName] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    // Until the server says otherwise, people sign in with AccessLobby. The button never waits.
    [mode, setMode] = useState<'oidc' | 'dev'>('oidc')
  // Ask how the server signs people in, and again when they come back to the page or the network
  // does, so that a problem that has passed does not stay on the page.
  useEffect(() => {
    let gone = false
    const ask = () =>
      signInMode().then(
        (m) => {
          if (gone) return
          setMode(m)
          setError('')
        },
        (e) => {
          if (!gone) setError((e as Error).message)
        },
      )
    void ask()
    window.addEventListener('focus', ask)
    window.addEventListener('online', ask)
    return () => {
      gone = true
      window.removeEventListener('focus', ask)
      window.removeEventListener('online', ask)
    }
  }, [])
  // Where they are going says why they are here: an invitation, or a link to one item.
  const invited = !!pending?.startsWith('invite/'),
    linked = !signup && !!pending?.startsWith('open/')
  const refusal = (() => {
    try {
      return new URLSearchParams(location.search).get('signin') ?? ''
    } catch {
      return ''
    }
  })()
  const start = async () => {
    setBusy(true)
    setError('')
    try {
      await signIn(pending || 'home', { join: signup, testName: name })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="entry">
      <div className="entry-copy">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void start()
          }}
        >
          <span className="kicker">{signup ? 'Create your account' : 'Secure sign-in'}</span>
          <h1>{invited ? 'You were invited' : title}</h1>
          <p>
            {invited
              ? signup
                ? 'Someone shared a file or folder with you on DonLoft. Create a free AccessLobby account to open it. You come straight back to it.'
                : 'Someone shared a file or folder with you on DonLoft. Sign in with your AccessLobby account to open it.'
              : linked
                ? 'This link opens a file or folder on DonLoft. Sign in with your AccessLobby account to open it.'
                : signup
                  ? 'DonLoft uses AccessLobby for accounts. Create one, then come straight back to your files.'
                  : 'Sign in with your AccessLobby account to reach your files.'}
          </p>
          {refusal && SIGN_IN_REFUSALS[refusal] && <p role="alert">{SIGN_IN_REFUSALS[refusal]}</p>}
          {mode === 'dev' && (
            <label className="test-name">
              Test name
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoComplete="off"
                maxLength={64}
                required
              />
              <small>This test server uses names instead of AccessLobby.</small>
            </label>
          )}
          {error && <p role="alert">{error}</p>}
          <button className="fbtn entry-main" disabled={busy}>
            <ShieldCheck />
            {mode === 'dev'
              ? 'Continue'
              : signup
                ? 'Create account with AccessLobby'
                : 'Continue with AccessLobby'}
          </button>
          {(refusal === 'denied' || refusal === 'suspended') && (
            <a
              className="plain-link"
              href={switchAccountUrl(configuredApi)}
              onClick={() => {
                try {
                  sessionStorage.setItem(SWITCHING_KEY, '1')
                } catch {}
              }}
            >
              Use another account
            </a>
          )}
          <button
            type="button"
            className="plain-link"
            onClick={() =>
              go(signup ? pending || 'signin' : pending ? 'start/' + pending : 'start')
            }
          >
            {signup ? 'Already have an account? Sign in' : 'New to DonLoft? Create an account'}
          </button>
        </form>
      </div>
      <div className="entry-scene" aria-hidden="true" />
    </section>
  )
}
