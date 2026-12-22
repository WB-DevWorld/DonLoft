// Storage setup and check, run once after the storage settings change (docs/ops/storage.md):
//   node dist/storage-cli.js cors https://staging.donloft.com   let that site's pages reach the bucket
//   node dist/storage-cli.js check https://staging.donloft.com  write, read and delete a test object
import { createHash, randomUUID } from 'node:crypto'
import { PutBucketCorsCommand, S3Client } from '@aws-sdk/client-s3'
import { s3FromEnv } from './s3.ts'

const [command, ...origins] = process.argv.slice(2)
const store = s3FromEnv()
if (!store) throw new Error('Set DONLOFT_S3_BUCKET and its keys first.')

if (command === 'cors' && origins.length) {
  const env = process.env
  const client = new S3Client({
    region: env.DONLOFT_S3_REGION ?? 'auto',
    ...(env.DONLOFT_S3_ENDPOINT ? { endpoint: env.DONLOFT_S3_ENDPOINT } : {}),
    forcePathStyle: true,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    credentials: {
      accessKeyId: env.DONLOFT_S3_ACCESS_KEY_ID!,
      secretAccessKey: env.DONLOFT_S3_SECRET_ACCESS_KEY!,
    },
  })
  await client.send(
    new PutBucketCorsCommand({
      Bucket: env.DONLOFT_S3_BUCKET,
      CORSConfiguration: {
        CORSRules: [
          { AllowedOrigins: origins, AllowedMethods: ['GET', 'PUT'], AllowedHeaders: ['*'], MaxAgeSeconds: 3600 },
        ],
      },
    }),
  )
  console.log(`Pages on ${origins.join(', ')} may now reach the bucket.`)
} else if (command === 'check' && origins.length === 1) {
  const key = `check/${randomUUID()}`
  const body = Buffer.from(`DonLoft storage check ${key}`)
  const expect = (ok: boolean, what: string) => {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`)
    if (!ok) process.exitCode = 1
  }
  const Origin = origins[0]!
  try {
    if (store.direct) {
      const sha256 = createHash('sha256').update(body).digest('hex')
      const w = await store.direct.signWrite(key, null, { bytes: body.length, sha256 })
      const put = (data: Buffer) =>
        fetch(w.url, { method: 'PUT', headers: { ...w.headers, Origin }, body: new Uint8Array(data) })
      expect(!(await put(Buffer.from(body).fill(120))).ok, 'altered bytes are refused')
      const pre = await fetch(w.url, {
        method: 'OPTIONS',
        headers: {
          Origin,
          'Access-Control-Request-Method': 'PUT',
          'Access-Control-Request-Headers': Object.keys(w.headers).sort().join(','),
        },
      })
      expect(pre.ok && !!pre.headers.get('access-control-allow-origin'), `pages on ${Origin} may upload`)
      expect((await put(body)).ok, 'signed upload')
      const r = await store.direct.signRead(key, { disposition: 'attachment', mediaType: 'text/plain', seconds: 60 })
      const got = await fetch(r.url, { headers: { Origin } })
      expect(got.ok && (await got.text()) === body.toString(), 'signed download')
      expect(!!got.headers.get('access-control-allow-origin'), `pages on ${Origin} may download`)
    } else {
      console.log('     no DONLOFT_S3_PUBLIC_ENDPOINT: files go through the API')
      await store.put(key, body)
    }
    expect((await store.size(key)) === body.length, 'the API sees the object')
  } finally {
    await store.remove(key)
  }
  expect((await store.size(key)) === null, 'the object is deleted')
} else {
  console.error('Usage: storage-cli cors <site address>... | check <site address>')
  process.exitCode = 2
}
