// Sign DonLoft media addresses on your own server (docs/29-media.md). Node 22 or later, no packages.
// Ask DonLoft for a key once with `client.mediaKey()`, keep it secret on the server, and sign as
// many addresses as you need without asking DonLoft again. Never send the key to a browser.
import { createHmac } from 'node:crypto'

/** The longest an address may work, in seconds. DonLoft refuses longer ones. */
export const MAX_SECONDS = 3600

export interface MediaKey {
  /** The key's name, `app.{your workspace}.{n}`. It works only for files in your own workspace. */
  kid: string
  /** The signing key, base64url. Secret. */
  key: string
  /** Where addresses point: DonLoft's media edge, or its API while the edge is off. */
  base: string
  maxSeconds: number
}

/**
 * The signature for one path and expiry time (seconds since 1970). `path` is the `path` DonLoft gave
 * with the size, such as `/s/{workspace}/{name}.webp`.
 */
export function signature(key: string, path: string, expires: number) {
  return createHmac('sha256', Buffer.from(key, 'base64url'))
    .update(`${path}\n${expires}`)
    .digest('base64url')
}

/** A signer for one key: `sign(path)` gives an address that works for `seconds` (at most an hour). */
export function mediaSigner(k: Pick<MediaKey, 'kid' | 'key' | 'base'>) {
  if (!/^app\.[0-9a-f-]{36}\.\d+$/.test(k.kid)) throw new Error('Not an app media key')
  const base = k.base.replace(/\/+$/, '')
  return {
    kid: k.kid,
    sign(
      path: string,
      { seconds = 600, now = Date.now() }: { seconds?: number; now?: number } = {},
    ) {
      if (!/^\/s\/[0-9a-f-]{36}\/[A-Za-z0-9-]+\.(webp|jpg|mp4|m4a)$/.test(path))
        throw new Error(`Not a size path: ${path}`)
      if (!(seconds > 0 && seconds <= MAX_SECONDS))
        throw new Error(`seconds must be 1 to ${MAX_SECONDS}`)
      const e = Math.floor(now / 1000) + Math.floor(seconds)
      return {
        url: `${base}${path}?e=${e}&k=${encodeURIComponent(k.kid)}&s=${signature(k.key, path, e)}`,
        expiresAt: new Date(e * 1000),
      }
    },
  }
}
