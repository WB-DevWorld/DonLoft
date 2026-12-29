// Makes DonLoft's two private Backblaze B2 buckets and a key for each, ready for production.
// Run it once, by the owner, on their own computer (docs/ops/production-storage.md):
//
//   node deploy/production/storage-setup.mjs https://SITE_HOST
//
// It asks for the ID and the secret of an account key. They are used for this run only: nothing is
// saved. The two new keys are printed once, as lines for Dokploy. They can list, read and write,
// but not delete for good, so whoever takes over the server cannot destroy the files or the backups.
import { randomBytes } from 'node:crypto'
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'

// Days a deleted file can still be brought back. The privacy notice names the same number (app/legal/details.ts).
const KEEP_DELETED_DAYS = 30
// Backups: hidden after 90 days, gone a week later. Old copies of moved files stay exactly as long (docs/ops/storage.md).
const KEEP_BACKUPS_DAYS = 90
// The backups made in the hours between, in a folder of their own (deploy/backup/offsite.sh).
const KEEP_HOURLY_DAYS = 7
const RIGHTS = ['listBuckets', 'listFiles', 'readFiles', 'writeFiles']

const start = process.env.B2_API ?? 'https://api.backblazeb2.com' // another address only in tests

async function call(url, { headers, body } = {}) {
  const r = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: { ...headers, ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(30_000),
  })
  const answer = await r.json().catch(() => ({}))
  if (!r.ok)
    throw new Error(
      `Backblaze refused (${r.status} ${answer.code ?? ''}): ${answer.message ?? 'no reason given'}`,
    )
  return answer
}

/** Asks two questions; what is typed for the second is not shown. */
async function ask() {
  let quiet = false
  const output = new Writable({
    write: (text, _, done) => (quiet || process.stderr.write(text), done()),
  })
  const rl = createInterface({ input: process.stdin, output, terminal: process.stdin.isTTY })
  try {
    const id = (await rl.question('keyID: ')).trim()
    const secret = rl.question('applicationKey (not shown while you paste it): ')
    quiet = true
    return [id, (await secret).trim()]
  } finally {
    rl.close()
    process.stderr.write('\n')
  }
}

async function main(site) {
  if (!site || !/^https:\/\/[a-z0-9.-]+$/.test(site))
    throw new Error('Give the site address, like https://app.example.com')
  const [id, secret] = process.env.B2_KEY_ID
    ? [process.env.B2_KEY_ID, process.env.B2_KEY ?? '']
    : await ask()
  if (!id || !secret) throw new Error('Both the keyID and the applicationKey are needed')

  const account = await call(`${start}/b2api/v4/b2_authorize_account`, {
    headers: { authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}` },
  })
  const { apiUrl, s3ApiUrl, allowed } = account.apiInfo.storageApi
  const lacks = ['writeBuckets', 'writeKeys'].filter((x) => !allowed.capabilities.includes(x))
  if (lacks.length)
    throw new Error(`This key may not ${lacks.join(' or ')}. Use the account's master key.`)
  const region = /^https:\/\/s3\.([a-z0-9-]+)\./.exec(s3ApiUrl)?.[1]
  if (!region) throw new Error(`Unexpected storage address: ${s3ApiUrl}`)
  if (!region.startsWith('eu-') && process.env.ANY_REGION !== '1')
    throw new Error(
      `This account keeps its files in ${region}, not in the European Union. A Backblaze account stays in the region chosen when it was opened. Nothing was made.`,
    )

  const made = []
  const api = (name, body) =>
    call(`${apiUrl}/b2api/v4/${name}`, {
      headers: { authorization: account.authorizationToken },
      body: { accountId: account.accountId, ...body },
    })
  const tail = randomBytes(4).toString('hex') // bucket names are shared by all Backblaze customers
  const make = async (what, lifecycleRules, corsRules) => {
    const bucketName = `donloft-${what}-${tail}`
    const bucket = await api('b2_create_bucket', {
      bucketName,
      bucketType: 'allPrivate',
      defaultServerSideEncryption: { mode: 'SSE-B2', algorithm: 'AES256' },
      lifecycleRules,
      corsRules,
    })
    made.push(`bucket ${bucketName}`)
    const key = await api('b2_create_key', {
      keyName: `${bucketName}-server`,
      capabilities: RIGHTS,
      bucketIds: [bucket.bucketId],
    })
    made.push(`key ${key.keyName}`)
    return { bucketName, id: key.applicationKeyId, secret: key.applicationKey }
  }
  try {
    const files = await make(
      'files',
      [
        {
          fileNamePrefix: '',
          daysFromUploadingToHiding: null,
          daysFromHidingToDeleting: KEEP_DELETED_DAYS,
        },
      ],
      // A key for one bucket cannot change this later, so it is set now, for when browsers reach the storage directly.
      [
        {
          corsRuleName: 'donloft',
          allowedOrigins: [site],
          allowedOperations: ['s3_get', 's3_put'],
          allowedHeaders: ['*'],
          maxAgeSeconds: 3600,
        },
      ],
    )
    const backups = await make(
      'backups',
      [
        ['donloft/', KEEP_BACKUPS_DAYS],
        ['donloft-hourly/', KEEP_HOURLY_DAYS],
      ].map(([fileNamePrefix, days]) => ({
        fileNamePrefix,
        daysFromUploadingToHiding: days,
        daysFromHidingToDeleting: 7,
      })),
      [],
    )
    const lines = (prefix, b) => `${prefix}_S3_BUCKET=${b.bucketName}
${prefix}_S3_ENDPOINT=${s3ApiUrl}
${prefix}_S3_REGION=${region}
${prefix}_S3_ACCESS_KEY_ID=${b.id}
${prefix}_S3_SECRET_ACCESS_KEY=${b.secret}`
    console.error(
      'Done. Paste these lines into Dokploy, Environment, and nowhere else. They are not shown again.\n',
    )
    console.log(
      `${lines('DONLOFT', files)}\nDONLOFT_S3_KEEP_DELETED=1\n${lines('BACKUP', backups)}`,
    )
  } catch (e) {
    if (made.length)
      console.error(
        `Made before it stopped, delete these on Backblaze's website: ${made.join(', ')}`,
      )
    throw e
  }
}

main(process.argv[2]).catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
