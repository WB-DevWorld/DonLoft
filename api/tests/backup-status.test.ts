import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { buildApp } from '../src/app.ts'
import { loadConfig } from '../src/config.ts'
import type { Db } from '../src/db.ts'
import { memoryStore } from '../src/storage.ts'

const dir = await mkdtemp(join(tmpdir(), 'donloft-backups-'))
after(() => rm(dir, { recursive: true, force: true }))
const file = join(dir, 'backups.json')
// No database at all: a watcher must learn about backups while the database is away.
const app = buildApp({ db: {} as Db, config: loadConfig({ DONLOFT_AUTH_MODE: 'dev', DONLOFT_BACKUP_STATUS: file }), store: memoryStore() })
const ask = () => app.inject('/health/backups/ok')
const report = (status: string, minutesAgo: number) =>
  writeFile(file, JSON.stringify({ status, at: new Date(Date.now() - minutesAgo * 60_000).toISOString() }))

test('a watcher gets 200 only while backups are in order', async () => {
  const refused = async (why: string) => {
    const r = await ask()
    assert.deepEqual([r.statusCode, r.json().code], [503, 'backups_failing'], why)
  }
  await refused('before the first report')
  await report('ok', 5)
  const r = await ask()
  assert.deepEqual([r.statusCode, r.json()], [200, { status: 'ok' }])
  assert.equal(r.headers['cache-control'], 'no-store')
  await report('failing', 5)
  await refused('a failed backup')
  await report('ok', 181)
  await refused('a backup container that stopped')
  await writeFile(file, '{"status":"ok"}')
  await refused('a report without a time')
  await writeFile(file, 'null')
  await refused('a report that is empty')
  await writeFile(file, '{"status"')
  await refused('a report cut short')
})
