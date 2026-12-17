import { buildApp } from './app.ts'
import { loadConfig } from './config.ts'
import { embedded, migrate, postgres } from './db.ts'
import { removeRetired } from './routes/lifecycle.ts'
import { expireUploads } from './routes/uploads.ts'
import { diskStore } from './storage.ts'

const config = loadConfig()
const url = process.env.DATABASE_URL
// Without DATABASE_URL the API keeps its data in an embedded PostgreSQL under .data/ (trials only).
const db = url ? postgres(url) : await embedded(process.env.DONLOFT_DATA_DIR ?? './.data/pg')
if (process.env.DONLOFT_MIGRATE_ON_START !== '0') await migrate(db)
// Local disk until an S3-compatible provider is configured.
const store = diskStore(process.env.DONLOFT_STORAGE_DIR ?? './.data/objects')
const app = buildApp({ db, config, store }, { logger: true })
const sweep = setInterval(() => {
  expireUploads(db, store).catch((e) => app.log.error(e))
  removeRetired(db, store).catch((e) => app.log.error(e))
}, 60_000)
sweep.unref()
const close = async () => {
  clearInterval(sweep)
  await app.close()
  await db.close()
  process.exit(0)
}
process.on('SIGTERM', close)
process.on('SIGINT', close)
await app.listen({ host: process.env.HOST ?? '0.0.0.0', port: Number(process.env.PORT ?? 8787) })
