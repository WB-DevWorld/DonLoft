import nodemailer from 'nodemailer'
import type { Config } from './config.ts'
import type { Db, Queryable } from './db.ts'

/**
 * Outgoing email over SMTP, which every email service offers, so changing service is a matter of
 * settings (docs/ops/email.md). Without settings nothing is queued or sent, and people send their
 * links themselves. Messages wait in email_message and are written in the transaction of the
 * change they are about.
 */

/**
 * One plain address, trimmed and in lower case, or null. The same rule as AccessLobby's email
 * invitations: no quoted names, lists or control characters.
 */
export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 320) return null
  const email = value.trim().toLowerCase()
  const m = /^([a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*)@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/.exec(email)
  return m && m[1]!.length <= 64 && email.length <= 254 ? email : null
}

export interface Mail {
  id: string
  to: string
  subject: string
  text: string
}
export type SendMail = (mail: Mail) => Promise<void>

interface InviteData {
  from: string
  fileName: string
  /** A folder, not a file. */
  folder?: true
  token: string
  expiresAt: string
}
interface RequestData {
  title: string
  count: number
}
interface AccountData {
  /** When the account closes, or closed. */
  day: string
  /** Nobody asked for it here: the person's AccessLobby account was deleted. */
  accessLobbyClosed?: true
}

/** Enough for real use, too few for DonLoft to be worth abusing as a mailer. */
const INVITES_PER_SCOPE_DAY = 50
const INVITES_PER_ADDRESS_DAY = 10
/** Wait for more files before telling the owner about the first. */
const NOTICE_DELAY = '10 minutes'

/** Queue an invitation's email. False when sending is off or today's limit is reached. */
export async function queueInvite(q: Queryable, config: Config, scopeId: string, inviteId: string, to: string, data: InviteData) {
  if (!config.email) return false
  const r = await q.query<{ scope: number; address: number }>(
    `SELECT count(*) FILTER (WHERE scope_id = $1)::int AS scope, count(*) FILTER (WHERE to_address = $2)::int AS address
     FROM email_message WHERE kind = 'invite' AND created_at > now() - interval '1 day' AND (scope_id = $1 OR to_address = $2)`,
    [scopeId, to],
  )
  if (r.rows[0]!.scope >= INVITES_PER_SCOPE_DAY || r.rows[0]!.address >= INVITES_PER_ADDRESS_DAY) return false
  await q.query(`INSERT INTO email_message (scope_id, kind, ref_id, to_address, data) VALUES ($1, 'invite', $2, $3, $4)`, [
    scopeId,
    inviteId,
    to,
    JSON.stringify(data),
  ])
  return true
}

/** Tell a file request's owner that a file arrived, together with others that arrive soon after. */
export async function queueReceived(q: Queryable, config: Config, scopeId: string, requestId: string, to: string, title: string) {
  if (!config.email) return
  await q.query(
    `INSERT INTO email_message AS m (scope_id, kind, ref_id, to_address, data, next_attempt_at)
     VALUES ($1, 'request_received', $2, $3, $4, now() + interval '${NOTICE_DELAY}')
     ON CONFLICT (scope_id, ref_id) WHERE kind = 'request_received' AND state = 'pending' AND attempts = 0
     DO UPDATE SET data = jsonb_set(m.data, '{count}', to_jsonb((m.data ->> 'count')::int + 1))`,
    [scopeId, requestId, to, JSON.stringify({ title, count: 1 } satisfies RequestData)],
  )
}

/** Starting and stopping again and again must not fill a mailbox. */
const CLOSING_PER_DAY = 5

/**
 * Tell a person that their account is closing, or has closed. The person's own workspace carries the
 * message; closing an account deletes its other messages, but not the last one (src/account.ts).
 */
export async function queueAccountNotice(
  q: Queryable,
  kind: 'account_closing' | 'account_closed',
  principalId: string,
  to: string,
  day: Date,
  accessLobbyClosed = false,
) {
  await q.query(
    `INSERT INTO email_message (scope_id, kind, ref_id, to_address, data)
     SELECT s.id, $2, $1::uuid, $3, $4 FROM storage_scope s JOIN scope_binding b ON b.scope_id = s.id
     WHERE b.principal_id = $1::uuid AND b.role = 'owner' AND s.kind = 'personal'
       AND (SELECT count(*) FROM email_message m WHERE m.scope_id = s.id AND m.kind = $2 AND m.created_at > now() - interval '1 day') < ${CLOSING_PER_DAY}
     LIMIT 1`,
    [principalId, kind, to, JSON.stringify({ day: day.toISOString(), ...(accessLobbyClosed ? { accessLobbyClosed } : {}) } satisfies AccountData)],
  )
}

const longDate = (at: string) => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

const oneLine = (s: string, max: number) => {
  const t = s.replace(/[\p{C}\p{Zl}\p{Zp}]+/gu, ' ').trim()
  return t.length > max ? t.slice(0, max - 1) + '…' : t
}
/** A person chooses their own name, so one that would show as a web link is left out. */
export const senderName = (name: string) => {
  const n = oneLine(name, 80)
  return n && (normalizeEmail(n) || !/:\/\/|www\.|[\p{L}\d]\.\p{L}{2,}/iu.test(n)) ? n : 'Someone'
}

export function compose(kind: string, data: unknown, to: string, siteUrl: string): Omit<Mail, 'id' | 'to'> {
  if (kind === 'invite') {
    const d = data as InviteData
    const from = senderName(d.from)
    const until = longDate(d.expiresAt)
    return {
      subject: `${from} shared a ${d.folder ? 'folder' : 'file'} with you on DonLoft`,
      text: `${from} shared "${oneLine(d.fileName, 255)}" with you.

Open it here:
${siteUrl}/#invite/${d.token}

This invitation is only for ${to}. Sign in with the AccessLobby account that has this email address, or create one. The link works until ${until}.

If you did not expect this, you can ignore it.
`,
    }
  }
  if (kind === 'account_closing') {
    const day = longDate((data as AccountData).day)
    if ((data as AccountData).accessLobbyClosed)
      return {
        subject: `Your DonLoft account closes on ${day}`,
        text: `Your DonLoft account closes on ${day}, because the AccessLobby account you sign in with was deleted.

Nobody can open the files in your own workspace now. On that day they are deleted for good. Files you added to a team stay with the team.

If your AccessLobby account was deleted by mistake, contact AccessLobby before that day. If they bring it back, your DonLoft account stays too.
`,
      }
    return {
      subject: `Your DonLoft account closes on ${day}`,
      text: `Your DonLoft account closes on ${day}, because we were asked to close it.

Until then you can open and download your files, and nobody else can open them. On that day the files in your own workspace are deleted for good.

If you did not ask for this, or changed your mind, sign in before that day and choose "Keep my account":
${siteUrl}/#home

Files you added to a team stay with the team. Your AccessLobby account stays too.
`,
    }
  }
  if (kind === 'account_closed') {
    const day = longDate((data as AccountData).day)
    return {
      subject: 'Your DonLoft account has closed',
      text: `Your DonLoft account closed on ${day}. This cannot be undone.

The files in your own workspace can no longer be opened and are deleted. DonLoft keeps a file only where the law or evidence requires it, closed to everyone, until that ends. Files you added to a team stay with the team, without your name.

Backups can hold records, such as file names, for up to 90 days more. They do not hold your files.

${(data as AccountData).accessLobbyClosed ? 'It closed because your AccessLobby account was deleted.' : 'Your AccessLobby account stays. Signing in to DonLoft again makes a new, empty account.'}
`,
    }
  }
  const d = data as RequestData
  const files = d.count === 1 ? '1 file' : `${d.count} files`
  return {
    subject: `${files} received through "${oneLine(d.title, 80)}"`,
    text: `Your DonLoft file request "${oneLine(d.title, 80)}" received ${files}.

See your requests:
${siteUrl}/#requests

You get this because you asked to be told when files arrive. Close the request to stop it.
`,
  }
}

/** Send over SMTP, always encrypted except where a local test allows otherwise. */
export function smtpSender(e: NonNullable<Config['email']>): SendMail {
  const transport = nodemailer.createTransport({
    host: e.host,
    port: e.port,
    secure: e.tls === 'implicit',
    requireTLS: e.tls === 'starttls',
    ignoreTLS: e.tls === 'none',
    ...(e.user ? { auth: { user: e.user, pass: e.password } } : {}),
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
    disableFileAccess: true,
    disableUrlAccess: true,
  })
  const domain = e.from.replace(/>\s*$/, '').split('@').pop()
  return async (m) => {
    await transport.sendMail({
      from: e.from,
      to: { name: '', address: m.to },
      subject: m.subject,
      text: m.text,
      // The same on every try, so a mailbox can drop a repeat.
      messageId: `<${m.id}@${domain}>`,
      headers: { 'Auto-Submitted': 'auto-generated' },
    })
  }
}

const RETRY_AFTER = ['1 minute', '5 minutes', '30 minutes', '2 hours', '6 hours', '12 hours']
/** Longer than any single try, so a message is tried again only when its sender really stopped. */
const LEASE = '5 minutes'

/** The service said no to this message or address for good. Trouble with our own sign-in is not that. */
const refusedForGood = (e: unknown) => {
  const x = e as { responseCode?: number; code?: string }
  return (x.code === 'EENVELOPE' || x.code === 'EMESSAGE') && (x.responseCode ?? 0) >= 500
}

/** Send every message that is due. Safe on several servers at once and safe to repeat. */
export async function relayEmails(db: Db, send: SendMail, siteUrl: string, onError: (e: unknown) => void = () => {}) {
  let sent = 0
  let failed = 0
  for (let n = 0; n < 20; n++) {
    // An invitation withdrawn, used or expired meanwhile is not sent.
    await db.query(
      `UPDATE email_message m SET state = 'cancelled', data = '{}', finished_at = now()
       WHERE m.state = 'pending' AND m.kind = 'invite' AND m.next_attempt_at <= now() AND NOT EXISTS (
         SELECT 1 FROM access_invite i WHERE i.scope_id = m.scope_id AND i.id = m.ref_id
           AND i.revoked_at IS NULL AND i.claimed_at IS NULL AND i.expires_at > now())`,
    )
    const r = await db.query<{ id: string; kind: string; to_address: string; data: unknown; attempts: number }>(
      `UPDATE email_message SET attempts = attempts + 1, next_attempt_at = now() + interval '${LEASE}'
       WHERE id = (SELECT id FROM email_message WHERE state = 'pending' AND next_attempt_at <= now()
         ORDER BY next_attempt_at LIMIT 1 FOR UPDATE SKIP LOCKED)
       RETURNING id, kind, to_address, data, attempts`,
    )
    const m = r.rows[0]
    if (!m) break
    let state = 'sent'
    let error: string | null = null
    try {
      await send({ id: m.id, to: m.to_address, ...compose(m.kind, m.data, m.to_address, siteUrl) })
      sent++
    } catch (e) {
      failed++
      onError(e)
      const x = e as { code?: string; responseCode?: number }
      error = [x.code ?? 'error', x.responseCode].filter(Boolean).join(' ')
      state = refusedForGood(e) || m.attempts > RETRY_AFTER.length ? 'failed' : 'pending'
    }
    await db.query(
      `UPDATE email_message SET state = $3, last_error = $4,
         data = CASE WHEN $3 = 'pending' THEN data ELSE '{}' END,
         finished_at = CASE WHEN $3 = 'pending' THEN NULL ELSE now() END,
         next_attempt_at = CASE WHEN $3 = 'pending' THEN now() + $5::interval ELSE next_attempt_at END
       WHERE id = $1 AND attempts = $2 AND state = 'pending'`,
      [m.id, m.attempts, state, error, RETRY_AFTER[Math.min(m.attempts, RETRY_AFTER.length) - 1]],
    )
    // The account is gone, so its address goes with the last message about it.
    if (state !== 'pending' && m.kind === 'account_closed') await db.query('DELETE FROM email_message WHERE id = $1', [m.id])
    // A service that is down would fail the rest too; they wait for the next round.
    if (state === 'pending') break
  }
  return { sent, failed }
}

/** Forget finished messages, and with them the addresses, after 30 days. */
export const pruneEmails = (q: Queryable) =>
  q.query(`DELETE FROM email_message WHERE created_at < now() - interval '30 days'`)
