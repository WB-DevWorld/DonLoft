import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto'

/**
 * Keeps other people's temporary keys unreadable in the database and its backups. The sealing key
 * comes from DONLOFT_SECRETS_KEY, which the database never holds. Without that setting each start
 * of the API makes its own key: what an earlier start sealed can then not be opened, and its owner
 * is asked again.
 */
export interface Sealer {
  /** Names the key, so another start or copy of the API can tell that it has a different one. */
  readonly id: string
  /** `purpose` is bound to the sealed bytes: they open only with the same one. */
  seal(value: unknown, purpose: string): Buffer
  open(sealed: Uint8Array, purpose: string): unknown
}

export function makeSealer(secret: string): Sealer {
  const key = secret ? Buffer.from(hkdfSync('sha256', secret, '', 'donloft sealed keys v1', 32)) : randomBytes(32)
  return {
    id: createHash('sha256').update('id').update(key).digest('hex').slice(0, 16),
    seal(value, purpose) {
      const iv = randomBytes(12)
      const c = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(purpose))
      return Buffer.concat([iv, c.update(JSON.stringify(value), 'utf8'), c.final(), c.getAuthTag()])
    },
    open(sealed, purpose) {
      const b = Buffer.from(sealed)
      const d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12), { authTagLength: 16 })
        .setAAD(Buffer.from(purpose))
        .setAuthTag(b.subarray(-16))
      return JSON.parse(Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString('utf8'))
    },
  }
}

const made = new Map<string, Sealer>()
/** One sealer per setting in this process, so the routes and the worker share the key made at start. */
export function sealerFor(secret: string): Sealer {
  const s = made.get(secret) ?? makeSealer(secret)
  made.set(secret, s)
  return s
}
