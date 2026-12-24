// The real ClamAV, started by scripts/test-scanner.sh. Not part of `npm test`: it needs Docker.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { deflateRawSync, gzipSync } from 'node:zlib'
import { checkScanner, processScanJobs } from '../src/safety.ts'
import { clamd } from '../src/scanner.ts'
import { setup, type MemoryStore } from './helpers.ts'

const [host, port] = process.env.TEST_SCANNER!.split(':')
const scanner = clamd(host!, Number(port))
const settings = { scanner: { host: host!, port: Number(port) }, scanMaxBytes: 512 * 1024 ** 2 }
// The harmless file every scanner reports as a virus (eicar.org), in two halves so that this one is not.
const EICAR = Buffer.from('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-' + 'ANTIVIRUS-TEST-FILE!$H+H*')

let t: Awaited<ReturnType<typeof setup<MemoryStore>>>
before(async () => {
  t = await setup(settings)
})
after(() => t.close())

/** A real zip with one compressed file in it. */
function zip(name: string, body: Buffer) {
  const packed = deflateRawSync(body)
  const local = Buffer.alloc(30)
  local.write('PK\x03\x04', 0, 'latin1')
  local.writeUInt16LE(20, 4)
  local.writeUInt16LE(8, 8)
  local.writeUInt32LE(crc(body), 14)
  local.writeUInt32LE(packed.length, 18)
  local.writeUInt32LE(body.length, 22)
  local.writeUInt16LE(name.length, 26)
  const central = Buffer.alloc(46)
  central.write('PK\x01\x02', 0, 'latin1')
  central.writeUInt16LE(20, 4)
  local.copy(central, 6, 4, 30)
  const files = Buffer.concat([local, Buffer.from(name), packed])
  const list = Buffer.concat([central, Buffer.from(name)])
  const end = Buffer.alloc(22)
  end.write('PK\x05\x06', 0, 'latin1')
  end.writeUInt16LE(1, 8)
  end.writeUInt16LE(1, 10)
  end.writeUInt32LE(list.length, 12)
  end.writeUInt32LE(files.length, 16)
  return Buffer.concat([files, list, end])
}
function crc(b: Buffer) {
  let c = ~0
  for (const x of b) {
    c ^= x
    for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0)
  }
  return ~c >>> 0
}

async function check(name: string, body: Buffer) {
  const person = 'p' + randomUUID().slice(0, 8)
  const scope = await t.as(person).scope()
  const base = `/v1/scopes/${scope}`
  const sha256 = createHash('sha256').update(body).digest('hex')
  const headers = { 'x-dev-person': person }
  const post = (path: string, payload: object) =>
    t.app.inject({ method: 'POST', url: base + path, headers: { ...headers, 'idempotency-key': randomUUID() }, payload })
  const u = (await post('/uploads', { name, parentId: null, bytes: body.length })).json()
  await t.app.inject({
    method: 'PUT',
    url: `${base}/uploads/${u.id}/parts/1`,
    headers: { ...headers, 'x-part-sha256': sha256, 'content-type': 'application/octet-stream' },
    payload: body,
  })
  const done = (await post(`/uploads/${u.id}/complete`, { parts: [{ index: 1, bytes: body.length, sha256 }] })).json()
  assert.equal(done.stage, 'ready')
  const item = async () => (await t.app.inject({ method: 'GET', url: `${base}/items/${u.fileId}`, headers })).json()
  assert.equal((await item()).safety, 'pending')
  const run = await processScanJobs(t.db, t.store, scanner, settings)
  assert.deepEqual([run.checked, run.down], [1, undefined])
  const e = await item()
  const read = await t.app.inject({ method: 'GET', url: `${base}/items/${u.fileId}/versions/${done.versionId}/content`, headers })
  return [e.safety, e.safetyReason ?? null, read.statusCode]
}

test('an ordinary file passes', async () => assert.deepEqual(await check('a.txt', Buffer.from('Hello')), ['clean', null, 200]))
test('seven megabytes pass', async () => assert.deepEqual(await check('b.bin', Buffer.alloc(7 * 1024 ** 2, 7)), ['clean', null, 200]))
test('a test virus is blocked', async () => assert.deepEqual(await check('c.txt', EICAR), ['blocked', 'malware', 409]))
test('and inside a zip, whatever it is called', async () =>
  assert.deepEqual(await check('holiday.jpg', zip('c.txt', EICAR)), ['blocked', 'malware', 409]))
test('a small archive that opens past the limits is blocked', async () =>
  assert.deepEqual(await check('d.gz', gzipSync(Buffer.alloc(600 * 1024 ** 2))), ['blocked', 'archive_bomb', 409]))

// The image brings a list that may be weeks old, and the container fetches the newest one once it runs.
test('the virus list becomes recent by itself', async () => {
  for (let i = 0; ; i++) {
    try {
      return console.log(await checkScanner(scanner))
    } catch (e) {
      if (i === 40) throw e
      await new Promise((r) => setTimeout(r, 10_000))
    }
  }
})
