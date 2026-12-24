// Closing an account for somebody who cannot sign in (docs/closing-an-account.md), for DonLoft's staff.
// Make sure first that the request really comes from that person.
//   node dist/account-cli.js show <person>    what the account holds, and whether it is closing
//   node dist/account-cli.js close <person>   start the waiting time, as the person's own button does
//   node dist/account-cli.js keep <person>    stop it
// <person> is the DonLoft ID that Support and Records show.
import { describeAccount, keepAccount, startClosing } from './account.ts'
import { loadConfig } from './config.ts'
import { postgres } from './db.ts'

const [command, id] = process.argv.slice(2)
if (!process.env.DATABASE_URL && !process.env.PGHOST) throw new Error('Set DATABASE_URL or PGHOST first.')
const config = loadConfig()
const days = config.accountClosingDays
const db = postgres(process.env.DATABASE_URL, 2)
try {
  if (!['show', 'close', 'keep'].includes(command ?? '') || !id || !/^[0-9a-f-]{36}$/i.test(id)) {
    console.error('Usage: account-cli.js show | close | keep <person ID>')
    process.exitCode = 1
  } else {
    const p = await db.query(`SELECT 1 FROM principal WHERE id = $1 AND kind = 'person' AND status = 'active'`, [id])
    if (!p.rowCount) throw new Error('No open account has that ID.')
    if (command === 'close') await db.tx((q) => startClosing(q, config, id, { actorId: null }))
    if (command === 'keep') await db.tx((q) => keepAccount(q, id, { actorId: null }))
    console.log(JSON.stringify(await describeAccount(db, id, days), null, 2))
  }
} finally {
  await db.close()
}
