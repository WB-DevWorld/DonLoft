import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { randomUUID } from 'node:crypto'

export interface ByteRange {
  start: number
  /** Inclusive, as in HTTP Range. */
  end: number
}

/**
 * Where bytes live. Keys are opaque locators chosen by DonLoft; they are stored in `placement`
 * and `upload_part.receipt` and never leave the API. A provider adapter (S3, B2, R2) implements
 * the same four calls.
 */
export interface BlobStore {
  /** The provider_account ID this store writes to. */
  readonly account: string
  readonly adapter: string
  put(key: string, body: Buffer | Readable): Promise<void>
  read(key: string, range?: ByteRange): Promise<Readable>
  size(key: string): Promise<number | null>
  remove(key: string): Promise<void>
}

const KEY = /^[a-z0-9][a-z0-9/_.-]{0,500}$/
function checkKey(key: string) {
  if (!KEY.test(key) || key.includes('..') || key.includes('//')) throw new Error(`Unsafe storage key: ${key}`)
}

/** Local disk, for development, tests and single-server staging. Writes are atomic renames. */
export function diskStore(root: string, account = 'local-disk'): BlobStore {
  const base = resolve(root)
  const path = (key: string) => {
    checkKey(key)
    const p = resolve(base, key)
    if (!p.startsWith(base + sep)) throw new Error('Storage key escapes the store')
    return p
  }
  return {
    account,
    adapter: 'disk',
    async put(key, body) {
      const target = path(key)
      await mkdir(dirname(target), { recursive: true })
      const tmp = join(dirname(target), `.tmp-${randomUUID()}`)
      try {
        await pipeline(Buffer.isBuffer(body) ? Readable.from([body]) : body, createWriteStream(tmp, { flags: 'wx' }))
        await rename(tmp, target)
      } catch (e) {
        await rm(tmp, { force: true })
        throw e
      }
    },
    async read(key, range) {
      const p = path(key)
      await stat(p)
      return createReadStream(p, range ? { start: range.start, end: range.end } : {})
    },
    async size(key) {
      try {
        return (await stat(path(key))).size
      } catch {
        return null
      }
    },
    async remove(key) {
      await rm(path(key), { force: true })
    },
  }
}

/** In-memory store for tests. */
export function memoryStore(account = 'memory'): BlobStore & { keys(): string[] } {
  const data = new Map<string, Buffer>()
  return {
    account,
    adapter: 'memory',
    keys: () => [...data.keys()],
    async put(key, body) {
      checkKey(key)
      if (Buffer.isBuffer(body)) data.set(key, Buffer.from(body))
      else {
        const chunks: Buffer[] = []
        for await (const c of body) chunks.push(Buffer.from(c as Uint8Array))
        data.set(key, Buffer.concat(chunks))
      }
    },
    async read(key, range) {
      const b = data.get(key)
      if (!b) throw new Error('missing object')
      return Readable.from([range ? b.subarray(range.start, range.end + 1) : b])
    },
    async size(key) {
      return data.get(key)?.length ?? null
    },
    async remove(key) {
      data.delete(key)
    },
  }
}
