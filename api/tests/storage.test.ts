import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import { diskStore } from '../src/storage.ts'

const text = async (r: Readable) => {
  const chunks: Buffer[] = []
  for await (const c of r) chunks.push(Buffer.from(c as Uint8Array))
  return Buffer.concat(chunks).toString()
}

test('disk store writes, reads ranges, sizes and removes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'donloft-store-'))
  try {
    const s = diskStore(dir)
    await s.put('content/a/b', Buffer.from('hello world'))
    await s.put('content/a/c', Readable.from([Buffer.from('streamed '), Buffer.from('bytes')]))
    assert.equal(await text(await s.read('content/a/b')), 'hello world')
    assert.equal(await text(await s.read('content/a/b', { start: 6, end: 10 })), 'world')
    assert.equal(await text(await s.read('content/a/c')), 'streamed bytes')
    assert.equal(await s.size('content/a/b'), 11)
    assert.equal(await s.size('content/a/missing'), null)
    await s.remove('content/a/b')
    assert.equal(await s.size('content/a/b'), null)
    assert.deepEqual(await readdir(join(dir, 'content/a')), ['c'], 'no temporary files left behind')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('disk store refuses keys that could leave its folder', async () => {
  const s = diskStore(join(tmpdir(), 'donloft-never-used'))
  for (const key of ['../x', 'a/../../x', '/etc/passwd', 'a//b', 'A/b', ''])
    await assert.rejects(s.put(key, Buffer.from('x')), /Unsafe|escapes/, key)
})
