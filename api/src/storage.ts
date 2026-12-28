import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, opendir, rename, rm, stat, statfs } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { randomUUID } from 'node:crypto'

export interface ByteRange {
  start: number
  /** Inclusive, as in HTTP Range. */
  end: number
}

/** Something found in a store by list(), whether or not DonLoft has a record of it. */
export interface Listed {
  key: string
  bytes: number
  modified: Date
  /**
   * object: what a read of this key returns. hidden: an earlier copy of the key that the provider
   * keeps, or its marker for a deleted one. unfinished: a write that never ended.
   */
  kind: 'object' | 'hidden' | 'unfinished'
}

/**
 * Where bytes live. Keys are opaque locators chosen by DonLoft; they are stored in `placement`
 * and `upload_part.receipt` and never leave the API. A provider adapter (S3, B2, R2) implements
 * the same four calls, and optionally multipart assembly and signed addresses.
 */
export interface BlobStore {
  /** The provider_account ID this store writes to. */
  readonly account: string
  readonly adapter: string
  put(key: string, body: Buffer | Readable): Promise<void>
  read(key: string, range?: ByteRange): Promise<Readable>
  size(key: string): Promise<number | null>
  remove(key: string): Promise<void>
  /** Makes the last kept version of a deleted object the current one again. False: the provider has none. */
  bringBack?(key: string): Promise<boolean>
  /** Deletes for good, also where `remove` keeps deleted objects for a while. Only the storage check calls it. */
  destroy?(key: string): Promise<void>
  /** Everything there is, in no particular order. An unfinished provider upload has 0 bytes: its size is not listed. */
  list(): AsyncIterable<Listed>
  /** Room on the disk it writes to. Absent where there is no fixed size, as in a bucket. */
  space?(): Promise<{ free: number; total: number }>
  /** Present when the provider can assemble numbered parts itself, so nothing is read back. */
  readonly multipart?: Multipart
  /** Present when browsers may reach the storage themselves (DONLOFT_S3_PUBLIC_ENDPOINT). */
  readonly direct?: DirectAccess
  /** Other stores in use beside this main one; rules send files there (src/store-rules.ts). */
  readonly more?: readonly BlobStore[]
  /** Stores used before this one. Their files stay readable; new files never go there. */
  readonly older?: readonly BlobStore[]
}

export interface StoredPart {
  index: number
  bytes: number
  etag: string
}
export interface Multipart {
  /** Smallest allowed part, except the last. */
  readonly minPartBytes: number
  begin(key: string): Promise<string>
  putPart(key: string, uploadId: string, index: number, body: Buffer): Promise<void>
  parts(key: string, uploadId: string): Promise<StoredPart[]>
  complete(key: string, uploadId: string, parts: StoredPart[]): Promise<void>
  /** Safe to repeat, also after the upload is gone. */
  abort(key: string, uploadId: string): Promise<void>
}

export interface SignedRequest {
  url: string
  /** Send exactly these headers. Empty for reads, where the address carries the signature. */
  headers: Record<string, string>
  expiresAt: Date
}
export interface DirectAccess {
  /** One write of exactly these bytes: the storage refuses any other length or SHA-256. */
  signWrite(
    key: string,
    part: { uploadId: string; index: number } | null,
    content: { bytes: number; sha256: string },
  ): Promise<SignedRequest>
  signRead(key: string, as: { disposition: string; mediaType: string; seconds: number }): Promise<SignedRequest>
}

/** The stores that take new files, the main one first. */
export const activeStores = (store: BlobStore): BlobStore[] => [store, ...(store.more ?? [])]
export const allStores = (store: BlobStore): BlobStore[] => [...activeStores(store), ...(store.older ?? [])]

/** The store that holds a file, from the provider account recorded with it. */
export function storeOf(store: BlobStore, account: string): BlobStore {
  const found = allStores(store).find((s) => s.account === account)
  if (!found) throw new Error(`No store is configured for provider account ${account}`)
  return found
}
export const accountsOf = (store: BlobStore) => allStores(store).map((s) => s.account)

/** How long a store may take to begin answering while another one also has the file. */
const ANSWER_MS = 10_000

async function within<T>(ms: number, work: Promise<T>, late: (value: T) => void): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  let over = false
  const limit = new Promise<never>((_, no) => {
    timer = setTimeout(() => {
      over = true
      no(new Error('The storage did not answer in time'))
    }, ms)
  })
  work.then((v) => over && late(v)).catch(() => {})
  try {
    return await Promise.race([work, limit])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Read an object from its store or, when that store does not answer or no longer has it, from any
 * other that holds a copy. Copies keep their name everywhere, and names are never used twice.
 */
export async function readObject(
  store: BlobStore,
  x: { account_id: string; locator: string; byte_length: number },
  range?: ByteRange,
  answerMs = ANSWER_MS,
): Promise<Readable> {
  const stores = allStores(store)
  const first = stores.find((s) => s.account === x.account_id)
  const others = stores.filter((s) => s !== first)
  if (first && !others.length) return first.read(x.locator, range)
  let problem: unknown = new Error(`No store is configured for provider account ${x.account_id}`)
  for (const s of first ? [first, ...others] : others) {
    try {
      if (s !== first && (await within(answerMs, s.size(x.locator), () => {})) !== x.byte_length) continue
      return await within(answerMs, s.read(x.locator, range), (late) => late.destroy())
    } catch (e) {
      // The first problem says most: the others may never have had the file.
      if (s === first) problem = e
    }
  }
  throw problem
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
    async space() {
      await mkdir(base, { recursive: true })
      const f = await statfs(base)
      return { free: f.bavail * f.bsize, total: f.blocks * f.bsize }
    },
    async remove(key) {
      await rm(path(key), { force: true })
    },
    async *list() {
      async function* walk(dir: string): AsyncGenerator<Listed> {
        // A folder or file that goes away meanwhile is not an error; anything else is.
        const gone = (e: { code?: string }) => {
          if (e.code !== 'ENOENT') throw e
          return null
        }
        const d = await opendir(dir === '' ? base : join(base, dir)).catch(gone)
        if (!d) return
        for await (const e of d) {
          const key = dir ? `${dir}/${e.name}` : e.name
          if (e.isDirectory()) yield* walk(key)
          else {
            const s = await stat(join(base, key)).catch(gone)
            if (s) yield { key, bytes: s.size, modified: s.mtime, kind: e.name.startsWith('.tmp-') ? 'unfinished' : 'object' }
          }
        }
      }
      yield* walk('')
    },
  }
}

/** In-memory store for tests. */
export function memoryStore(account = 'memory'): BlobStore & { keys(): string[] } {
  const data = new Map<string, Buffer>()
  const written = new Map<string, Date>()
  return {
    account,
    adapter: 'memory',
    keys: () => [...data.keys()],
    async put(key, body) {
      checkKey(key)
      written.set(key, new Date())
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
    async *list() {
      for (const [key, b] of [...data]) yield { key, bytes: b.length, modified: written.get(key)!, kind: 'object' }
    },
  }
}
