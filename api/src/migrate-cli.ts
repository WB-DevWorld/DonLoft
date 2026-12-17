import { migrate, postgres } from './db.ts'

const url = process.env.DATABASE_URL
if (!url) throw new Error('Set DATABASE_URL')
const db = postgres(url, 1)
const applied = await migrate(db)
console.log(applied.length ? `Applied ${applied.join(', ')}` : 'Database is up to date')
await db.close()
