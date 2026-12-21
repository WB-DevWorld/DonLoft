import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectVersionsCommand,
  S3Client,
} from '@aws-sdk/client-s3'
import { Upload } from '@aws-sdk/lib-storage'
import { Readable } from 'node:stream'
import type { BlobStore } from './storage.ts'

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
}

/**
 * S3-compatible object storage. Objects are private: DonLoft streams them through its own
 * gateway and never hands out bucket URLs. Credentials come from the environment only.
 */
export function s3Store(s: S3Settings): BlobStore {
  const client = new S3Client({
    region: s.region,
    ...(s.endpoint ? { endpoint: s.endpoint } : {}),
    forcePathStyle: s.forcePathStyle ?? false,
    credentials: { accessKeyId: s.accessKeyId, secretAccessKey: s.secretAccessKey },
  })
  const prefix = s.prefix ? s.prefix.replace(/\/+$/, '') + '/' : ''
  const Key = (key: string) => {
    if (!/^[a-z0-9][a-z0-9/_.-]{0,500}$/.test(key) || key.includes('..') || key.includes('//'))
      throw new Error(`Unsafe storage key: ${key}`)
    return prefix + key
  }
  return {
    account: s.account,
    adapter: 's3',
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
      const versions: string[] = []
      try {
        let KeyMarker: string | undefined, VersionIdMarker: string | undefined
        do {
          const page = await client.send(
            new ListObjectVersionsCommand({ Bucket: s.bucket, Prefix: k, KeyMarker, VersionIdMarker }),
          )
          for (const v of [...(page.Versions ?? []), ...(page.DeleteMarkers ?? [])])
            if (v.Key === k && v.VersionId) versions.push(v.VersionId)
          ;({ NextKeyMarker: KeyMarker, NextVersionIdMarker: VersionIdMarker } = page)
          if (!page.IsTruncated) break
        } while (KeyMarker)
      } catch (e) {
        const name = (e as { name?: string }).name
        if (name !== 'NotImplemented' && name !== 'MethodNotAllowed') throw e
      }
      if (!versions.length) {
        await client.send(new DeleteObjectCommand({ Bucket: s.bucket, Key: k }))
        return
      }
      for (const VersionId of versions)
        await client.send(new DeleteObjectCommand({ Bucket: s.bucket, Key: k, VersionId }))
    },
  }
}

/** Build the configured store: S3-compatible when DONLOFT_S3_BUCKET is set, otherwise null. */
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
  })
}
