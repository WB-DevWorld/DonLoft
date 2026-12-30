// The sums behind the Operations pages (docs/31-usage-and-plans.md). Everything here starts from
// what the server measured or an operator typed in from a bill; nothing is assumed or filled in.
import type {
  DamagedCopy,
  Bill,
  Operations,
  OperatorUsage,
  TransferUsage,
  UsageHistory,
  WorkspaceUsage,
} from './api'
import { examples, type Work } from './costs'
import { researchDate } from './prices'
import { bytes } from './types'

/** What people call a storage account. */
export const storageName = (a: { id: string; adapter: string }) =>
  a.adapter === 'disk' ? 'this server’s disk' : a.id

export { operatorViews } from './operator-views'

export const kindWords: Record<TransferUsage['kind'], string> = {
  files: 'Opened or downloaded by members',
  previews: 'Photo previews',
  shared: 'Downloaded by people it was shared with',
  links: 'Review links and public pages',
  export: 'Workspace exports',
  media: 'Photo, clip and audio sizes by their own addresses',
}
export const sentBytes = (transfers: TransferUsage[]) => transfers.reduce((n, t) => n + t.bytes, 0)

export const monthName = (month: string) =>
  new Date(month + '-01T00:00:00Z').toLocaleDateString('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })
export const dayName = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })
/** Months from the first with data to this one, newest first. */
export function monthsSince(first: string, now = new Date()) {
  const list: string[] = []
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
  while (list.length < 36) {
    const m = d.toISOString().slice(0, 7)
    list.push(m)
    if (m <= first) break
    d.setUTCMonth(d.getUTCMonth() - 1)
  }
  return list
}
/** Whether a month's downloads are missing or only partly counted, as a sentence. */
export function countedFrom(month: string, since: string) {
  if (month > since.slice(0, 7)) return ''
  if (month < since.slice(0, 7))
    return 'Downloads were not counted yet. Counting began on ' + dayName(since) + '.'
  return 'Downloads are counted from ' + dayName(since) + '.'
}
export const counted = (month: string, h: Pick<UsageHistory, 'transfersSince'>) =>
  month >= h.transfersSince.slice(0, 7)

export const currencies = ['USD', 'EUR', 'GBP', 'GHS'] as const
export type Currency = (typeof currencies)[number]
export const money = (minor: number, currency: Currency) =>
  new Intl.NumberFormat('en-GB', {
    style: 'currency',
    currency,
    currencyDisplay: currency === 'GHS' ? 'code' : 'narrowSymbol',
  }).format(minor / 100)
/** "1,200.5" as "1200.5". A comma anywhere else, as in "12,50", leaves nothing to read, so it is refused. */
const withoutThousands = (text: string) => {
  const t = text.trim()
  return /^\d{1,3}(,\d{3})+(\.\d*)?$/.test(t) ? t.replaceAll(',', '') : t.includes(',') ? 'x' : t
}
/** "15.49" as 1549. Undefined when it is not an amount with at most two decimals. */
export function parseAmount(text: string) {
  const m = /^(\d{1,8})(?:\.(\d{1,2}))?$/.exec(withoutThousands(text))
  const minor = m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : 0
  return minor > 0 ? minor : undefined
}
/** Totals per currency. Different currencies are never added together. */
export function billTotals(bills: Pick<Bill, 'currency' | 'amountMinor'>[]) {
  return currencies.flatMap((currency) => {
    const minor = bills
      .filter((b) => b.currency === currency)
      .reduce((n, b) => n + b.amountMinor, 0)
    return minor ? [{ currency, minor }] : []
  })
}
/** The part of a cost a workspace carries: its share of the average bytes stored. */
export const costShare = (w: Pick<WorkspaceUsage, 'averageBytes'>, total: number) =>
  total > 0 ? w.averageBytes / total : 0

/**
 * This month's measured usage as a workload for the price calculator, which works with 30 days.
 * A month still running is scaled up by the days so far; reads include nothing DonLoft can't see.
 */
export function measuredWork(u: OperatorUsage, previewBytes: number, now = new Date()): Work {
  const days = Math.max(1, (Date.parse(u.to) - Date.parse(u.from)) / 86400000)
  const scale = 30 / days
  const gb = (n: number) => Number((n / 1e9).toFixed(6))
  const of = (kind: TransferUsage['kind']) => u.totals.transfers.find((t) => t.kind === kind)
  const all = sentBytes(u.totals.transfers)
  const links = of('links')?.bytes ?? 0
  const today = now.toISOString().slice(0, 10)
  return {
    ...examples['DonLoft launch'],
    originals: gb(u.totals.averageBytes),
    retained: 0,
    derivatives: gb(previewBytes),
    parts: 0,
    direct: gb((all - links) * scale),
    public: gb(links * scale),
    hits: 0,
    other: 0,
    writes: 0,
    reads: Number(
      ((u.totals.transfers.reduce((n, t) => n + t.requests, 0) * scale) / 1e6).toFixed(6),
    ),
    budget: 0,
    period: today < researchDate ? researchDate : today,
  }
}

const plural = (n: number, one: string, many = one + 's') =>
  n.toLocaleString() + ' ' + (n === 1 ? one : many)
export const jobWords = (name: string) =>
  name.replaceAll('-', ' ').replace(/^./, (c) => c.toUpperCase())

/** Timed jobs that run once a day; the others run about once a minute. */
const daily = new Set(['storage-report', 'read-stored-files'])

/** What an operator should look at now, most serious first. Empty when nothing is wrong. */
export function attention(o: Operations): string[] {
  const out: string[] = []
  if (o.openReports)
    out.push(plural(o.openReports, 'abuse report waits', 'abuse reports wait') + ' for a decision.')
  for (const a of o.accounts) {
    if (a.use === 'missing' && a.files)
      out.push(
        plural(a.files, 'file') +
          ' in “' +
          a.id +
          '” cannot be opened: that storage is not set up.',
      )
    if ((a.health?.failures ?? 0) > 1)
      out.push(
        storageName(a).replace(/^./, (c) => c.toUpperCase()) +
          ' has not worked since ' +
          new Date(a.health!.failingSince ?? a.health!.at).toLocaleString() +
          '.',
      )
    const damaged = (a.check?.missing ?? 0) + (a.check?.wrongSize ?? 0)
    if (damaged)
      out.push(
        plural(damaged, 'stored file or preview is', 'stored files or previews are') +
          ' missing or damaged on ' +
          storageName(a) +
          '.',
      )
    if (a.reread?.damaged)
      out.push(
        plural(a.reread.damaged, 'stored copy', 'stored copies') +
          ' on ' +
          storageName(a) +
          ' can no longer be read as saved. Nothing was deleted; see Damaged copies below.',
      )
    if (a.reread?.unproven)
      out.push(
        plural(a.reread.unproven, 'stored copy differs', 'stored copies differ') +
          ' on ' +
          storageName(a) +
          ' from what the uploading device said it sent.',
      )
    if (a.freeBytes !== undefined && a.totalBytes && a.freeBytes < a.totalBytes * 0.1)
      out.push('The disk holding “' + a.id + '” has only ' + bytes(a.freeBytes) + ' free.')
  }
  if (o.countMismatches)
    out.push(
      plural(o.countMismatches, 'workspace has', 'workspaces have') +
        ' a storage count that does not match its history.',
    )
  for (const j of o.jobs) {
    if (j.failures)
      out.push(jobWords(j.name) + ' failed ' + plural(j.failures, 'time') + ' in a row.')
    else if ((j.finishedSecondsAgo ?? 0) > (daily.has(j.name) ? 2 * 86400 : 900))
      out.push(jobWords(j.name) + ' last ran ' + ago(j.finishedSecondsAgo!) + '.')
  }
  const sizes = o.queues.find((q) => q.name === 'photo_sizes')
  if (sizes?.failed)
    out.push('Previews could not be made for ' + plural(sizes.failed, 'photo') + '.')
  for (const q of o.queues)
    if (q.waiting && q.oldestSeconds > 3600)
      out.push(queueWords(q.name) + ' have waited since ' + ago(q.oldestSeconds) + '.')
  if (o.webhooksOff)
    out.push(
      plural(o.webhooksOff, 'webhook was', 'webhooks were') +
        ' switched off because the other app stopped answering.',
    )
  if (o.nearlyFull)
    out.push(plural(o.nearlyFull, 'workspace is', 'workspaces are') + ' at least 90% full.')
  return out
}
export const queueWords = (name: string) =>
  name === 'photo_sizes'
    ? 'Photo previews'
    : name === 'webhook_deliveries'
      ? 'Webhook messages'
      : name === 'emails'
        ? 'Emails'
        : name === 'file_checks'
          ? 'File checks'
          : name
export const stageWords: Record<string, string> = {
  created: 'Not started',
  uploading: 'In progress',
  verifying: 'Being checked',
  scanning: 'Being checked',
  ready: 'Finished',
  rejected: 'Damaged on the way',
  expired: 'Never finished',
  aborted: 'Cancelled',
  failed: 'Storage did not answer',
  conflict: 'File changed meanwhile',
}
export function ago(seconds: number) {
  if (seconds < 90) return 'a minute ago'
  if (seconds < 5400) return Math.round(seconds / 60) + ' minutes ago'
  if (seconds < 129600) return Math.round(seconds / 3600) + ' hours ago'
  return Math.round(seconds / 86400) + ' days ago'
}

const GiB = 1024 ** 3
/** A whole or decimal number of GB (as the app shows them) in bytes. */
export function parseGB(text: string) {
  const n = Number(withoutThousands(text))
  return text.trim() && Number.isFinite(n) && n >= 0 && n <= 1e6 ? Math.round(n * GiB) : undefined
}
export const inGB = (n: number) => String(Number((n / GiB).toFixed(3)))

/** What is wrong with a stored copy, and what people get meanwhile. */
export function damageWords(c: DamagedCopy, label: (storage: string) => string) {
  const what = {
    contents: 'other contents than were saved',
    unreadable: 'cannot be read',
    unproven: 'differs from what the uploading device said it sent',
    missing: 'gone',
    size: 'another size than was saved',
  }[c.found]
  const now = c.deleting
    ? 'Goes once the good copy has been read again.'
    : !c.served
      ? c.others.length
        ? 'People get the good copy on ' + label(c.others[0]) + '.'
        : 'The copy people get is damaged too.'
      : c.others.length
        ? 'People still get this copy. Another one is on ' + label(c.others[0]) + '.'
        : 'This is the only copy, and people get it.'
  return { what, now, canDelete: !c.served && !c.deleting && c.others.length > 0 }
}
