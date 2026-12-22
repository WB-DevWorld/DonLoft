import { buildApp } from './app.ts'
import { loadConfig } from './config.ts'
import { embedded, migrate, postgres } from './db.ts'
import { pruneReceipts } from './idempotency.ts'
import { emptyExpiredTrash, removeRetired } from './routes/lifecycle.ts'
import { expireUploads } from './routes/uploads.ts'
import { processMediaJobs, removeOrphanRenditions } from './renditions.ts'
import { s3FromEnv } from './s3.ts'
import { diskStore } from './storage.ts'
import { pruneEvents, relayWebhooks } from './webhooks.ts'

const config = loadConfig()
const url = process.env.DATABASE_URL
// PostgreSQL from DATABASE_URL or the standard PGHOST/PGUSER/PGPASSWORD variables. Without either,
// the API keeps its data in an embedded PostgreSQL under .data/ (trials only).
const db = url || process.env.PGHOST ? postgres(url) : await embedded(process.env.DONLOFT_DATA_DIR ?? './.data/pg')
if (process.env.DONLOFT_MIGRATE_ON_START !== '0') await migrate(db)
// An S3-compatible provider when DONLOFT_S3_BUCKET is set, otherwise local disk. Files saved on
// disk before the provider was set stay readable from there.
const disk = diskStore(process.env.DONLOFT_STORAGE_DIR ?? './.data/objects')
const s3 = s3FromEnv()
const store = s3 ? { ...s3, older: [disk] } : disk
// Sizes are made in this process, one image at a time, right after each upload and on every sweep.
const makeSizes = () => void processMediaJobs(db, store).catch((e) => app.log.error(e))
const app = buildApp({ db, config, store, onMediaQueued: makeSizes }, { logger: true })
const sweep = setInterval(() => {
  expireUploads(db, store).catch((e) => app.log.error(e))
  removeRetired(db, store).catch((e) => app.log.error(e))
  emptyExpiredTrash(db, store, config.trashRetentionDays).catch((e) => app.log.error(e))
  removeOrphanRenditions(db, store).catch((e) => app.log.error(e))
  makeSizes()
  db.query(`DELETE FROM browser_session WHERE expires_at < now() - interval '1 day'`).catch((e) => app.log.error(e))
  db.query(`DELETE FROM auth_attempt WHERE expires_at < now()`).catch((e) => app.log.error(e))
  db.query(`DELETE FROM logout_token_seen WHERE expires_at < now()`).catch((e) => app.log.error(e))
  pruneReceipts(db).catch((e) => app.log.error(e))
  pruneEvents(db).catch((e) => app.log.error(e))
}, 60_000)
sweep.unref()
// Events reach connected apps within a few seconds of the change.
const relay = setInterval(() => {
  relayWebhooks(db, { allowLocal: config.webhooksAllowLocal })
    .then((r) => r.failed && app.log.warn(r, 'webhook deliveries failed'))
    .catch((e) => app.log.error(e))
}, 5_000)
relay.unref()
const close = async () => {
  clearInterval(sweep)
  clearInterval(relay)
  await app.close()
  await db.close()
  process.exit(0)
}
process.on('SIGTERM', close)
process.on('SIGINT', close)
await app.listen({ host: process.env.HOST ?? '0.0.0.0', port: Number(process.env.PORT ?? 8787) })
