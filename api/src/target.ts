import http from 'node:http'
import https from 'node:https'
import { createHash, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { Upload } from '@aws-sdk/lib-storage'
import { badRequest } from './errors.ts'
import { BlockedAddress, checkWebhookUrl, publicLookup } from './webhooks.ts'

/*
 * Storage that belongs to a customer: DonLoft writes their files there with keys they lend it
 * (src/moving-out.ts). They choose the address, and DonLoft connects from inside its own network,
 * so the address follows the same rule as webhooks: public HTTPS only, checked again on every
 * connection. Nothing the other side answers is shown to the customer or logged, only what kind
 * of problem it was.
 */

export interface Target {
  /** https://host, without a path. */
  endpoint: string
  region: string
  bucket: string
  /** Folder in the bucket that everything goes into; it ends in "/". */
  folder: string
}
export interface TargetKeys {
  accessKeyId: string
  secretAccessKey: string
}

export function checkEndpoint(value: string, allowLocal: boolean): string {
  let u: URL
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`)
  } catch {
    throw badRequest('invalid_endpoint', 'Enter the storage address, such as https://s3.example.com.')
  }
  if (u.pathname !== '/' || u.search || u.hash)
    throw badRequest('invalid_endpoint', 'Enter only the storage address. The bucket and folder have their own fields.')
  return new URL(checkWebhookUrl(u.href, allowLocal)).origin
}

/**
 * refused: the keys may not do this. bucket: no such bucket there. blocked: a private address.
 * unreachable: no usable answer, so trying later may help. mismatch: what came back differs from
 * what was sent.
 */
export type TargetProblem = 'refused' | 'bucket' | 'blocked' | 'unreachable' | 'mismatch'
export class TargetError extends Error {
  constructor(readonly problem: TargetProblem) {
    super(`customer storage: ${problem}`)
  }
}
/** Reading our own copy failed while it was being sent. */
export class SourceError extends Error {}

function problemOf(e: unknown): TargetProblem {
  for (let x = e as { cause?: unknown } | undefined, i = 0; x && i < 5; x = x.cause as typeof x, i++)
    if (x instanceof BlockedAddress) return 'blocked'
  const x = e as { name?: string; $metadata?: { httpStatusCode?: number } }
  if (x.name === 'NoSuchBucket') return 'bucket'
  const status = x.$metadata?.httpStatusCode
  if (status === 401 || status === 403) return 'refused'
  // A bucket in another region answers with a redirect, which is never followed.
  if (status === 404 || (status && status >= 300 && status < 400)) return 'bucket'
  if (status === 400) return 'refused'
  return 'unreachable'
}

export interface Sent {
  bytes: number
  sha256: Buffer
}
const PART = 8 * 1024 * 1024

export function openTarget(t: Target, keys: TargetKeys, opts: { allowLocal?: boolean; signal?: AbortSignal } = {}) {
  // Checked here too: a saved address must never be used without the rule.
  checkEndpoint(t.endpoint, !!opts.allowLocal)
  const agent = { keepAlive: true, maxSockets: 16, ...(opts.allowLocal ? {} : { lookup: publicLookup }) }
  const client = new S3Client({
    region: t.region,
    endpoint: t.endpoint,
    // The bucket stays out of the host name, so the only host is the one that was checked.
    forcePathStyle: true,
    credentials: keys,
    maxAttempts: 3,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    requestHandler: {
      httpsAgent: new https.Agent(agent),
      httpAgent: new http.Agent(agent),
      connectionTimeout: 10_000,
      requestTimeout: 120_000,
      throwOnRequestTimeout: true,
      socketTimeout: 60_000,
    },
  })
  const signal = opts.signal
  const Key = (path: string) => t.folder + path

  /** Write one object and return what was sent. */
  async function put(path: string, body: AsyncIterable<unknown>, type = 'application/octet-stream'): Promise<Sent> {
    const hash = createHash('sha256')
    let bytes = 0
    let source: unknown
    async function* counted() {
      try {
        for await (const chunk of body) {
          const b = typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk as Uint8Array)
          hash.update(b)
          bytes += b.length
          yield b
        }
      } catch (e) {
        source = e
        throw e
      }
    }
    const up = new Upload({
      client,
      params: { Bucket: t.bucket, Key: Key(path), Body: Readable.from(counted()), ContentType: type },
      partSize: PART,
      queueSize: 2,
      leavePartsOnError: false,
    })
    const stop = () => void up.abort()
    signal?.addEventListener('abort', stop, { once: true })
    try {
      signal?.throwIfAborted()
      await up.done()
    } catch (e) {
      signal?.throwIfAborted()
      if (source) throw new SourceError('our copy could not be read', { cause: source })
      throw new TargetError(problemOf(e))
    } finally {
      signal?.removeEventListener('abort', stop)
    }
    return { bytes, sha256: hash.digest() }
  }

  /** Read an object back whole and compare it with what was sent. */
  async function verify(path: string, sent: Sent) {
    const hash = createHash('sha256')
    let bytes = 0
    try {
      const r = await client.send(new GetObjectCommand({ Bucket: t.bucket, Key: Key(path) }), { abortSignal: signal })
      for await (const chunk of r.Body as Readable) {
        bytes += (chunk as Buffer).length
        // The other side decides how much it sends; stop at the first byte too many.
        if (bytes > sent.bytes) break
        hash.update(chunk as Buffer)
      }
    } catch (e) {
      signal?.throwIfAborted()
      const missing = (e as { name?: string }).name === 'NoSuchKey'
      throw new TargetError(missing ? 'mismatch' : problemOf(e))
    }
    if (bytes !== sent.bytes || !hash.digest().equals(sent.sha256)) throw new TargetError('mismatch')
  }

  return {
    put,
    verify,
    /** Write and check a small file, so wrong keys or a wrong bucket show before anything starts. */
    async tryOut(path: string, text: string) {
      await verify(path, await put(path, Readable.from([Buffer.from(`${text}\n${randomUUID()}\n`)]), 'text/plain; charset=utf-8'))
    },
    close: () => client.destroy(),
  }
}
export type OpenTarget = ReturnType<typeof openTarget>
