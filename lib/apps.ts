// Words for the Developers page. How apps connect is in docs/31-apps.md.
import type { ConnectedApp } from './api'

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
