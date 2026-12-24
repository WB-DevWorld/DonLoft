// Words for the Developers and Apps pages. How apps connect is in docs/31-apps.md.
import type { ConnectedApp, Handoff, HandoffApp } from './api'

const DAY = 86_400_000
/** AccessLobby ends every app's registration within a year; say so while there is time to act. */
const WARN_DAYS = 30

export function appState(
  a: Pick<ConnectedApp, 'state' | 'lastSeenAt' | 'access' | 'identityEndsAt'>,
  now = Date.now(),
): { label: string; note: string; tone: 'good' | 'warn' | 'off' } {
  if (a.state === 'off')
    return {
      label: 'Switched off',
      note: 'The app can’t open or store files. Everything it stored is kept.',
      tone: 'off',
    }
  if (!a.lastSeenAt)
    return {
      label: 'Waiting for the app',
      note: 'It has not signed in yet. Give its developer the connection details below.',
      tone: 'off',
    }
  if (a.identityEndsAt) {
    const days = Math.ceil((Date.parse(a.identityEndsAt) - now) / DAY)
    const again =
      'Register the app again in AccessLobby, then choose Edit and enter its new ID. Its files stay.'
    if (days <= 0)
      return { label: 'Registration ended', note: 'The app can’t sign in. ' + again, tone: 'warn' }
    if (days <= WARN_DAYS)
      return {
        label: 'Ends soon',
        note: `Its AccessLobby registration ends in ${days} ${days === 1 ? 'day' : 'days'}. ${again}`,
        tone: 'warn',
      }
  }
  return {
    label: 'Connected',
    note: a.access === 'read' ? 'AccessLobby lets it read files, not store them.' : '',
    tone: 'good',
  }
}

const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
/** The app's ID from whatever was pasted: the ID, its sign-in name or its page's address. */
export function accessLobbyId(text: string): string | null {
  const id = text
    .trim()
    .toLowerCase()
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '')
    .replace(/^.*\//, '')
    .replace(/^machine-/, '')
  return ID.test(id) ? id : null
}

export const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })

/** Whether an app can be given a file, for the Apps page. Only one that has signed in is ready. */
export function handoffAppWords(a: Pick<HandoffApp, 'state' | 'lastSeenAt'>): {
  label: string
  note: string
  tone: 'good' | 'warn' | 'off'
} {
  switch (a.state) {
    case 'ready':
      return {
        label: 'Connected',
        note: a.lastSeenAt ? 'Last signed in ' + when(a.lastSeenAt) + '.' : '',
        tone: 'good',
      }
    case 'waiting':
      return {
        label: 'Not connected yet',
        note: 'The app has never signed in, so it can’t receive files.',
        tone: 'off',
      }
    case 'ended':
      return {
        label: 'Registration ended',
        note: 'The app can’t sign in, so it can’t receive files.',
        tone: 'warn',
      }
    default:
      return { label: 'Switched off', note: 'It can’t receive files.', tone: 'off' }
  }
}

/** What happened to one file given to an app. */
export function handoffWords(h: Handoff): string {
  const fetched = h.fetchedAt ? 'Downloaded ' + when(h.fetchedAt) : 'Not downloaded'
  if (h.state === 'ended') return `${fetched} · Stopped ${when(h.endedAt ?? h.expiresAt)}`
  if (h.state === 'expired') return `${fetched} · Ended ${when(h.expiresAt)}`
  const yet = h.fetchedAt ? fetched : fetched + ' yet'
  return h.app.state === 'ready'
    ? `${yet} · Until ${when(h.expiresAt)}`
    : `${yet} · On hold: ${handoffAppWords(h.app).label.toLowerCase()}`
}

/** Whether an app that asked for these kinds of file takes this one. The server checks again. */
export function fitsPick(accept: string[], mime: string): boolean {
  const type = mime.split(';')[0].trim()
  return (
    !accept.length ||
    accept.some((a) => (a.endsWith('/*') ? type.startsWith(a.slice(0, -1)) : type === a))
  )
}

/** The app's own address to go back to, saying what the person did. */
export function pickReturn(returnUrl: string, pickId: string, result: 'given' | 'cancelled') {
  const u = new URL(returnUrl)
  u.searchParams.set('donloft_pick', pickId)
  u.searchParams.set('donloft_result', result)
  return u.href
}
