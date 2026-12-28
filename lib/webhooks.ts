// Words and choices for the Webhooks page. The contract is docs/30-webhooks.md.
import type { Webhook, WebhookDelivery } from './api'

/** The choices offered, each covering the event types a receiver would want together. */
export const EVENT_GROUPS: { label: string; detail: string; types: string[] }[] = [
  {
    label: 'Files and folders',
    detail: 'Added, changed, renamed or moved',
    types: [
      'entry.created',
      'entry.updated',
      'version.created',
      'version.restored',
      'version.available',
      'version.blocked',
    ],
  },
  {
    label: 'Trash',
    detail: 'Moved to Trash, restored or deleted for good',
    types: ['entry.trashed', 'entry.restored', 'entry.purged'],
  },
  {
    label: 'Clean-up',
    detail: 'Earlier versions deleted for good',
    types: ['version.removed'],
  },
  {
    label: 'Files that must be kept',
    detail: 'An app or DonLoft started or stopped keeping a file as evidence',
    types: ['retention.changed'],
  },
  {
    label: 'Sharing',
    detail: 'Access, review links and public pages, given or ended',
    types: [
      'grant.created',
      'grant.revoked',
      'review.created',
      'review.ended',
      'review.answered',
      'page.published',
      'page.withdrawn',
    ],
  },
  {
    label: 'Unfinished uploads',
    detail: 'Cancelled, expired or failed',
    types: [
      'upload.aborted',
      'upload.expired',
      'upload.rejected',
      'upload.conflict',
      'upload.failed',
    ],
  },
  {
    label: 'Files people give an app',
    detail: 'Given or stopped. Only an app’s own webhooks get these',
    types: ['handoff.created', 'handoff.ended'],
  },
]

/** Whether all, some or none of a group's types are chosen. */
export function groupState(types: string[], chosen: ReadonlySet<string>): 'all' | 'some' | 'none' {
  const n = types.filter((t) => chosen.has(t)).length
  return n === 0 ? 'none' : n === types.length ? 'all' : 'some'
}

/** What a webhook is told about, in a few words. */
export function eventsSummary(events: string[]): string {
  if (!events.length) return 'All changes'
  const chosen = new Set(events)
  const parts = EVENT_GROUPS.flatMap((g) => {
    const s = groupState(g.types, chosen)
    return s === 'none' ? [] : [s === 'all' ? g.label : g.label + ' (some)']
  })
  const known = new Set(EVENT_GROUPS.flatMap((g) => g.types))
  if (events.some((e) => !known.has(e))) parts.push('Other changes')
  return parts.join(', ')
}

const EVENT_WORDS: Record<string, string> = {
  'entry.created': 'Item added',
  'entry.updated': 'Item renamed or moved',
  'entry.trashed': 'Item moved to Trash',
  'entry.restored': 'Item restored from Trash',
  'entry.purged': 'Item deleted for good',
  'version.created': 'File uploaded',
  'version.restored': 'Earlier version restored',
  'version.available': 'File passed the virus check',
  'version.blocked': 'File blocked by the safety check',
  'version.removed': 'Earlier versions deleted for good',
  'grant.created': 'Access given',
  'grant.revoked': 'Access removed',
  'review.created': 'Review link created',
  'review.ended': 'Review link ended',
  'review.answered': 'Client approved or asked for changes',
  'page.published': 'Public page published',
  'page.withdrawn': 'Public page withdrawn',
  'upload.aborted': 'Upload cancelled',
  'upload.expired': 'Upload expired',
  'upload.rejected': 'Upload refused',
  'upload.conflict': 'Upload conflicted',
  'upload.failed': 'Upload failed',
  'handoff.created': 'File given to the app',
  'handoff.ended': 'File no longer given to the app',
  'retention.changed': 'Rule for keeping a file changed',
  'webhook.test': 'Test message',
}
export const eventWords = (type: string) => EVENT_WORDS[type] ?? type

/** Why the last attempt did not work, in words. */
export function deliveryProblem(d: Pick<WebhookDelivery, 'lastError' | 'lastStatus'>): string {
  switch (d.lastError) {
    case undefined:
      return ''
    case 'http_error':
      return 'The app answered with error ' + d.lastStatus
    case 'redirect':
      return 'The address redirects somewhere else. Use the final address'
    case 'timeout':
      return 'The app took longer than 15 seconds to answer'
    case 'unknown_host':
      return 'The address could not be found'
    case 'tls_error':
      return 'The address has a security certificate problem'
    case 'blocked_address':
      return 'The address is not on the public internet'
    default:
      return 'Could not connect to the address'
  }
}

/**
 * How long to wait before reading the messages again, in ms; 0 when none is waiting. While a
 * message is being sent, its next attempt is minutes ahead (docs/30-webhooks.md), so that time
 * alone does not mean nothing is about to change.
 */
export function nextLook(
  log: Pick<WebhookDelivery, 'state' | 'lastError' | 'nextAttemptAt'>[],
  now = Date.now(),
): number {
  const waits = log
    .filter((d) => d.state === 'pending')
    .map((d) => (d.lastError ? Date.parse(d.nextAttemptAt ?? '') - now : 0))
  if (!waits.length) return 0
  // Two steps rather than an exact time, so the timer does not restart on every render.
  return waits.some((ms) => !(ms > 10_000)) ? 2_500 : 20_000
}

export function stateWords(w: Pick<Webhook, 'state' | 'disabledReason' | 'failures'>): {
  label: string
  note: string
  tone: 'good' | 'warn' | 'off'
} {
  if (w.state === 'paused')
    return {
      label: 'Paused',
      note: 'Changes are kept for up to 30 days and sent when you switch it on.',
      tone: 'off',
    }
  if (w.state === 'disabled')
    return {
      label: 'Switched off',
      note:
        (w.disabledReason === 'gone'
          ? 'The app said it no longer wants messages.'
          : 'The app accepted nothing for about three days.') +
        ' Changes are kept for up to 30 days. Switch it on when the app is ready.',
      tone: 'warn',
    }
  if (w.failures > 0)
    return {
      label: 'Having trouble',
      note: 'The last message did not get through. DonLoft keeps trying for about three days.',
      tone: 'warn',
    }
  return { label: 'On', note: '', tone: 'good' }
}
