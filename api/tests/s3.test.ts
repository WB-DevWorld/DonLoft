import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createServer, request } from 'node:http'
import type { AddressInfo } from 'node:net'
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

/** Passes everything on to the storage, but refuses to delete a version, as a key without that right is refused. */
async function withoutDeleteRight() {
  const server = createServer((q, a) => {
    if (q.method === 'DELETE' && /[?&]versionId=/.test(q.url!)) {
      q.resume()
      return a.writeHead(403, { 'content-type': 'application/xml' }).end('<Error><Code>AccessDenied</Code><Message>no</Message></Error>')
    }
    // The first Host stays: the signature covers it.
    const to = request(endpoint + q.url!, { method: q.method, headers: q.headers }, (r) => r.pipe(a.writeHead(r.statusCode!, r.headers)))
    to.on('error', () => a.destroy())
    q.pipe(to)
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() }
}

test('deleted files can be brought back, and the key cannot delete for good', { skip: !endpoint && 'set TEST_S3_ENDPOINT' }, async () => {
  const bucket = `donloft-test-${randomUUID().slice(0, 8)}`
  const creds = { accessKeyId: 'test', secretAccessKey: 'testsecret' }
  const raw = new S3Client({ region: 'us-east-1', endpoint, forcePathStyle: true, credentials: creds })
  await raw.send(new CreateBucketCommand({ Bucket: bucket }))
  await raw.send(new PutBucketVersioningCommand({ Bucket: bucket, VersioningConfiguration: { Status: 'Enabled' } }))
  const proxy = await withoutDeleteRight()
  const settings = { account: 'test', bucket, region: 'us-east-1', forcePathStyle: true, prefix: 'env', ...creds }
  const markers = async () => (await raw.send(new ListObjectVersionsCommand({ Bucket: bucket }))).DeleteMarkers?.length ?? 0
  try {
    await assert.rejects(async () => {
      const plain = s3Store({ ...settings, endpoint: proxy.url })
      await plain.put('content/a/x', Buffer.from('x'))
      await plain.remove('content/a/x')
    }, { name: 'AccessDenied' })

    const s = s3Store({ ...settings, endpoint: proxy.url, keepDeleted: true })
    await s.put('content/a/b', Buffer.from('one'))
    await s.put('content/a/b', Buffer.from('two'))
    await s.put('content/a/bb', Buffer.from('neighbour'))
    await s.remove('content/a/b')
    assert.equal(await s.size('content/a/b'), null)
    await assert.rejects(s.read('content/a/b'))
    await s.remove('content/a/b')
    assert.equal(await markers(), 1, 'deleting twice adds no second marker')
    await assert.rejects(s.destroy!('content/a/b'), { name: 'AccessDenied' })
    assert.equal(await s.bringBack!('content/a/b'), true)
    assert.equal(await text(await s.read('content/a/b')), 'two')
    assert.equal(await s.bringBack!('content/a/never'), false)
    assert.equal(await text(await s.read('content/a/bb')), 'neighbour')
  } finally {
    proxy.close()
  }

  // The commands an operator runs: this key may delete for good, and the check must say so.
  const cli = (command: string, origin: string) =>
    new Promise<{ code: unknown; out: string }>((done) =>
      execFile(process.execPath, ['--import', 'tsx', 'src/storage-cli.ts', command, origin],
        { env: { ...process.env, DONLOFT_S3_BUCKET: bucket, DONLOFT_S3_ENDPOINT: endpoint, DONLOFT_S3_REGION: 'us-east-1', DONLOFT_S3_PATH_STYLE: '1',
          DONLOFT_S3_ACCESS_KEY_ID: 'test', DONLOFT_S3_SECRET_ACCESS_KEY: 'testsecret', DONLOFT_S3_KEEP_DELETED: '1' } },
        (e, out, err) => done({ code: e?.code ?? 0, out: out + err })))
  const checked = await cli('check', 'https://app.example.com')
  assert.equal(checked.code, 1, checked.out)
  assert.match(checked.out, /ok {3}a deleted object can be brought back\nFAIL this key cannot delete anything for good/)
})
