# DonLoft release and recovery playbook

> **HISTORICAL: a plan from before staging existed.** What to do today is in [deploy](ops/deploy.md), [production](ops/production.md) and [incidents and recovery](ops/incidents.md).

**14 December 2026 • preview deployment and proposed production plan**

The two environments have different acceptance criteria. A working browser preview is the decision point for the interface. Connecting any real account, provider, customer data or paid infrastructure is a separate project stage.

## Run the review build

Use a clean checkout, Node.js 24 and the checked-in npm lockfile. Run from the repository root.

```sh
npm ci
npm run check
npm test
npm run build
node tests/export.mjs
python3 -m http.server 4173 --bind 127.0.0.1 --directory out
```

Open [the local preview](http://127.0.0.1:4173/). For UI development use `npm run local`. Evaluate offline behavior against the built export. The service worker and its static asset list are generated after the Next.js export. A development server does not prove installation behavior.

Use a dedicated private origin at the domain root, HTTPS and access restricted to reviewers. Deploy the complete `out/` directory atomically. Do not upload source, environment files, developer caches or browser data. Serve JavaScript, the manifest and service worker with their proper MIME types. Revalidate the HTML and service worker on every check. Use long immutable caches only for content-hashed assets. Preserve the preceding artifact and matching source revision. In case of an issue, switch the entire release back and verify from both an existing tab and a clean profile.

### Reviewer checks

1. Start with a clean browser profile. Confirm the local demo warning. Use a disposable, uniquely named fixture.
2. Upload the fixture, reload, download it and compare the original and downloaded SHA-256 digests. A local pass tests file fidelity in that browser only.
3. Check a very long name at 320, 390, 768 and 1440 CSS pixels. Open the item details to read the full name. Open sort, check the current direction and change it without horizontal scrolling.
4. Create a folder, move the fixture, rename it, star it, add a new version, recover an earlier version and compare its bytes. Trash and restore the file. Confirm another workspace cannot accidentally receive the change.
5. Create a local review link, inspect it and revoke it. Verify the old link is unavailable. Publish and withdraw an example without sending it to any recipient. Inspect the app handoff for the intended version and destination.
6. Allow the shell installation to finish. Pin a sample, turn off networking, reopen the app and inspect it. Reconnect and check continuity. Also test denied browser storage and a missing local blob. Record exactly what survives. A local pin cannot prove cloud synchronization.
7. Use a keyboard through search, sort, row actions, preview and dialogs. Check focus return, visible selection, Escape, screen-reader names and reduced motion. Check the installed layout on actual target devices before claiming support.
8. Remove the disposable profile when finished. Download anything important before clearing site data. Clearing an origin can erase local work.

For a byte comparison on a system with Node.js, substitute the two actual local filenames.

```sh
node --input-type=module - original.bin downloaded.bin <<'JS'
import { createReadStream } from 'node:fs'
import { createHash } from 'node:crypto'
const hashes = []
for (const path of process.argv.slice(2)) {
  const hash = createHash('sha256')
  for await (const bytes of createReadStream(path)) hash.update(bytes)
  hashes.push(hash.digest('hex'))
}
console.log(hashes)
if (hashes.length !== 2 || hashes[0] !== hashes[1]) process.exitCode = 1
JS
```

## After product approval

| Release stage | Deliverable | Evidence needed to advance |
|---|---|---|
| Contracts | Confirm AccessLobby first-party registration, intended audiences, storage scope mapping, API schemas and data classes | Accepted interface tests, mapped responsibility for each denial, reviewed export and retention policy |
| Local integration | API, database, isolated worker, gateway, fake provider plus a second adapter fixture | Duplicate request, lease expiry, tenant isolation, missing object and checksum failure tests |
| Restricted staging | Separate test principal, private storage account, dedicated prefixes, scanner, telemetry and independent backup path | Successful clean restore and failed-auth tests with synthetic files |
| Limited pilot | One approved business workflow with real counterpart and explicit consent | Revocation, export, event reconciliation, latency and billing evidence |
| General release | Documented production controls and support rotation | Owner signs off on privacy, pricing, recovery, operational coverage and rollout limits |

Use separate issuers or registrations, sessions, database roles, key stores, object accounts, hostnames and browser storage across test and production. Configure the issuer, client ID, callback origins, database URL, job limits, private account references, scan policy, maximum file and scope sizes, permitted regions, audit destination and feature switches per environment. Supply actual credentials through a managed secret store and short-lived service identity. Never put them in `NEXT_PUBLIC_*`, the repository, error payloads or transfer URLs.

### Staged deployment

1. Run the contract validator, TypeScript checks, integration suite, migration rehearsal and security review against disposable infrastructure. Test the upgrade from the previous schema and its rollback-compatible client. Record Git commit, artifact digest and migration ID.
2. Apply additive changes first under a migration lock. Roll out readers that tolerate both shapes. Backfill in bounded, restartable batches and reconcile counts. Enable writers behind a switch. Keep old columns until the rollback window closes.
3. Deploy the API and gateway, workers, then the frontend to a small admitted group. Keep partner handoff, publication, exports and each provider independently switchable. Verify a complete lifecycle before expanding traffic.
4. On a release fault, disable affected writes, drain work safely and revert to compatible artifacts. Preserve the outbox and transfer sessions. Avoid reversing a schema change that would discard data. Reconcile in-flight operations before resuming.
5. Record release evidence, outstanding failures, ownership and the tested recovery point. Keep a change log for external contract versions.

### Launch tests that should stop a deployment

| Test | Pass condition |
|---|---|
| Identity and scope | Suspended users, stale sessions, revoked clients and cross-workspace requests retrieve no metadata, bytes, thumbnails or counts |
| Capacity | Ten concurrent 5 GB reservations with a 10 GB allowance accept at most two. Expiry restores capacity exactly once |
| Transfer | Interruption, retry, out-of-order parts, missing parts, zero-byte files, concurrent replacement and duplicate completion all produce an explicit result. No silent overwrite |
| Safety | Invalid type, malware test fixtures, oversized expansion and scanner outage leave content inaccessible. Isolated workers cannot reach unrelated services |
| Delivery | Authorized ranges match the correct version. After revoke, a new request, including a range request against a warm cache, is denied |
| Lifecycle | No early purge under retention. Restoring an old snapshot cannot revive withdrawn grants. Retained versions remain retrievable |
| Independence | A verified adapter switch and rollback preserve IDs, usage and permissions. No origin details escape in responses |
| Exit | An independent reader reconstructs a folder tree and all requested versions from the manifest. Every reported successful byte count and digest matches |
| Recovery | An isolated database and object restore passes both positive and negative access tests. Measured recovery meets owner-approved objectives |

### Provider qualification

Use the same synthetic corpus, gateway and compute region for all candidates. Exercise representative tiny documents, 10 MB images and a multipart video. In Accra and Lagos test fixed and mobile paths, peak and quiet periods, interrupted uploads, cold reads, warmed renditions, random ranges and complete exports. Record sample counts and network conditions alongside median and p95 time to first byte, throughput, resumption success, retries and failures. Distinguish viewer bytes from billable origin reads, processing, recovery and transfer destinations. Reconcile a test invoice and written terms before choosing a provider. No provider selection or performance claim follows from the browser preview.

## Monitoring and recovery

Track API errors and latency by route, authorization denials, active reservations, retries, transfer completion, integrity mismatches, scan and outbox age, placement health, unconfirmed deletes, publication purge lag, export omissions, reconciled usage and the age of verified backups. Use low-cardinality metric labels and restricted logs with request and job IDs. Exclude file contents, sensitive names, tokens, cookies and customer credentials.

| Trigger | Immediate action | Evidence before recovery |
|---|---|---|
| Suspected cross-scope access | Disable the route, deny affected grants, preserve audit evidence and involve security | Scope-specific regression test and impact review |
| Hash mismatch | Quarantine the placement and block reads. Verify another copy independently | Confirmed good digest and documented affected versions |
| Provider outage | Pause new placements there. Serve a verified eligible replica or return a retryable error | Health checks, reconciliation and a controlled read test |
| Scanner or worker backlog | Apply backpressure, preserve leases and keep unverified files inaccessible | Oldest job age returns to the agreed budget, no missing commits |
| Failed revoke or purge | Block delivery at the authorization gate. Disable affected caching if necessary | Denied replay and cache invalidation receipt |
| Backup too old or restore failure | Escalate to the recovery owner and pause rollout | Fresh backup plus successful isolated restore |

### Independent recovery drill

Agree on maximum data loss and downtime by data class before the pilot. Record the tolerated recovery point and recovery time in the release ticket. A suggested initial **test target** for the pilot is 15 minutes for the database and four hours for service restoration. Report object-copy lag separately. Never promise a 15-minute file recovery point if the independent byte copy takes longer.

1. Maintain encrypted PostgreSQL base backups and archive write-ahead logs to separately controlled storage. Keep a versioned, independently accessible copy of irreplaceable originals and the inventory identifying their versions and SHA-256 values. Exercise retrieval of keys and configuration separately.
2. Restore into an isolated network with jobs, outgoing messages, purge and public delivery disabled. Recover the database to the selected point. Inventory all requested content versions and restore or reattach independently verified objects.
3. Reapply newer revocations, suspensions, deletion tombstones and holds from an independently protected journal. If the journal cannot establish current authority, keep that access closed. Reconcile reservations, missing versions and uncertain writes.
4. Compare counts and hashes, verify a sample of folder paths and grants, then run the critical deny tests. Use a second operator to approve resumption of writes and outbound jobs. Record achieved times, gaps and follow-up actions.
5. Repeat before release, after major infrastructure changes and on a documented schedule. Treat replication, versioning and retention as separate protections. None independently proves restore capability.

Reference material includes [PostgreSQL continuous archiving and point-in-time recovery](https://www.postgresql.org/docs/current/continuous-archiving.html), [OpenAPI 3.1](https://spec.openapis.org/oas/v3.1.0.html) and the [architecture decision notes](05-architecture.md).
