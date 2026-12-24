// Words for what DonLoft deletes for good, and when (docs/32-keeping-files.md).
import type { VersionPreview } from './api'

const day = 24 * 60 * 60 * 1000
export const plural = (n: number, noun: string) =>
  n.toLocaleString() + ' ' + noun + (n === 1 ? '' : 's')

/** The choices for a limit on earlier versions, and what is suggested first. */
export const KEEP_DAYS = [30, 90, 180, 365]
export const KEEP_LATEST = [5, 10, 25, 50]
export const SUGGESTED = { keepDays: 90, keepLatest: 10 }

/** One workspace may have a limit set through the API that the choices do not list. */
export const withChoice = (choices: number[], n: number) =>
  choices.includes(n) ? choices : [...choices, n].sort((a, b) => a - b)

/** How long an item in Trash has left. */
export function deletesIn(at: number, now = Date.now()) {
  const left = Math.ceil((at - now) / day)
  return left < 1 ? 'Deletes soon' : 'Deletes in ' + plural(left, 'day')
}

/** The line above the Trash list. `days` is null when nothing leaves Trash by itself. */
export const trashNote = (days: number | null, team: boolean) =>
  (days === null
    ? 'Items here stay until someone deletes them for good.'
    : `Items here are deleted for good ${plural(days, 'day')} after they were trashed, unless they show another time.`) +
  ` Restoring brings them back for ${team ? 'the workspace' : 'you'} only.`

export const ruleWords = (r: { keepLatest: number; keepDays: number }) =>
  `Each file keeps its newest ${plural(r.keepLatest, 'version')}, and any version replaced in the last ${plural(r.keepDays, 'day')}. Older ones are deleted for good.`

/** What a limit would delete today, for someone about to choose it. */
export const previewWords = (p: Pick<VersionPreview, 'versions' | 'files'>, size: string) =>
  p.versions
    ? `Today this would delete ${plural(p.versions, 'version')} of ${plural(p.files, 'file')} and free ${size}.`
    : 'Today this would delete nothing.'

export const keptWords = (n: number) =>
  n === 1
    ? '1 older version stays, because it is shared, published, discussed or protected.'
    : `${n.toLocaleString()} older versions stay, because they are shared, published, discussed or protected.`
