import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { readCookie } from './oidc.ts'

/**
 * Passwords and counted downloads on review links (migration 0052). A visitor has no account, so
 * what they have already done is kept in their browser as signed cookies, sent only to that link's
 * own address:
 * - the password was right, for OPENED_HOURS;
 * - this version was already counted as a download, for COUNTED_SECONDS, so that a paused video or
 *   an interrupted download does not count again;
 * - this visit was already counted for the receipt.
 */
const OPENED_HOURS = 12
const COUNTED_SECONDS = 3600
const OPENED_COOKIE = 'donloft_link_open'
const COUNTED_COOKIE = 'donloft_link_counted'
const SEEN_COOKIE = 'donloft_link_seen'

export interface Passable {
  /** The part of its address after /v1/links/. */
  token: string
  pass_key: string
}

const derive = (typed: string, salt: Buffer) =>
  new Promise<Buffer>((done, fail) =>
    // The same password typed on another keyboard can arrive as other code points.
    scrypt(typed.normalize('NFKC'), salt, 32, (e, key) => (e ? fail(e) : done(key))),
  )

export async function hashPassword(password: string) {
  const salt = randomBytes(16)
  return `scrypt$${salt.toString('base64url')}$${(await derive(password, salt)).toString('base64url')}`
}

export async function passwordMatches(password: string, stored: string) {
  const [, salt, key] = stored.split('$')
  const want = Buffer.from(key!, 'base64url')
  return timingSafeEqual(await derive(password, Buffer.from(salt!, 'base64url')), want)
}

const sign = (l: Passable, what: string, until: number) =>
  createHmac('sha256', l.pass_key).update(`${what}:${until}`).digest('base64url')

function holds(req: FastifyRequest, l: Passable, cookie: string, what: string) {
  const [until, mac] = (readCookie(req, cookie) ?? '').split('.')
  if (!until || !mac || !(Number(until) > Date.now())) return false
  const want = Buffer.from(sign(l, what, Number(until)))
  const got = Buffer.from(mac)
  return got.length === want.length && timingSafeEqual(got, want)
}

function give(reply: FastifyReply, l: Passable, cookie: string, what: string, seconds: number, secure: boolean) {
  const until = Date.now() + seconds * 1000
  reply.header(
    'Set-Cookie',
    `${cookie}=${until}.${sign(l, what, until)}; Path=/v1/links/${l.token}; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure ? '; Secure' : ''}`,
  )
}

export const gavePassword = (req: FastifyRequest, l: Passable) => holds(req, l, OPENED_COOKIE, 'password')
export const rememberPassword = (reply: FastifyReply, l: Passable, secure: boolean) =>
  give(reply, l, OPENED_COOKIE, 'password', OPENED_HOURS * 3600, secure)
/** For the receipt (sent-receipts.ts): loading the page again within the hour is the same visit. */
export const wasSeen = (req: FastifyRequest, l: Passable) => holds(req, l, SEEN_COOKIE, 'seen')
export const rememberSeen = (reply: FastifyReply, l: Passable, secure: boolean) =>
  give(reply, l, SEEN_COOKIE, 'seen', COUNTED_SECONDS, secure)
export const wasCounted = (req: FastifyRequest, l: Passable, versionId: string) => holds(req, l, COUNTED_COOKIE, `counted:${versionId}`)
export const rememberCounted = (reply: FastifyReply, l: Passable, versionId: string, secure: boolean, seconds = COUNTED_SECONDS) =>
  give(reply, l, COUNTED_COOKIE, `counted:${versionId}`, seconds, secure)
