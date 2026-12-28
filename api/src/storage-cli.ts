// Storage setup and check, run once after the storage settings change (docs/ops/storage.md):
//   node dist/storage-cli.js cors https://staging.donloft.com   let that site's pages reach the bucket
//   node dist/storage-cli.js check https://staging.donloft.com  write, read and delete a test object
//   node dist/storage-cli.js copy                               move files saved on disk to the bucket
//   node dist/storage-cli.js bring-back                         make files current again that were deleted by mistake
//   node dist/storage-cli.js report [--list]                    compare what is stored with DonLoft's records
import { createHash, randomUUID } from 'node:crypto'
import { PutBucketCorsCommand, S3Client } from '@aws-sdk/client-s3'
import { copyToCurrent } from './copy-storage.ts'
import { postgres } from './db.ts'
import { inventoryOf, takeInventory } from './inventory.ts'
import { damagedCopies } from './reread.ts'
import { storeFromEnv } from './s3.ts'
import { allStores, storeOf } from './storage.ts'

const [command, ...origins] = process.argv.slice(2)
const store = storeFromEnv()
if (command !== 'report' && store.adapter !== 's3') throw new Error('Set DONLOFT_S3_BUCKET and its keys first.')
const database = () => {
  if (!process.env.DATABASE_URL && !process.env.PGHOST) throw new Error('Set DATABASE_URL or PGHOST first.')
  return postgres(process.env.DATABASE_URL, 2)
}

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
  if (process.env.DONLOFT_S3_KEEP_DELETED === '1') {
    expect(await store.bringBack!(key), 'a deleted object can be brought back')
    await store.remove(key)
    const refused = await store.destroy!(key).then(() => false, (e: { name?: string }) => e.name === 'AccessDenied' || Promise.reject(e))
    expect(refused, 'this key cannot delete anything for good')
  }
} else if (command === 'copy' && !origins.length) {
  const db = database()
  try {
    const r = await copyToCurrent(db, store, { log: console.log })
    console.log(`Copied and checked ${r.files} files and ${r.sizes} photo sizes (${r.bytes} bytes).`)
    if (r.stopped) console.log('Stopped early: the storage or database kept failing.')
    const { files, sizes, openUploads } = r.left
    if (files || sizes || openUploads) {
      console.log(`Not in the bucket yet: ${files} files, ${sizes} photo sizes, ${openUploads} unfinished uploads. Run this again.`)
      process.exitCode = 1
    } else console.log('Every file is in the bucket.')
  } finally {
    await db.close()
  }
} else if (command === 'bring-back' && !origins.length) {
  const db = database()
  try {
    // One report names at most 1000 missing objects, so go on while that helps.
    let back = 0
    for (;;) {
      const missing: [string, string][] = []
      for (const s of allStores(store))
        if (s.bringBack) await inventoryOf(db, s, (what, key) => what === 'missing' && missing.push([s.account, key]))
      let now = 0
      for (const [account, key] of missing)
        if (await storeOf(store, account).bringBack!(key)) now++
        else console.log(`No earlier copy: ${account} ${key}`)
      back += now
      if (now === missing.length && missing.length < 1000) break
      if (!now) {
        process.exitCode = 1
        break
      }
    }
    console.log(`Brought back: ${back}. Run "report" now: it compares every size.`)
  } finally {
    await db.close()
  }
} else if (command === 'report' && (!origins.length || origins.join() === '--list')) {
  const db = database()
  try {
    for (const r of await takeInventory(db, store, origins.length ? (what, key) => console.log(`${what} ${key}`) : undefined)) {
      console.log(`${r.account}: ${r.objects} objects, ${r.bytes} bytes`)
      console.log(`  without a record: ${r.leftovers} (${r.leftoverBytes} bytes), and ${r.recent} too new to say`)
      console.log(`  earlier copies kept by the provider: ${r.hidden} (${r.hiddenBytes} bytes)`)
      console.log(`  unfinished writes: ${r.unfinished}`)
      console.log(`  records whose object is missing: ${r.missing}, or has another size: ${r.wrongSize}`)
      if (r.missing || r.wrongSize) process.exitCode = 1
    }
    const damaged = await damagedCopies(db)
    console.log(`Copies that did not read back as what was saved: ${damaged.length}`)
    for (const d of damaged) {
      if (origins.length)
        console.log(`  ${d.found} ${d.account_id} ${d.locator}, ${d.others.length ? `also kept on ${d.others.join(', ')}` : 'the only copy'}${d.preferred ? '' : ', not the copy people get'}`)
      process.exitCode = 1
    }
    console.log('Nothing was changed or deleted.')
  } finally {
    await db.close()
  }
} else {
  console.error('Usage: storage-cli cors <site address>... | check <site address> | copy | bring-back | report [--list]')
  process.exitCode = 2
}
