// The script that makes the production buckets and keys, against a stand-in for Backblaze's API.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'

type Body = Record<string, unknown>
async function run(
  how: { region?: string; capabilities?: string[]; fail?: string; site?: string } = {},
) {
  const asked: { name: string; body: Body }[] = []
  let url = ''
  const server = createServer((q, a) => {
    let text = ''
    q.on('data', (d) => (text += d)).on('end', () => {
      const name = q.url!.split('/').at(-1)!
      const body = text ? (JSON.parse(text) as Body) : {}
      asked.push({ name, body })
      const say = (status: number, value: object) =>
        a.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value))
      if (name === 'b2_authorize_account') {
        const right = `Basic ${Buffer.from('id:master-secret').toString('base64')}`
        if (q.headers.authorization !== right)
          return say(401, { code: 'unauthorized', message: 'no' })
        return say(200, {
          accountId: 'acc',
          authorizationToken: 'token',
          apiInfo: {
            storageApi: {
              apiUrl: url,
              s3ApiUrl: `https://s3.${how.region ?? 'eu-central-003'}.backblazeb2.com`,
              allowed: { capabilities: how.capabilities ?? ['writeBuckets', 'writeKeys'] },
            },
          },
        })
      }
      if (q.headers.authorization !== 'token')
        return say(401, { code: 'bad_auth_token', message: '' })
      if (asked.length > 3 && name === how.fail)
        return say(403, { code: 'cap_exceeded', message: 'no more' })
      if (name === 'b2_create_bucket') return say(200, { bucketId: `id-of-${body.bucketName}` })
      say(200, {
        keyName: body.keyName,
        applicationKeyId: `K-${body.keyName}`,
        applicationKey: `S-${body.keyName}`,
      })
    })
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const r = await new Promise<{ code: unknown; out: string; err: string }>((done) =>
    execFile(
      process.execPath,
      ['deploy/production/storage-setup.mjs', how.site ?? 'https://app.example.com'],
      { env: { ...process.env, B2_API: url, B2_KEY_ID: 'id', B2_KEY: 'master-secret' } },
      (e, out, err) => done({ code: e?.code ?? 0, out, err }),
    ),
  )
  server.close()
  assert.ok(!(r.out + r.err).includes('master-secret'), 'the account key is never repeated')
  return { ...r, asked }
}

test('it makes two private buckets, each with a key that cannot delete for good', async () => {
  const { code, out, err, asked } = await run()
  assert.equal(code, 0, err)
  const made = (name: string) => asked.filter((x) => x.name === name).map((x) => x.body)
  const [files, backups] = made('b2_create_bucket')
  for (const b of [files!, backups!]) {
    assert.equal(b.bucketType, 'allPrivate')
    assert.deepEqual(b.defaultServerSideEncryption, { mode: 'SSE-B2', algorithm: 'AES256' })
  }
  const rule = (b: Body) => (b.lifecycleRules as Body[])[0]!
  // null: a file that nobody deleted stays for ever.
  assert.equal(rule(files!).daysFromUploadingToHiding, null)
  assert.equal(rule(files!).daysFromHidingToDeleting, 30)
  // One backup a day for 90 days, those of the hours between for 7. Neither folder begins with the other's name.
  assert.deepEqual(backups!.lifecycleRules, [
    {
      fileNamePrefix: 'donloft/',
      daysFromUploadingToHiding: 90,
      daysFromHidingToDeleting: 7,
    },
    {
      fileNamePrefix: 'donloft-hourly/',
      daysFromUploadingToHiding: 7,
      daysFromHidingToDeleting: 7,
    },
  ])
  for (const [i, key] of made('b2_create_key').entries()) {
    assert.deepEqual(key.capabilities, ['listBuckets', 'listFiles', 'readFiles', 'writeFiles'])
    assert.deepEqual(key.bucketIds, [`id-of-${[files, backups][i]!.bucketName}`])
  }
  const env = Object.fromEntries(
    out
      .trim()
      .split('\n')
      .map((l) => l.split('=')),
  ) as Body
  assert.equal(env.DONLOFT_S3_BUCKET, files!.bucketName)
  assert.equal(env.BACKUP_S3_BUCKET, backups!.bucketName)
  assert.equal(env.DONLOFT_S3_REGION, 'eu-central-003')
  assert.equal(env.DONLOFT_S3_KEEP_DELETED, '1')
  assert.equal(Object.keys(env).length, 11)
})

test('it stops before making anything when the account or the key does not fit', async () => {
  for (const [how, why] of [
    [{ region: 'us-west-004' }, /not in the European Union/],
    [{ capabilities: ['writeBuckets'] }, /may not writeKeys/],
    [{ site: 'app.example.com' }, /site address/],
  ] as const) {
    const r = await run({
      ...how,
      capabilities: 'capabilities' in how ? [...how.capabilities] : undefined,
    })
    assert.equal(r.code, 1)
    assert.match(r.err, why)
    assert.ok(r.asked.length < 2)
  }
})

test('when it stops half way it names what was made', async () => {
  const r = await run({ fail: 'b2_create_bucket' })
  assert.equal(r.code, 1)
  assert.match(r.err, /delete these.*bucket donloft-files-\w+, key donloft-files-\w+-server\n/)
  assert.equal(r.out, '')
})
