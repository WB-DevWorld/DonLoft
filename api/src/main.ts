import { buildApp } from './app.ts'
import { loadConfig } from './config.ts'
import { embedded, migrate, postgres } from './db.ts'

const config = loadConfig()
const url = process.env.DATABASE_URL
// Without DATABASE_URL the API keeps its data in an embedded PostgreSQL under .data/ (trials only).
const db = url ? postgres(url) : await embedded(process.env.DONLOFT_DATA_DIR ?? './.data/pg')
if (process.env.DONLOFT_MIGRATE_ON_START !== '0') await migrate(db)
const app = buildApp({ db, config }, { logger: true })
const close = async () => {
  await app.close()
  await db.close()
  process.exit(0)
}
process.on('SIGTERM', close)
process.on('SIGINT', close)
await app.listen({ host: process.env.HOST ?? '0.0.0.0', port: Number(process.env.PORT ?? 8787) })
