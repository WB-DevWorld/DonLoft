import { closeDueAccounts } from './account.ts'
import { documentsAt } from './documents.ts'
import { buildApp } from './app.ts'
import { applyVersionRules } from './cleanup.ts'
import { loadConfig } from './config.ts'
import { embedded, migrate, postgres } from './db.ts'
import { Meter } from './meter.ts'
import { pruneEmails, relayEmails, smtpSender } from './email.ts'
import { pruneReceipts } from './idempotency.ts'
import { prunePicks } from './routes/picks.ts'
import { recordInventory } from './inventory.ts'
import { pruneExports, runExports } from './moving-out.ts'
import { sealerFor } from './sealed.ts'
import { jobRunner, registerJobs, type Job } from './jobs.ts'
import { prunePages } from './pages.ts'
import { pruneRateLimits } from './ratelimit.ts'
import { removeDamaged, rereadFiles } from './reread.ts'
import { emptyExpiredTrash, removeExpiredFiles, removeRetired } from './routes/lifecycle.ts'
import { pruneReports } from './routes/moderation.ts'
import { expireUploads } from './routes/uploads.ts'
import { followFiles, readDueWords } from './text-index.ts'
import { processMediaJobs, queueDocuments, removeOrphanRenditions } from './renditions.ts'
import { pruneWithdrawals, removeWithdrawnPublic } from './media-addresses.ts'
import { storeFromEnv } from './s3.ts'
import { checkStores } from './store-health.ts'
import { followRules } from './store-moves.ts'
import { checkScanner, processScanJobs, queueUnscanned, releaseWaiting } from './safety.ts'
import { clamd } from './scanner.ts'
import { checkStanding, serviceToken } from './standing.ts'
import { pruneEvents, relayWebhooks } from './webhooks.ts'

const config = loadConfig()
const url = process.env.DATABASE_URL
// PostgreSQL from DATABASE_URL or the standard PGHOST/PGUSER/PGPASSWORD variables. Without either,
// the API keeps its data in an embedded PostgreSQL under .data/ (trials only).
const external = !!(url || process.env.PGHOST)
let onLost: (e: Error) => void = () => {}
const db = external
  ? postgres(url, 10, { statementMs: 120_000, onLost: (e) => onLost(e) })
  : await embedded(process.env.DONLOFT_DATA_DIR ?? './.data/pg')
if (process.env.DONLOFT_MIGRATE_ON_START !== '0') {
  // A migration may take longer than a request.
  const own = external ? postgres(url, 1) : db
  await migrate(own)
  if (own !== db) await own.close()
}
const store = storeFromEnv()
// Work under way outside a request, so that stopping can let it finish before the database closes.
const underWay = new Set<Promise<unknown>>()
const track = (work: Promise<unknown>) => {
  const p = work.catch((e) => app.log.error(e)).finally(() => underWay.delete(p))
  underWay.add(p)
}
// Sizes are made one image at a time, right after each upload and once a minute.
// Documents are opened in a closed service of their own, when there is one (docs/document-previews.md).
const documents = config.documents ? documentsAt(config.documents) : null
const makeSizes = () => {
  track(processMediaJobs(db, store, 100, documents))
  if (config.textSearch) track(readDueWords(db, store, documents))
}
// New files wait for the virus scanner, when there is one, and photos get their sizes once they pass.
const scanner = config.scanner && clamd(config.scanner.host, config.scanner.port)
let scannerDown = false
const checkFiles = () => {
  if (!scanner) return
  track(
    processScanJobs(db, store, scanner, config).then((r) => {
      if (r.checked) makeSizes()
      if (r.blocked) app.log.warn({ blocked: r.blocked }, 'files blocked by the safety check')
      if (r.down && !scannerDown) app.log.error({ reason: r.down }, 'virus scanner away; new files wait')
      scannerDown = !!r.down
    }),
  )
}
const onContentSaved = () => {
  makeSizes()
  checkFiles()
}
const standingToken = config.standing && serviceToken(config.oidc!, config.standing)
const meter = new Meter(db)
const app = buildApp({ db, config, store, meter, onContentSaved }, { logger: true })
onLost = (err) => app.log.warn({ err }, 'a database connection broke; a new one is made when needed')
if (!scanner) app.log.warn('no virus scanner is set up; files are not scanned (DONLOFT_SCANNER)')
// Each of these runs in one copy of the API at a time, most about once a minute (src/jobs.ts).
const minutely = (name: string, run: Job['run']): Job => ({ name, everyMs: 60_000, run })
const jobs = [
  minutely('expire-uploads', () => expireUploads(db, store)),
  minutely('remove-retired-files', () => removeRetired(db, store)),
  minutely('empty-expired-trash', () => emptyExpiredTrash(db, store, config.trashRetentionDays)),
  minutely('remove-expired-app-files', () => removeExpiredFiles(db, store)),
  // Only in workspaces whose owner chose a rule. Bytes go with remove-retired-files.
  { name: 'remove-old-versions', everyMs: 10 * 60_000, run: () => applyVersionRules(db) },
  minutely('remove-orphan-renditions', () => removeOrphanRenditions(db, store)),
  minutely('remove-withdrawn-public-sizes', () => removeWithdrawnPublic(db, store)),
  minutely('prune-media-withdrawals', () => pruneWithdrawals(db)),
  minutely('prune-sessions', () => db.query(`DELETE FROM browser_session WHERE expires_at < now() - interval '1 day'`)),
  minutely('prune-sign-ins', () => db.query(`DELETE FROM auth_attempt WHERE expires_at < now()`)),
  minutely('prune-logout-tokens', () => db.query(`DELETE FROM logout_token_seen WHERE expires_at < now()`)),
  minutely('prune-receipts', () => pruneReceipts(db)),
  minutely('prune-events', () => pruneEvents(db)),
  minutely('prune-picks', () => prunePicks(db)),
  minutely('prune-emails', () => pruneEmails(db)),
  minutely('prune-rate-limits', () => pruneRateLimits(db)),
  { name: 'prune-pages', everyMs: 3600_000, run: () => prunePages(db) },
  // Moves files between stores and keeps second copies, while an operator has that switched on.
  { name: 'follow-storage-rules', everyMs: 10_000, run: () => followRules(db, store) },
  { name: 'check-storage', everyMs: 5 * 60_000, run: () => checkStores(db, store) },
  // With no scanner nothing may be left waiting for one.
  minutely('file-checks', () => (scanner ? queueUnscanned(db, config) : releaseWaiting(db))),
  ...(scanner ? [{ name: 'virus-scanner', everyMs: 600_000, run: () => checkScanner(scanner) }] : []),
  // Documents from before the service, or from while it was away.
  ...(documents ? [minutely('document-pictures', () => queueDocuments(db, documents))] : []),
  // The words in files, for searching. Switched off, none are kept.
  config.textSearch
    ? { name: 'file-words', everyMs: 10 * 60_000, run: () => followFiles(db, documents) }
    : { name: 'file-words', everyMs: 10 * 60_000, run: () => db.query('DELETE FROM content_text') },
  minutely('prune-exports', () => pruneExports(db)),
  // Accounts whose waiting time is over, and accounts a restored backup brought back.
  minutely('close-accounts', () => closeDueAccounts(db, store, config)),
  // Off until DonLoft's service in AccessLobby has its key. Counts only, never who.
  ...(standingToken
    ? [
        {
          name: 'check-standing',
          everyMs: 5 * 60_000,
          run: async () => {
            const r = await checkStanding(db, config, await standingToken())
            if (r.closing || r.undone || r.left || r.links || r.appsOn) app.log.info(r, 'AccessLobby said who closed or left')
          },
        },
      ]
    : []),
  minutely('prune-reports', () => pruneReports(db)),
  // Compares storage with the records and only counts (src/inventory.ts).
  { name: 'storage-report', everyMs: 24 * 3600_000, run: async () => app.log.info({ stores: await recordInventory(db, store) }, 'storage report') },
  // Only what an operator asked for on the Operations page.
  minutely('remove-damaged-copies', () => removeDamaged(db, store)),
  // Reads a sample of the stored files again to notice damage, and serves another copy where there is one (src/reread.ts).
  {
    name: 'read-stored-files',
    everyMs: 24 * 3600_000,
    run: async () => {
      const stores = await rereadFiles(db, store)
      if (stores.some((s) => s.damaged || s.unproven || s.repaired)) app.log.error({ stores }, 'stored files are not what was saved; nothing was deleted')
      else app.log.info({ stores }, 'stored files read again')
    },
  },
]
await registerJobs(db, jobs)
if (!scanner) await db.query(`DELETE FROM scheduled_job WHERE name = 'virus-scanner'`)
if (!documents) await db.query(`DELETE FROM scheduled_job WHERE name = 'document-pictures'`)
if (!standingToken) await db.query(`DELETE FROM scheduled_job WHERE name = 'check-standing'`)
const runner = jobRunner(db, jobs, { onError: (err, job) => app.log.error({ err, job }, 'timed job failed') })
const sweep = setInterval(() => void runner.tick().catch((e) => app.log.error(e)), 5_000)
sweep.unref()
// Every copy makes sizes: this picks up retries and photos whose copy stopped.
const sizes = setInterval(makeSizes, 60_000)
sizes.unref()
// Retries, older files, and files whose copy stopped.
const checks = setInterval(checkFiles, 5_000)
checks.unref()
// Events reach connected apps within a few seconds of the change.
const relay = setInterval(() => {
  track(
    relayWebhooks(db, { allowLocal: config.webhooksAllowLocal }).then((r) => r.failed && app.log.warn(r, 'webhook deliveries failed')),
  )
}, 5_000)
relay.unref()
// Copies to customers' own storage (src/moving-out.ts). Stopping leaves a job to its lease; it goes on after that.
const moveOut = setInterval(() => {
  runExports({ db, store, meter, sealer: sealerFor(config.secretsKey), allowLocal: config.exportsAllowLocal, onError: (err) => app.log.error({ err }, 'copy to a customer failed') })
    .catch((e) => app.log.error(e))
}, 5_000)
moveOut.unref()
// Every copy writes out what it counted itself.
const count = setInterval(() => track(meter.flush()), 10_000)
count.unref()
// Off until an email service is set (docs/ops/email.md). One round at a time in each copy.
let mailing = false
const sendMail = config.email && smtpSender(config.email)
const mail = setInterval(() => {
  if (!sendMail || mailing) return
  mailing = true
  relayEmails(db, sendMail, config.siteUrl, (err) => app.log.warn({ err }, 'email not sent'))
    .catch((e) => app.log.error(e))
    .finally(() => (mailing = false))
}, 5_000)
mail.unref()
const close = async () => {
  clearInterval(sweep)
  clearInterval(sizes)
  clearInterval(checks)
  clearInterval(relay)
  clearInterval(count)
  clearInterval(moveOut)
  clearInterval(mail)
  // Docker ends us by force after ten seconds, and what was counted would be lost. So a long download
  // is cut off a little earlier, and another copy takes over the other work.
  const within = (ms: number, work: Promise<unknown>) => Promise.race([work.catch((e) => app.log.error(e)), new Promise((r) => setTimeout(r, ms))])
  await within(6_000, Promise.all([app.close(), runner.stop().catch((e) => app.log.error(e))]).then(() => Promise.all(underWay)))
  await within(2_000, meter.flush())
  await within(1_000, db.close())
  process.exit(0)
}
process.on('SIGTERM', close)
process.on('SIGINT', close)
await app.listen({ host: process.env.HOST ?? '0.0.0.0', port: Number(process.env.PORT ?? 8787) })
