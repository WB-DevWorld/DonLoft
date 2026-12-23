import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto'
import { receiptStatus } from './accesslobby.ts'
import type { OidcConfig } from './config.ts'
import type { Db } from './db.ts'
import { ApiError, unauthenticated } from './errors.ts'

/** AccessLobby's terms: ask again after 30 seconds; without an answer, trust the last one under 90. */
const CHECK_MS = 30_000
const GRACE_MS = 90_000
/** After an unanswered question, wait this long before asking again. */
const RETRY_MS = 15_000

const keyFor = (cookie: string) => Buffer.from(hkdfSync('sha256', cookie, '', 'donloft session receipt', 32))

/** Encrypt a receipt so that only the browser holding this cookie can bring it back. */
export function sealReceipt(cookie: string, receipt: string): Buffer {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', keyFor(cookie), iv)
  const text = Buffer.concat([c.update(receipt, 'utf8'), c.final()])
  return Buffer.concat([iv, c.getAuthTag(), text])
}

export function openReceipt(cookie: string, sealed: Uint8Array): string {
  const b = Buffer.from(sealed)
  const d = createDecipheriv('aes-256-gcm', keyFor(cookie), b.subarray(0, 12), { authTagLength: 16 })
  d.setAuthTag(b.subarray(12, 28))
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8')
}

export interface ReceiptState {
  receipt: Uint8Array | null
  /** Milliseconds since AccessLobby last said yes, by the database's clock. */
  checked_ms: number | null
}
export const RECEIPT_COLUMNS = `s.receipt, (extract(epoch FROM now() - s.receipt_checked_at) * 1000)::float8 AS checked_ms`

/**
 * Asks AccessLobby whether a session is still good, once per session at a time in this copy of the
 * API. Throws 401 and removes the session when it has ended, and 503 when AccessLobby has not
 * answered for 90 seconds. Sessions without a receipt pass.
 */
export function receiptChecker(db: Db, oidc: OidcConfig | null, f: typeof fetch = fetch) {
  const asking = new Map<string, Promise<'active' | 'ended' | 'unknown'>>()
  const unanswered = new Map<string, number>()

  async function ask(id: string, cookie: string, sealed: Uint8Array, o: OidcConfig) {
    const started = Date.now()
    const answer = await receiptStatus(o.accessLobbyApi, o.clientId, openReceipt(cookie, sealed), f)
    const digest = Buffer.from(id, 'hex')
    if (answer === 'active')
      await db.query(
        `UPDATE browser_session SET receipt_checked_at = greatest(receipt_checked_at, now() - $2::float8 * interval '1 millisecond') WHERE token_digest = $1`,
        [digest, Date.now() - started],
      )
    if (answer === 'ended') await db.query('DELETE FROM browser_session WHERE token_digest = $1', [digest])
    if (answer === 'unknown') {
      if (unanswered.size >= 10_000) unanswered.clear()
      unanswered.set(id, Date.now())
    } else unanswered.delete(id)
    return answer
  }

  return async function check(cookie: string, s: ReceiptState): Promise<void> {
    if (!s.receipt || s.checked_ms === null || s.checked_ms < CHECK_MS || !oidc?.accessLobbyApi) return
    const id = createHash('sha256').update(cookie).digest('hex')
    let answer: 'active' | 'ended' | 'unknown' = 'unknown'
    if (asking.has(id) || Date.now() - (unanswered.get(id) ?? -Infinity) >= RETRY_MS) {
      let running = asking.get(id)
      if (!running) {
        running = ask(id, cookie, s.receipt, oidc).finally(() => asking.delete(id))
        asking.set(id, running)
      }
      answer = await running
    }
    if (answer === 'ended') throw unauthenticated()
    if (answer === 'unknown' && s.checked_ms >= GRACE_MS)
      throw new ApiError(503, 'sign_in_unconfirmed', 'AccessLobby could not confirm your sign-in. Try again in a moment.', {
        'Retry-After': String(RETRY_MS / 1000),
      })
  }
}
export type ReceiptCheck = ReturnType<typeof receiptChecker>
