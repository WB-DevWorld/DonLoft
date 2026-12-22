import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import {
  CreateBucketCommand,
  ListObjectVersionsCommand,
  PutBucketVersioningCommand,
  S3Client,
} from '@aws-sdk/client-s3'
import { s3FromEnv, s3Store } from '../src/s3.ts'

const text = async (r: Readable) => {
  const chunks: Buffer[] = []
  for await (const c of r) chunks.push(Buffer.from(c as Uint8Array))
  return Buffer.concat(chunks).toString()
}

test('S3 settings come from the environment and fail clearly when incomplete', () => {
  assert.equal(s3FromEnv({}), null)
  assert.throws(() => s3FromEnv({ DONLOFT_S3_BUCKET: 'b' }), /DONLOFT_S3_ACCESS_KEY_ID/)
  const s = s3FromEnv({
    DONLOFT_S3_BUCKET: 'b',
    DONLOFT_S3_ACCESS_KEY_ID: 'id',
    DONLOFT_S3_SECRET_ACCESS_KEY: 'secret',
    DONLOFT_S3_ACCOUNT: 'b2-eu',
  })
  assert.equal(s?.account, 'b2-eu')
  assert.equal(s?.adapter, 's3')
})

// Runs against any S3-compatible server given in TEST_S3_ENDPOINT (CI uses a local one).
const endpoint = process.env.TEST_S3_ENDPOINT
test('S3 store writes, streams, reads ranges, sizes and removes', { skip: !endpoint && 'set TEST_S3_ENDPOINT' }, async () => {
  const bucket = `donloft-test-${randomUUID().slice(0, 8)}`
  const creds = { accessKeyId: 'test', secretAccessKey: 'testsecret' }
  await new S3Client({ region: 'us-east-1', endpoint, forcePathStyle: true, credentials: creds }).send(
    new CreateBucketCommand({ Bucket: bucket }),
  )
  const s = s3Store({ account: 'test', bucket, region: 'us-east-1', endpoint, forcePathStyle: true, prefix: 'env/', ...creds })
  await s.put('content/a/b', Buffer.from('hello world'))
  await s.put('content/a/c', Readable.from([Buffer.from('streamed '), Buffer.from('bytes')]))
  assert.equal(await text(await s.read('content/a/b')), 'hello world')
  assert.equal(await text(await s.read('content/a/b', { start: 6, end: 10 })), 'world')
  assert.equal(await text(await s.read('content/a/c')), 'streamed bytes')
  assert.equal(await s.size('content/a/b'), 11)
  assert.equal(await s.size('content/a/missing'), null)
  await s.remove('content/a/b')
  assert.equal(await s.size('content/a/b'), null)
  await assert.rejects(s.put('../escape', Buffer.from('x')), /Unsafe/)
})

test('removing from a versioned bucket deletes every version, not just the latest', { skip: !endpoint && 'set TEST_S3_ENDPOINT' }, async () => {
  const bucket = `donloft-test-${randomUUID().slice(0, 8)}`
  const creds = { accessKeyId: 'test', secretAccessKey: 'testsecret' }
  const raw = new S3Client({ region: 'us-east-1', endpoint, forcePathStyle: true, credentials: creds })
  await raw.send(new CreateBucketCommand({ Bucket: bucket }))
  await raw.send(new PutBucketVersioningCommand({ Bucket: bucket, VersioningConfiguration: { Status: 'Enabled' } }))
  const s = s3Store({ account: 'test', bucket, region: 'us-east-1', endpoint, forcePathStyle: true, ...creds })
  await s.put('content/a/b', Buffer.from('one'))
  await s.put('content/a/b', Buffer.from('two'))
  await s.put('content/a/bb', Buffer.from('neighbour'))
  await s.remove('content/a/b')
  const left = await raw.send(new ListObjectVersionsCommand({ Bucket: bucket }))
  const keys = [...(left.Versions ?? []), ...(left.DeleteMarkers ?? [])].map((v) => v.Key)
  assert.deepEqual(keys, ['content/a/bb'])
  assert.equal(await s.size('content/a/bb'), 9)
})
