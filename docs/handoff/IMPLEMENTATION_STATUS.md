# Implementation status

**24 December 2026 · web app 0.3.3 · API 0.4.0**

## On the real server (API and connected web app)

| Area | Where | State |
| --- | --- | --- |
| Sign-in | `api/src/oidc.ts`, `api/src/accesslobby.ts`, [runbook](../ops/accesslobby.md) | AccessLobby OIDC (server-side session, PKCE, back-channel logout, session receipts in `api/src/receipts.ts`). The `donloft-staging` client is active. Dev sign-in for tests only. |
| Files, folders, uploads, versions | `api/src/routes/items.ts`, `uploads.ts`, `versions.ts` | Resumable uploads with SHA-256 checks, version history and restore, quota reserve and commit. |
| About this version | `api/src/about.ts`, `lib/about.ts`, `components/About.tsx` | The owner's source, credit, licence, description and transcript for one version, with a "Made with AI" note. Shown on links, public pages, galleries and shared files, and kept in the export. |
| Trash | `api/src/routes/lifecycle.ts` | Emptied automatically after 30 days, or after the days in the workspace's plan. Moving to Trash ends all sharing for good; a restore is private, and lists what was shared so it can be shared again (`api/src/ended.ts`, `components/EndedSharing.tsx`). |
| Clean-up | `api/src/cleanup.ts`, `api/src/routes/cleanup.ts`, `components/CleanUp.tsx`, [guide](../32-keeping-files.md) | An owner can delete a file's earlier versions, or set a limit on them after seeing what it removes. Off by default. Apps can store temporary files in their own storage. |
| Sharing | `api/src/routes/sharing.ts`, `invites.ts`, `links.ts`, `shared.ts`, `components/SharedFolder.tsx`, [guide](../33-sharing.md) | Files and folders for named people who can view, download or edit, as one version or always the latest, invitations for one verified email or for anyone with the link, public pages, and several review links per file, each with an optional password and download limit (`linkpass.ts`). A withdrawal waits for each browser that opened the file to confirm. |
| Client approval | `api/src/routes/answers.ts`, `components/LinkAnswer.tsx`, [guide](../client-approval.md) | A review link can ask whoever opens it to approve the version they see or to ask for changes, without an account. Tied to that version and its checksum. A link with several files can ask the same, through the API only so far. The owner is not emailed about an answer yet. |
| Client pages | `api/src/client-pages.ts`, `api/src/routes/client-pages.ts`, `components/ClientPages.tsx`, `components/ClientPage.tsx`, [guide](../client-pages.md) | One page for a client with what was sent and what is asked, the sender's name and logo, an optional password and an end date. Nothing from departments. The client gets no email. |
| Receipts | `api/src/sent-receipts.ts`, `components/Receipt.tsx`, [guide](../receipts.md) | For each link: when it was sent, opened, downloaded, answered and ended, and the exact files. Never who. Can be printed. |
| Deliveries | `api/src/deliveries.ts`, `api/src/routes/deliveries.ts`, `api/src/zip.ts`, `components/Delivery.tsx`, `components/Send.tsx`, [guide](../35-deliveries.md) | Up to 200 files or a folder in one link without an account, exact versions, ZIP download, password, download limit and end date. |
| Public pages | `api/src/pages.ts`, `api/src/routes/pages.ts`, `api/src/traffic.ts`, `components/PageSettings.tsx` | A plain page at `/p/{token}` for a published file or gallery, with the owner's title, description and picture text. Search engines and other websites (`/embed/{token}`) are off until the owner turns them on. Owners see opens per day, never who. Links and pages of one workspace stop for the day at the limit set in Operations (`DONLOFT_PUBLIC_DAILY_BYTES` until then). |
| Identity, money and legal files | `api/src/sensitive.ts`, `components/SensitiveDialog.tsx`, [guide](../sensitive-files.md) | Marked by hand, on a file or folder. No links or public pages, named people only and for 30 days at most, a note of each opening. |
| Departments in a team | `api/src/departments.ts`, `components/DepartmentDialog.tsx`, [guide](../departments.md) | A folder at the top of the workspace with its own members and roles. Hidden from the rest of the team. |
| Team workspaces | `api/src/teams.ts`, `api/src/routes/teams.ts`, `components/Team.tsx` | Owned by an AccessLobby organization. New members wait for a manager; only managers share outside, delete forever, export or set webhooks. When someone leaves, a manager hands what they looked after to another member. Tested with test sign-in; no real person has chosen an organization yet. |
| Email | `api/src/email.ts`, [runbook](../ops/email.md) | Invitations, file-request notices and the two messages about closing an account, over any SMTP service. Off until a provider is set; not yet tried with a real one. |
| Several storages | `api/src/store-rules.ts`, `store-moves.ts`, `store-health.ts`, `components/StorageRules.tsx`, [runbook](../ops/storage.md) | Operators choose by rule where files are kept, move stored files without changing IDs or links, keep second copies that answer when a storage fails, and see each one's health. Tested with an S3 stand-in; staging has one storage, its disk. |
| Copy to the owner's own storage | `api/src/moving-out.ts`, `api/src/target.ts`, `components/MoveOut.tsx`, [guide](../32-moving-out.md) | An owner copies the whole workspace, or chosen kinds of files, to their own S3-compatible bucket, with checksums, manifests and a report. Tested with an S3 stand-in; no real provider tried yet. |
| Closing an account | `api/src/account.ts`, `api/src/routes/account.ts`, `components/CloseAccount.tsx`, [guide](../closing-an-account.md) | A person closes their account in Settings, with 30 days to change their mind. Then their files, names and access are deleted; team files and evidence stay. A restored backup does not bring it back. Two emails about it, once email is on. DonLoft can also ask AccessLobby whose account there closed or who left a team (`api/src/standing.ts`); off until its key is set, never tried on staging. |
| Collections, file requests, comments, activity | `api/src/routes/collections.ts`, `comments.ts`, `api/src/activity.ts` | Working end to end. |
| What waits for a person | `api/src/routes/waiting.ts`, `lib/useWorkspace.ts`, `components/WaitingList.tsx` | Home lists new files from file requests, comments without an answer, clients' approvals and wishes, requests for access and people to let in, from every workspace. An open page asks for news when it is used, at most twice a minute, and reads the workspace again only when something changed. Nothing is pushed to the browser and no email is sent for it. |
| Usage, plan limits, costs | `api/src/meter.ts`, `usage.ts`, `routes/operator.ts`, [guide](../31-usage-and-plans.md) | Measured storage and downloads per workspace, plan limits, recorded bills. Operations, Costs and Profit (`components/Operator.tsx`) are for named operators only. No prices, payments or income. |
| Webhooks | `api/src/webhooks.ts`, `api/src/routes/webhooks.ts`, [contract](../30-webhooks.md) | Signed change messages with retries, set by the owner under Settings, Webhooks (`components/Webhooks.tsx`). No app connected yet. |
| Connected apps | `api/src/apps.ts`, `api/src/routes/apps.ts`, `components/Developers.tsx`, [guide](../31-apps.md) | Apps sign in with AccessLobby and get storage of their own, managed on the Developers page. An app that serves several shops can give each one separate storage inside its own ([spaces](../31-apps.md#keep-shops-or-customers-apart)). Tested against a stand-in for AccessLobby; no real app has connected yet. |
| Files given to apps | `api/src/routes/handoffs.ts`, `components/AppsPage.tsx`, [guide](../31-apps.md#files-people-give-to-the-app) | A person lets a connected app download one version until a date, sees whether it did, and can stop it. Tested against a stand-in for AccessLobby; no real app has used it. |
| Files that must be kept | `api/src/holds.ts`, `api/src/routes/holds.ts`, [guide](../32-evidence.md) | A connected app or an operator can keep a file, with its versions, from being deleted for good: until a date, or until the hold is ended. The database refuses too. No lock at the storage provider. No real app has used it. |
| File safety | `api/src/filetype.ts`, `api/src/safety.ts`, `deploy/scanner.yml`, [guide](../33-file-safety.md) | A file's real type is read from its bytes; programs under another name and archive bombs are refused. With the ClamAV scanner on, new files wait until they pass. **The scanner is off on staging**, because the server's free memory is not known. |
| Photo sizes | `api/src/renditions.ts` | WebP sizes made in the API process; private, never cached. |
| Pictures of documents | `deploy/documents`, `api/src/documents.ts`, [guide](../document-previews.md) | The first page of Office files and PDFs in lists, previews and view-only shares, drawn in a closed container. **Off until switched on**; needs up to 1.5 GB of memory. Not tried on staging. |
| Search inside files | `api/src/text-index.ts`, `api/src/words.ts`, [guide](../text-search.md) | Words in text, Office and PDF files, with the same permissions as the list. Not tried on staging. |
| Offline copies | `lib/remote.ts`, `lib/blobs.ts` | A person's own pinned files (never files shared with them) and a read-only file list on the device; wiped on sign-out. |
| Storage | `api/src/s3.ts`, `deploy/storage-edge`, [runbook](../ops/storage.md) | Disk on staging. With a bucket, parts go into the final object without read-back; with a storage address too, files skip the API. Tested on a local S3 server, waiting for the B2 keys and the address. |
| Limits and backups | `api/src/ratelimit.ts`, `deploy/backup` | Per-person and per-address limits; nightly database dumps on the same host (stored files are not yet backed up). A restore keeps access withdrawn since the backup closed, also when the database was lost (a record every five minutes). A sample of the stored files is read again every day to notice damage, and a good second copy takes over from a damaged one (`api/src/reread.ts`). A daily report compares storage with the records (`api/src/inventory.ts`); it deletes nothing. [Load test](../ops/load.md) of 24 December. |
| Staging | `deploy/dokploy`, [deploy runbook](../ops/deploy.md) | Live at staging.donloft.com behind a password gate, deployed by Dokploy from `main`. |

## Still demo simulations

The demo build, without an API, still simulates everything, including the CETECH team and the Operations, Costs and Profit pages. The simulations run on browser data in `components/`.

## Not built yet

Payments and prices, a live S3/B2 bucket, media delivery for video, sound and documents, and production. Copies of the database backups off the server and the hourly production check are built and wait for their bucket and address ([production](../ops/production.md)).

## Demo areas (0.3.3)

| Experience | Where to continue | Boundary |
| --- | --- | --- |
| Profitability | `components/Profit.tsx`, `lib/profit.ts`, `tests/profit.test.ts` | One browser model for 30 days, filtered after allocation. Manual cost reconciliation. No financial ledger or cross-device access. |
| Inventory | `lib/providers.ts`, `scripts/measure-storage.mjs`, [operator guide](../27-connectors.md) | 20 provider profiles, 21 plans. Operator runs the listing separately. No connected production accounts. |
| Annotation review | `components/Annotations.tsx`, `components/ReviewArt.tsx`, `lib/annotations.ts` | One browser profile, normalized image and PDF regions. Fixed-link discussions require owner consent. |
| Storage costs | `components/Costs.tsx`, `lib/costs.ts`, `lib/prices.ts`, `lib/publicLookup.mjs` | Local demo roles, optional public AWS and Akamai lookups and AWS or Azure JSON import. No authenticated rate service or billing changes. |
| Comparison | `components/Compare.tsx`, `components/PdfPage.tsx`, `lib/compare.ts`, `lib/lineDiff.ts` | Local previews with fixed review links and explicit version selection |
| Entry and workspace | `components/Entry.tsx`, `components/App.tsx`, `components/Website.tsx`, `components/FrontDoor.tsx`, `components/Workspace.tsx`, `lib/journeys.ts` | Demo profile, separate Personal and CETECH data, no identity verification |
| Files and media | `lib/model.ts`, `lib/media.ts`, `lib/blobs.ts`, `components/Transfers.tsx` | Browser catalogue and IndexedDB, local transfers only |
| Sharing and usage | `components/Actions.tsx`, `lib/access.ts`, `lib/usage.ts` | Per-use consent and expiry are simulated. No third party receives a file. |
| Collections | `components/Collections.tsx`, `lib/collections.ts` | Editable drafts and pinned local editions. Check reconciliation after revocation. |
| Export and quota | `lib/download.ts`, `lib/export.ts`, `components/StoragePlan.tsx` | Portable archive, optional inert access report and local quota estimates. Copying to another storage service needs the real server. |
| Consoles | `components/Console.tsx`, `lib/console.ts` | Policy, event and availability simulations. No credentials, team changes or authenticated provider traffic. |


See the [current checks](../20-profitability.md) for the demo's test scope. API tests are in `api/tests`, browser journeys in `tests/e2e`.

[Architecture](../05-architecture.md), [planned API](../06-api-planned.yaml) and [PostgreSQL design](../07-data.md) describe the full design; the API implements part of it, as listed above. [OpenAPI](../06-api.yaml) lists exactly what the server has. Still to settle with the owner: guest rights, organization succession, retention, device cleanup, quota pricing and withdrawal targets.
