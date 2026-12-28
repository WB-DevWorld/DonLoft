import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListMultipartUploadsCommand,
  ListObjectsV2Command,
  ListObjectVersionsCommand,
  ListPartsCommand,
  S3Client,
  UploadPartCommand,
} from '@aws-sdk/client-s3'
import { Upload } from '@aws-sdk/lib-storage'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { SignatureV4 } from '@smithy/signature-v4'
import { Readable } from 'node:stream'
import { z } from 'zod'
import { diskStore, type BlobStore, type DirectAccess, type Listed, type Multipart, type StoredPart } from './storage.ts'

export interface S3Settings {
  /** provider_account ID recorded with each placement, e.g. "b2-eu-1". */
  account: string
  bucket: string
  region: string
  /** Custom endpoint for Backblaze B2, Cloudflare R2, MinIO and others. Empty for AWS. */
  endpoint?: string
  accessKeyId: string
  secretAccessKey: string
  /** Key prefix inside the bucket, so one bucket can hold several environments. */
  prefix?: string
  /** Path-style URLs, needed by MinIO and some other servers. */
  forcePathStyle?: boolean
  /**
   * The address browsers use to reach this storage, e.g. https://files.donloft.com, a proxy that
   * passes requests on to `endpoint` (deploy/storage-edge). Empty: browsers never reach the
   * storage and every byte goes through the API.
   */
  publicEndpoint?: string
  /**
   * Deleting only hides the object, and the bucket's own rule removes it for good some days later
   * (docs/ops/storage.md). DonLoft's key then needs no right to delete for good, so neither a mistake
   * nor somebody who took over the server can destroy files. Needs a bucket that keeps versions.
   */
  keepDeleted?: boolean
}

/** Providers accept a signed write for this long after its date; it is not adjustable. */
export const SIGNED_WRITE_SECONDS = 15 * 60

/**
 * S3-compatible object storage. Objects are private: they are streamed through the API or, when a
 * public endpoint is set, reached with short-lived signed requests on that address. The provider's
 * own address never leaves the API. Credentials come from the environment only.
 */
export function s3Store(s: S3Settings): BlobStore {
  const client = new S3Client({
    region: s.region,
    ...(s.endpoint ? { endpoint: s.endpoint } : {}),
    forcePathStyle: s.forcePathStyle ?? false,
    credentials: { accessKeyId: s.accessKeyId, secretAccessKey: s.secretAccessKey },
    // The SDK's newer default checksum headers are refused by some compatible providers
    // (Backblaze B2 among them). DonLoft checks its own SHA-256 instead.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    // Until the answer begins, a 16 MiB part on its way included. A download may then take any time.
    requestHandler: { connectionTimeout: 5_000, requestTimeout: 300_000, throwOnRequestTimeout: true },
  })
  const prefix = s.prefix ? s.prefix.replace(/\/+$/, '') + '/' : ''
  const Key = (key: string) => {
    if (!/^[a-z0-9][a-z0-9/_.-]{0,500}$/.test(key) || key.includes('..') || key.includes('//'))
      throw new Error(`Unsafe storage key: ${key}`)
    return prefix + key
  }
  /** Deletes every version of one object for good. How many there were. */
  const destroy = async (k: string) => {
    const versions = await versionsOf(client, s.bucket, k)
    for (const { id } of versions) await client.send(new DeleteObjectCommand({ Bucket: s.bucket, Key: k, VersionId: id }))
    return versions.length
  }
  return {
    account: s.account,
    adapter: 's3',
    multipart: multipart(client, s.bucket, Key),
    ...(s.publicEndpoint ? { direct: directAccess(s, Key) } : {}),
    async put(key, body) {
      // Multipart for streams of any size; 16 MiB parts keep 10,000 parts above 150 GiB.
      await new Upload({
        client,
        params: { Bucket: s.bucket, Key: Key(key), Body: body, ContentType: 'application/octet-stream' },
        partSize: 16 * 1024 * 1024,
        queueSize: 4,
        leavePartsOnError: false,
      }).done()
    },
    async read(key, range) {
      const r = await client.send(
        new GetObjectCommand({
          Bucket: s.bucket,
          Key: Key(key),
          ...(range ? { Range: `bytes=${range.start}-${range.end}` } : {}),
        }),
      )
      if (!(r.Body instanceof Readable)) throw new Error('Unexpected object body')
      return r.Body
    },
    async size(key) {
      try {
        const r = await client.send(new HeadObjectCommand({ Bucket: s.bucket, Key: Key(key) }))
        return r.ContentLength ?? null
      } catch (e) {
        if ((e as { name?: string }).name === 'NotFound') return null
        throw e
      }
    },
    // Removing means the bytes are gone. On a versioned bucket (Backblaze B2 keeps every version
    // by default) a plain delete only hides the object behind a delete marker, so every version
    // and marker of this exact key is deleted by its version ID. Providers without versions
    // (Cloudflare R2) refuse the listing; there a plain delete is final.
    async remove(key) {
      const k = Key(key)
      if (s.keepDeleted) {
        // Asked again after it is gone, another marker would only start its days anew.
        if ((await this.size(key)) !== null) await client.send(new DeleteObjectCommand({ Bucket: s.bucket, Key: k }))
        return
      }
      try {
        if (await destroy(k)) return
      } catch (e) {
        if (!unsupported(e)) throw e
      }
      await client.send(new DeleteObjectCommand({ Bucket: s.bucket, Key: k }))
    },
    list: () => listAll(client, s.bucket, prefix),
    async bringBack(key) {
      const k = Key(key)
      if ((await this.size(key)) !== null) return true
      const last = (await versionsOf(client, s.bucket, k)).find((v) => !v.marker)
      if (!last) return false
      const r = await client.send(new GetObjectCommand({ Bucket: s.bucket, Key: k, VersionId: last.id }))
      if (!(r.Body instanceof Readable)) throw new Error('Unexpected object body')
      await this.put(key, r.Body)
      return true
    },
    destroy: async (key) => void (await destroy(Key(key))),
  }
}

/** Every version and deletion marker of exactly this key, newest first. */
async function versionsOf(client: S3Client, Bucket: string, Key: string) {
  const all: { id: string; marker: boolean; at: number }[] = []
  let KeyMarker: string | undefined, VersionIdMarker: string | undefined
  do {
    const page = await client.send(new ListObjectVersionsCommand({ Bucket, Prefix: Key, KeyMarker, VersionIdMarker }))
    for (const [list, marker] of [[page.Versions, false], [page.DeleteMarkers, true]] as const)
      for (const v of list ?? [])
        if (v.Key === Key && v.VersionId) all.push({ id: v.VersionId, marker, at: v.LastModified?.getTime() ?? 0 })
    ;({ NextKeyMarker: KeyMarker, NextVersionIdMarker: VersionIdMarker } = page)
    if (!page.IsTruncated) break
  } while (KeyMarker)
  // The provider lists newest first; the sort keeps that order for equal times.
  return all.sort((a, b) => b.at - a.at)
}

/** The provider does not have this call, as opposed to the call having failed. */
const unsupported = (e: unknown) => ['NotImplemented', 'MethodNotAllowed'].includes((e as { name?: string }).name ?? '')

/** Every object under the prefix, with the earlier versions and unfinished uploads a provider also charges for. */
async function* listAll(client: S3Client, Bucket: string, Prefix: string): AsyncGenerator<Listed> {
  const found = (x: { Key?: string; Size?: number; LastModified?: Date }, kind: Listed['kind']): Listed => ({
    key: x.Key!.slice(Prefix.length),
    bytes: x.Size ?? 0,
    modified: x.LastModified!,
    kind,
  })
  let versions = true
  let KeyMarker: string | undefined, VersionIdMarker: string | undefined
  do {
    const page = await client.send(new ListObjectVersionsCommand({ Bucket, Prefix, KeyMarker, VersionIdMarker })).catch((e: unknown) => {
      if (KeyMarker || !unsupported(e)) throw e
      return null
    })
    if (!page) {
      versions = false
      break
    }
    for (const v of page.Versions ?? []) yield found(v, v.IsLatest === false ? 'hidden' : 'object')
    for (const m of page.DeleteMarkers ?? []) yield found(m, 'hidden')
    ;({ NextKeyMarker: KeyMarker, NextVersionIdMarker: VersionIdMarker } = page)
    if (page.IsTruncated && !KeyMarker) throw new Error('The storage cut its list short')
    if (!page.IsTruncated) break
  } while (KeyMarker)
  let ContinuationToken: string | undefined
  if (!versions)
    do {
      const page = await client.send(new ListObjectsV2Command({ Bucket, Prefix, ContinuationToken }))
      for (const o of page.Contents ?? []) yield found(o, 'object')
      ContinuationToken = page.NextContinuationToken
    } while (ContinuationToken)
  let Key: string | undefined, UploadIdMarker: string | undefined
  do {
    const page = await client.send(new ListMultipartUploadsCommand({ Bucket, Prefix, KeyMarker: Key, UploadIdMarker }))
    for (const u of page.Uploads ?? []) yield found({ Key: u.Key, LastModified: u.Initiated }, 'unfinished')
    ;[Key, UploadIdMarker] = page.IsTruncated ? [page.NextKeyMarker, page.NextUploadIdMarker] : []
  } while (Key)
}

function multipart(client: S3Client, Bucket: string, Key: (key: string) => string): Multipart {
  return {
    minPartBytes: 5 * 1024 * 1024,
    async begin(key) {
      const r = await client.send(
        new CreateMultipartUploadCommand({ Bucket, Key: Key(key), ContentType: 'application/octet-stream' }),
      )
      if (!r.UploadId) throw new Error('The storage did not start a multipart upload')
      return r.UploadId
    },
    async putPart(key, UploadId, PartNumber, Body) {
      await client.send(new UploadPartCommand({ Bucket, Key: Key(key), UploadId, PartNumber, Body }))
    },
    async parts(key, UploadId) {
      const out: StoredPart[] = []
      let PartNumberMarker: string | undefined
      do {
        const r = await client.send(new ListPartsCommand({ Bucket, Key: Key(key), UploadId, PartNumberMarker }))
        for (const p of r.Parts ?? []) out.push({ index: p.PartNumber!, bytes: p.Size!, etag: p.ETag! })
        PartNumberMarker = r.IsTruncated ? r.NextPartNumberMarker : undefined
      } while (PartNumberMarker)
      return out
    },
    async complete(key, UploadId, parts) {
      await client.send(
        new CompleteMultipartUploadCommand({
          Bucket,
          Key: Key(key),
          UploadId,
          MultipartUpload: { Parts: parts.map((p) => ({ PartNumber: p.index, ETag: p.etag })) },
        }),
      )
    },
    async abort(key, UploadId) {
      try {
        await client.send(new AbortMultipartUploadCommand({ Bucket, Key: Key(key), UploadId }))
      } catch (e) {
        if ((e as { name?: string }).name !== 'NoSuchUpload') throw e
      }
    },
  }
}

/**
 * Signed requests for browsers. They are signed for the provider's own host and handed out on the
 * public address, whose proxy restores the host, so the provider stays out of sight.
 */
function directAccess(s: S3Settings, Key: (key: string) => string): DirectAccess {
  const endpoint = new URL(s.endpoint || `https://s3.${s.region}.amazonaws.com`)
  const publicOrigin = new URL(s.publicEndpoint!).origin
  const credentials = { accessKeyId: s.accessKeyId, secretAccessKey: s.secretAccessKey }
  // Path-style, so one public host serves the bucket whatever its name.
  const client = new S3Client({ region: s.region, endpoint: endpoint.origin, forcePathStyle: true, credentials })
  const signer = new SignatureV4({
    service: 's3',
    region: s.region,
    credentials,
    sha256: client.config.sha256,
    uriEscapePath: false,
    applyChecksum: false,
  })
  return {
    // Signed in headers rather than in the address: only this form makes every S3-compatible
    // server check the body against x-amz-content-sha256.
    async signWrite(key, part, { bytes, sha256 }) {
      const signingDate = new Date()
      const path = `/${s.bucket}/${Key(key)}`
      const query: Record<string, string> = part ? { partNumber: String(part.index), uploadId: part.uploadId } : {}
      const signed = await signer.sign(
        {
          method: 'PUT',
          protocol: endpoint.protocol,
          hostname: endpoint.hostname,
          path,
          query,
          headers: { host: endpoint.host, 'content-length': String(bytes), 'x-amz-content-sha256': sha256 },
        },
        { signingDate },
      )
      // The browser sets these two itself.
      const { host: _host, 'content-length': _length, ...headers } = signed.headers
      const search = Object.entries(query)
        .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
        .join('&')
      return {
        url: publicOrigin + path + (search ? `?${search}` : ''),
        headers,
        expiresAt: new Date(signingDate.getTime() + SIGNED_WRITE_SECONDS * 1000),
      }
    },
    async signRead(key, { disposition, mediaType, seconds }) {
      const signingDate = new Date()
      const url = await getSignedUrl(
        client,
        new GetObjectCommand({
          Bucket: s.bucket,
          Key: Key(key),
          ResponseContentDisposition: disposition,
          ResponseContentType: mediaType,
          ResponseCacheControl: 'private, no-store',
        }),
        { expiresIn: seconds, signingDate },
      )
      return {
        url: publicOrigin + url.slice(endpoint.origin.length),
        headers: {},
        expiresAt: new Date(signingDate.getTime() + seconds * 1000),
      }
    },
  }
}

/** The S3-compatible store when DONLOFT_S3_BUCKET is set, otherwise null. */
export function s3FromEnv(env: NodeJS.ProcessEnv = process.env): BlobStore | null {
  if (!env.DONLOFT_S3_BUCKET) return null
  const need = (name: string) => {
    const v = env[name]
    if (!v) throw new Error(`${name} is required when DONLOFT_S3_BUCKET is set`)
    return v
  }
  return s3Store({
    account: env.DONLOFT_S3_ACCOUNT ?? 's3-primary',
    bucket: env.DONLOFT_S3_BUCKET,
    region: env.DONLOFT_S3_REGION ?? 'auto',
    endpoint: env.DONLOFT_S3_ENDPOINT,
    accessKeyId: need('DONLOFT_S3_ACCESS_KEY_ID'),
    secretAccessKey: need('DONLOFT_S3_SECRET_ACCESS_KEY'),
    prefix: env.DONLOFT_S3_PREFIX,
    forcePathStyle: env.DONLOFT_S3_PATH_STYLE === '1',
    publicEndpoint: env.DONLOFT_S3_PUBLIC_ENDPOINT,
    keepDeleted: env.DONLOFT_S3_KEEP_DELETED === '1',
  })
}

const ExtraStores = z.array(
  z
    .object({
      account: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
      bucket: z.string().min(1),
      region: z.string().min(1).default('auto'),
      endpoint: z.url().optional(),
      accessKeyId: z.string().min(1),
      secretAccessKey: z.string().min(1),
      prefix: z.string().optional(),
      forcePathStyle: z.boolean().optional(),
      publicEndpoint: z.url().optional(),
      keepDeleted: z.boolean().optional(),
    })
    .strict(),
)

/** Stores used beside the main one: DONLOFT_EXTRA_STORES, a JSON list. It holds keys, so no message repeats it. */
export function extraStores(env: NodeJS.ProcessEnv = process.env): BlobStore[] {
  if (!env.DONLOFT_EXTRA_STORES?.trim()) return []
  let value: unknown
  try {
    value = JSON.parse(env.DONLOFT_EXTRA_STORES)
  } catch {
    throw new Error('DONLOFT_EXTRA_STORES is not valid JSON')
  }
  const r = ExtraStores.safeParse(value)
  if (!r.success) {
    const at = [...new Set(r.error.issues.map((i) => [...i.path, ...(i.code === 'unrecognized_keys' ? [i.keys.join('/')] : [])].join('.') || 'the list'))].join(', ')
    throw new Error(`DONLOFT_EXTRA_STORES has a missing, unknown or wrong setting at: ${at}`)
  }
  return r.data.map(s3Store)
}

/**
 * The stores the API uses. The main one is an S3-compatible provider when DONLOFT_S3_BUCKET is set,
 * otherwise local disk. Files saved on disk before the provider was set stay readable from there.
 */
export function storeFromEnv(env: NodeJS.ProcessEnv = process.env): BlobStore {
  const disk = diskStore(env.DONLOFT_STORAGE_DIR ?? './.data/objects')
  const s3 = s3FromEnv(env)
  const more = extraStores(env)
  const accounts = [disk, ...(s3 ? [s3] : []), ...more].map((s) => s.account)
  const twice = accounts.find((a, i) => accounts.indexOf(a) !== i)
  if (twice) throw new Error(`Two storage accounts are called ${twice}; each needs its own name`)
  return { ...(s3 ?? disk), ...(more.length ? { more } : {}), ...(s3 ? { older: [disk] } : {}) }
}
