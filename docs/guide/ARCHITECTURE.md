# How DonLoft is built

**As built, checked against `main` at [`ea4fb4a`](https://github.com/WB-DevWorld/DonLoft/commit/ea4fb4a) on 24 December 2026.** Everything here is VERIFIED in the code named beside it unless a line says otherwise. The design written before the server existed is kept in [05-architecture](../05-architecture.md); where they differ, this page is right. Reasons for the choices are in [technical decisions](../knowledge/TECHNICAL_DECISIONS.md).

## The parts

```mermaid
flowchart LR
  person["Person's browser<br/>static web app (PWA)"]
  visitor["Visitor with a link"]
  app["Another app's server"]
  subgraph host["One server (staging)"]
    caddy["Caddy<br/>site, headers, proxy"]
    api["API<br/>Fastify, Node 24"]
    db[("PostgreSQL 16")]
    disk[("Files on disk")]
    backup["Backup job"]
  end
  lobby["AccessLobby<br/>identity"]
  s3[("S3-compatible bucket<br/>not in use yet")]
  person --> caddy
  visitor --> caddy
  app -->|"/v1/scopes, bearer token"| caddy
  caddy --> api
  api --> db
  api --> disk
  api -.-> s3
  api -->|"who is this, still signed in?"| lobby
  api -->|"signed webhooks"| app
  backup --> db
```

| Part | Where | Job |
| --- | --- | --- |
| Web app | `app/`, `components/`, `lib/` | Static Next.js export. Only public pages are made by the server |
| API | `api/src` | Every rule about who may do what. One process holds requests and timed work |
| Database | `api/migrations` | Records, limits, locks, queues. See [database](DATABASE.md) |
| File storage | `api/src/storage.ts`, `api/src/s3.ts` | Disk today, a bucket when it is configured |
| Proxy | `deploy/staging/Caddyfile`, `deploy/production/Caddyfile` | Serves the site, sends security headers, passes `/v1`, `/auth`, `/health`, `/p` and `/embed` to the API |
| App kit | `kit/` | A TypeScript client for other apps, attached to a GitHub release by hand. See [apps](../31-apps.md) |
| Backups | `deploy/backup` | Nightly database copies and a weekly restore |
| Storage edge | `deploy/storage-edge` | A Cloudflare Worker that hides the provider's address. Not deployed (INFERRED from its empty settings) |
| Media edge | `deploy/media-edge` | A Cloudflare Worker for signed media addresses. [Switched off](../../deploy/media-edge/README.md) |

## Inside the web app

| Layer | Files | Rule |
| --- | --- | --- |
| The first page | `app/(site)/page.tsx`, `components/Entry.tsx`, `lib/opening.ts` | Shows the website (`components/Website.tsx`) by itself. The app is downloaded only for a signed-in person, someone signing in or a visitor with a link. A small script in the page decides this before anything is drawn |
| Pages of the website | `lib/site-pages.ts`, `app/(site)/[...page]/page.tsx`, `app/sitemap.ts` | Each has its own address, title and description, such as `/plans/`. Link to one with `components/To.tsx`. The old `/#plans` still works, and the app itself stays at `/#...` |
| Pages and dialogs | `components/App.tsx`, `components/` | `App.tsx` still holds sign-in, page choice and dialogs (about 2,100 lines). A page or dialog that is not needed to show the file list is brought in with `late()` (`components/Late.tsx`), never with a plain import |
| Open workspace | `lib/useWorkspace.ts` | Files, session, loading, saving, uploads, offline copies. Change files only through `save` or `patch` |
| What the person did | `lib/intents.ts` | Each action has a named command |
| Talking to the server | `lib/remote.ts`, `lib/api.ts` | Turns commands into requests, and answers into the model |
| What the browser keeps | `lib/store.ts`, `lib/blobs.ts` | Settings and offline copies. Never a real file list in local storage |
| Files from the phone's share menu | `scripts/worker.js`, `lib/sharedIn.ts` | The service worker answers `/share` and keeps the files on the device, for a day at most, until the person saves or refuses them. Signing out removes them |
| Links for visitors | `lib/useLinks.ts` | Review links, public pages, galleries, file requests |
| Offline shell | `scripts/build-sw.mjs`, `scripts/worker.js` | The service worker and its list of files |

## Inside the API

`api/src/main.ts` starts everything. `api/src/app.ts` builds the server and registers the files in `api/src/routes`, one per subject. The [OpenAPI document](../06-api.yaml) lists every operation, and `api/tests/contract.test.ts` fails when the two differ.

Every request passes these steps:

1. **Limit by address**, before anything is asked of the database about the person (`api/src/ratelimit.ts`).
2. **Who is it?** A session cookie for people, a bearer token for apps, a link token for visitors (`api/src/auth.ts`, `api/src/apps.ts`).
3. **May they?** `requireRole` checks the workspace. A missing item and a forbidden one both answer 404, so nobody learns that a file exists.
4. **Do it once.** Changes carry an `Idempotency-Key`; a retry gets the first answer (`api/src/idempotency.ts`). `If-Match` stops a change based on an old revision.
5. **Write everything together.** The change, its audit record, its activity line and its event are one transaction.

Apps reach only a closed list of routes. A new route is closed to them until someone adds it there.

### Timed work

Jobs are rows in `scheduled_job`. A copy of the API leases a job, so it runs in one place at a time (`api/src/jobs.ts`; the list is in `api/src/main.ts`).

| Job | Every | Does |
| --- | --- | --- |
| `expire-uploads` | 1 minute | Ends unfinished uploads and gives back their space |
| `remove-retired-files` | 1 minute | Deletes stored bytes no version needs |
| `empty-expired-trash` | 1 minute | Deletes for good what has been in Trash long enough |
| `remove-expired-app-files` | 1 minute | Deletes temporary files apps stored |
| `remove-old-versions` | 10 minutes | Applies a version limit, only where an owner set one |
| `remove-orphan-renditions` | 1 minute | Deletes photo sizes nothing uses |
| `prune-*` (9 jobs) | 1 minute | Sessions, sign-ins, logout tokens, receipts, events, file picks, emails, rate limits, exports |
| `close-accounts` | 1 minute | Closes accounts whose waiting time is over, and deletes what they held ([how](../closing-an-account.md)) |
| `check-standing` | 5 minutes | Asks AccessLobby about people not asked about for an hour: who closed their account there, who left a team. Only when its key is set ([what follows](../closing-an-account.md#when-the-accesslobby-account-ends-first)) |
| `prune-reports` | 1 minute | Removes what reporters wrote, 180 days after a case closes |
| `file-checks` | 1 minute | Queues older files for the virus scanner, or lets waiting ones through when there is none |
| `virus-scanner` | 10 minutes | Checks the scanner itself. Only when one is set |
| `document-pictures` | 1 minute | Documents from before the [document service](../document-previews.md), or from while it was away. Only when there is one |
| `file-words` | 10 minutes | Queues files whose words are missing and deletes those no file needs ([text search](../text-search.md)) |
| `storage-report` | 1 day | Compares storage with the records. Never deletes |
| `read-stored-files` | 1 day | Reads a sample of the stored files again and compares them with what was saved. Serves another copy when that one is good. Never deletes |
| `remove-damaged-copies` | 1 minute | Deletes a damaged copy an operator asked to have deleted, after reading the good one again |

Photo sizes, virus scans, webhooks, emails, usage counts and copies to a customer's storage run on their own short timers in the same process.

## How data moves

### Uploading a file

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  participant D as PostgreSQL
  participant S as Storage
  B->>A: Start upload (name, size)
  A->>D: Reserve the space, or refuse
  loop each part
    B->>A: Part and its SHA-256
    A->>S: Store the part
    A->>D: Part received
  end
  B->>A: Finish (whole file's SHA-256)
  A->>A: Check size, digest and real type
  A->>D: New version, space used, audit, event (one transaction)
  A-->>B: The file
  Note over A,S: With the scanner on, the file waits until it passes
  A->>S: Make photo sizes
```

With a bucket and a public storage address, parts go from the browser to storage directly through signed addresses, and the whole-file digest comes from the uploader. The database marks such files (`content.digest_basis = 'parts'`). Neither is in use on staging.

### Where files are kept

There is one main storage, and there can be more. Operators' rules decide where a new file goes (`api/src/store-rules.ts`). Stored files follow only after an operator starts the move: each copy is read back and compared before it is used, and the old one stays 97 days (`store-moves.ts`). If a storage does not answer, a second copy is read, where a rule asked for one. An entry's ID and links never change. VERIFIED with a stand-in only; staging has one storage, its disk. See the [runbook](../ops/storage.md#several-storages-at-once).

### Signing in

The browser goes to AccessLobby and comes back with a code. The API exchanges it, checks the tokens, asks AccessLobby who the person is and whether they may enter, and sets one cookie. Tokens stay on the server, encrypted with a key made from that cookie. While the person works, the API asks AccessLobby every 30 seconds whether the sign-in still stands. Without an answer it trusts the last one for 90 seconds, then refuses. Every step and refusal is in the [AccessLobby runbook](../ops/accesslobby.md).

### Sharing, and taking it back

| Way | Table | Who opens it | Ends |
| --- | --- | --- | --- |
| Named person | `access_grant` | That person, signed in: to a file, or a folder with everything in it | By date, by hand, or when the file or folder goes to Trash |
| Invitation | `access_invite` | Whoever signs in with it once; one verified address if named | Same |
| Review link | `file_link` (`review`) | Anyone with the address, and the password if set | Same, or at its download limit |
| Public page | `file_link` (`public`) | Anyone | When unpublished or trashed |
| Collection | `collection` | Anyone with the address | When unpublished |
| File request | `file_request` | Anyone may add files, not read them. An unfinished file is continued by whoever holds its upload ID | By date or by hand; files on their way are then dropped |
| Signed picture address | none; key in `media_key` | Whoever has the address | After 5 minutes, or up to an hour if an app signed it; at once when the file is blocked or the key is ended |
| Public picture sizes | `media_public` | Anyone with the address | When unpublished or trashed. A device may keep one for a day |
| Given to an app | `file_handoff` | One app, one version | By date, by hand, in Trash, or when the app is switched off |

Folders and roles are explained in [sharing with people](../33-sharing.md). Anyone can ask for access (`access_request`); asking gives nothing until someone who may share says yes.

Moving a file to Trash ends all of them for good (`api/src/ended.ts`). Every way also refuses a file that is waiting for, or was blocked by, the [safety check](../33-file-safety.md).

In a team, a department has its own members, and their role there replaces the one in the workspace ([departments](../departments.md)). A route that takes an item must ask with `member(actor, need)`, and a list must leave out what `inDepartment` hides.

Identity, money and legal files refuse every way that needs no sign-in, and the others end sooner ([sensitive files](../sensitive-files.md)).

**A new way of sharing must be added there, in `closeSensitive` (`api/src/sensitive.ts`), in `inUse` (`api/src/cleanup.ts`), in the takedown rules (`api/src/takedown.ts`) and in the backup's closing step (`deploy/backup/backup.sh`).** Forgetting one reopens or deletes something silently.

### Telling other apps

A change writes a row in `outbox` in its own transaction. A relay turns it into one delivery per webhook and retries for about three days. Messages can arrive twice or out of order. An app can also read its events as a list, from a saved position. The [webhook contract](../30-webhooks.md) says what a receiver must do.

## Integrations

| With | Direction | Contract | State on 24 December |
| --- | --- | --- | --- |
| AccessLobby, people | DonLoft asks | [Runbook](../ops/accesslobby.md) | Live on staging. HISTORICAL: the owner tried it on 21 December |
| AccessLobby, apps | DonLoft asks | [Apps](../31-apps.md) | Tested against a stand-in only |
| Other apps' storage | They call DonLoft | [Apps](../31-apps.md), [webhooks](../30-webhooks.md) | No real app connected |
| S3-compatible storage | DonLoft writes | [Storage](../ops/storage.md) | Tested against a stand-in only |
| A customer's own bucket | DonLoft writes | [Moving out](../32-moving-out.md) | Tested against a stand-in only |
| SMTP provider | DonLoft sends | [Email](../ops/email.md) | Off |
| ClamAV virus scanner | DonLoft asks | [File safety](../33-file-safety.md) | Off on staging. Tested against the real one in CI |
| Prometheus | Reads `/metrics` | [Monitoring](../ops/monitoring.md) | On staging, behind the password. UNKNOWN whether anything collects it |

## Where it runs

| Place | How it is deployed | Details |
| --- | --- | --- |
| Staging | Each merge to `main`, by Dokploy, on a server shared with other products | [Deploy](../ops/deploy.md), `deploy/dokploy` |
| Production | By hand after nine gates. **Never done** | [Production kit](../ops/production.md) |
| Demo on Cloudflare Workers | From `main` | `wrangler.jsonc`, [deploy](../ops/deploy.md) |

The API can run as [several copies](../ops/copies.md). Staging runs one.

## Limits of this design

- One database holds records, queues, locks and rate limits. It is simple, and it is the single point of failure. When it restarts, the API stays up: it waits a few seconds for connections and single reads, answers 503 `unavailable` with `Retry-After` to the rest, and goes on by itself afterwards (`api/src/db.ts`). A change whose answer was lost is never sent twice by the server.
- The API sends every byte itself until a bucket with a public address is set, so large downloads use its network and memory.
- Only public pages (`/p`, `/embed`, `api/src/pages.ts`) are made by the server. Search engines see nothing else, and those only when the owner lets them.
- The daily ceiling on what links and public pages send (`api/src/traffic.ts`) reads traffic written every ten seconds, so a rush can pass it by that much.
- Measured capacity, and what was not measured, is in the [load report](../ops/load.md).
