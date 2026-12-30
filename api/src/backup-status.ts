import { readFile } from 'node:fs/promises'
import { ApiError } from './errors.ts'

/** The backup container writes its report about once an hour, so an older one means that it stopped. */
const STALE_MS = 3 * 3600_000

/**
 * Answers when the backups are in order and throws 503 when they are not. A watcher that only looks
 * at the status of an answer can use it; /health/backups itself is a file and always answers 200.
 */
export async function backupsInOrder(file: string, now = Date.now()) {
  const failing = (why: string) => new ApiError(503, 'backups_failing', why)
  let report: { status?: unknown; at?: unknown }
  try {
    report = JSON.parse(await readFile(file, 'utf8')) as typeof report
  } catch {
    throw failing('There is no backup report.')
  }
  if (!(now - Date.parse(String(report?.at)) < STALE_MS)) throw failing('The backup report is more than three hours old.')
  if (report.status !== 'ok') throw failing('The last backup, its copy or its restore check failed or is late.')
  return { status: 'ok' as const }
}
