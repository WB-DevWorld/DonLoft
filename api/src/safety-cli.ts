// The safety check of stored files, for DonLoft's staff (docs/33-file-safety.md):
//   node dist/safety-cli.js status              the scanner, its virus list and how many files are in each state
//   node dist/safety-cli.js blocked             the newest 100 blocked files, by ID, and why
//   node dist/safety-cli.js rescan              check every stored file again, after new ones; they stay usable meanwhile
//   node dist/safety-cli.js release <content>   let a wrongly blocked file through
import { loadConfig } from './config.ts'
import { postgres } from './db.ts'
import { checkScanner, setSafety } from './safety.ts'
import { clamd } from './scanner.ts'

const [command, id] = process.argv.slice(2)
if (!process.env.DATABASE_URL && !process.env.PGHOST) throw new Error('Set DATABASE_URL or PGHOST first.')
const config = loadConfig()
const db = postgres(process.env.DATABASE_URL, 2)
try {
  if (command === 'status') {
    if (config.scanner)
      await checkScanner(clamd(config.scanner.host, config.scanner.port)).then(
        (v) => console.log(`Scanner: ${v}`),
        (e) => {
          console.log(`Scanner: NOT WORKING. ${(e as Error).message}. New files wait until it does.`)
          process.exitCode = 1
        },
      )
    else console.log('Scanner: none. Files are not scanned (DONLOFT_SCANNER).')
    const r = await db.query<{ safety: string; reason: string | null; files: number }>(
      `SELECT safety, safety_reason AS reason, count(*) AS files FROM content GROUP BY 1, 2 ORDER BY 1, 2`,
    )
    for (const x of r.rows) console.log(`${x.safety}${x.reason ? ` (${x.reason})` : ''}: ${x.files}`)
    const w = await db.query<{ n: number }>(`SELECT count(*) AS n FROM scan_job`)
    console.log(`Waiting for the scanner: ${w.rows[0]!.n}`)
  } else if (command === 'blocked') {
    const r = await db.query<{ id: string; scope_id: string; reason: string; detail: string | null; at: Date }>(
      `SELECT id, scope_id, safety_reason AS reason, safety_detail AS detail, checked_at AS at FROM content
       WHERE safety = 'blocked' ORDER BY checked_at DESC LIMIT 100`,
    )
    for (const x of r.rows) console.log([x.at.toISOString(), x.id, `workspace ${x.scope_id}`, x.reason, x.detail ?? ''].join('  '))
    if (!r.rows.length) console.log('Nothing is blocked.')
  } else if (command === 'rescan') {
    if (!config.scanner) throw new Error('Set DONLOFT_SCANNER first.')
    // What staff let through stays through, and what is waiting or blocked is not touched.
    const r = await db.query(
      `INSERT INTO scan_job (scope_id, content_id, priority)
       SELECT c.scope_id, c.id, 1 FROM content c
       WHERE c.safety IN ('unscanned', 'clean', 'skipped') AND c.safety_reason IS DISTINCT FROM 'released'
         AND c.byte_length BETWEEN 1 AND $1
         AND EXISTS (SELECT 1 FROM placement p WHERE p.scope_id = c.scope_id AND p.content_id = c.id AND p.preferred AND p.status = 'verified')
       ON CONFLICT DO NOTHING`,
      [config.scanMaxBytes],
    )
    console.log(`${r.rowCount} files will be checked again.`)
  } else if (command === 'release' && id && /^[0-9a-f-]{36}$/i.test(id)) {
    const c = await db.query<{ scope_id: string }>(`SELECT scope_id FROM content WHERE id = $1 AND safety = 'blocked'`, [id])
    if (!c.rows[0]) throw new Error('No blocked file has that ID.')
    await db.tx((q) => setSafety(q, c.rows[0]!.scope_id, id, () => ({ safety: 'clean', reason: 'released' }), 'staff'))
    console.log('The file can be opened and shared again.')
  } else {
    console.error('Usage: safety-cli.js status | blocked | rescan | release <content ID>')
    process.exitCode = 1
  }
} finally {
  await db.close()
}
