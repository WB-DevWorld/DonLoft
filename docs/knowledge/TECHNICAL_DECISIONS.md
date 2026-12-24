# Technical decisions

The choices in the code on 24 December 2026, why they were made, what they cost and what should make someone reconsider. Product decisions are in the [decisions log](../handoff/DECISIONS_LOG.md). How the parts fit together is in [architecture](../guide/ARCHITECTURE.md). Reasons come from the pull requests and the code; where no link stands beside one, it is our reading (INFERRED).

| Decision | Why | Cost | Reconsider when | Where |
| --- | --- | --- | --- | --- |
| **Static web app**, one origin with the API | Works on any host, installs on phones, no web server to run | No server-made pages for search engines or link previews. Inline scripts must be allowed in the security policy | Public pages must be found and previewed | [`next.config.mjs`](../../next.config.mjs), [`scripts/csp.mjs`](../../scripts/csp.mjs) |
| **Fastify** instead of the NestJS in the first design | Same test tools as the web app, no extra build step ([PR 8](https://github.com/WB-DevWorld/DonLoft/pull/8)) | Fewer built-in conventions; the structure is ours to keep | The server outgrows one team | [`api/src/app.ts`](../../api/src/app.ts) |
| **PostgreSQL with plain SQL files** instead of an ORM | Needs keys, partial indexes and checks that the database enforces | Types are written by hand | Rarely | [`api/migrations`](../../api/migrations) |
| **Embedded PostgreSQL in tests**, a real one in CI | Tests start without set-up | Some faults only show on the real one, so CI needs both | The two differ too often | [`api/tests`](../../api/tests) |
| **Migrations only add**, applied once by name | The previous version runs on the newer database, so going back is easy | Old columns stay until a planned clean-up | A clean-up release is planned | [`api/src/db.ts`](../../api/src/db.ts) |
| **Sign-in only through AccessLobby**, tokens kept on the server | One identity for all products; the browser never holds a token | DonLoft depends on AccessLobby being up. The last answer counts for 90 seconds, then requests are refused | AccessLobby's contract changes | [`api/src/oidc.ts`](../../api/src/oidc.ts), [runbook](../ops/accesslobby.md) |
| **Apps sign in with AccessLobby service identities**; no DonLoft keys | No second set of secrets to leak or renew ([PR 81](https://github.com/WB-DevWorld/DonLoft/pull/81)) | An app must be registered there first; its production cannot do this yet | Outside developers are let in | [`api/src/apps.ts`](../../api/src/apps.ts) |
| **Closed list of routes for apps** | A new route is not open to apps by accident | Must be extended on purpose | Never loosen it | [`api/src/apps.ts`](../../api/src/apps.ts) |
| **Space reserved before the upload**, kept or released once | No half-finished upload can pass the limit | Needs an expiry for crashed uploads ([PR 41](https://github.com/WB-DevWorld/DonLoft/pull/41)) | | [`api/src/quota.ts`](../../api/src/quota.ts) |
| **SHA-256 for each part and file** | Damage is noticed on arrival | With direct uploads of several parts, the whole-file value comes from the uploader; the database marks these files | A provider offers a trusted whole-file value | [`api/src/routes/uploads.ts`](../../api/src/routes/uploads.ts) |
| **One storage interface**: disk or S3-compatible bucket | The provider can change, and tests need none | Only common functions can be used | | [`api/src/storage.ts`](../../api/src/storage.ts), [`api/src/s3.ts`](../../api/src/s3.ts) |
| **Damage in storage is reported, never deleted or repaired by itself** | The damaged copy may be the only one, and the check may be what is wrong | A person has to act | Real findings show what repairs are safe | [`api/src/reread.ts`](../../api/src/reread.ts) |
| **Storage behind DonLoft's own address** | People and apps never depend on the provider's address | A small proxy to run | | [`deploy/storage-edge`](../../deploy/storage-edge) |
| **Repeat keys on every change** | A retry gives the first answer and does not act twice | Receipts are stored for 24 hours | | [`api/src/idempotency.ts`](../../api/src/idempotency.ts) |
| **Events written with the change**, sent later | No change is announced that did not happen, and none is lost | Messages can arrive twice or out of order; receivers must cope ([contract](../30-webhooks.md)) | | [`api/src/events.ts`](../../api/src/events.ts), [`api/src/webhooks.ts`](../../api/src/webhooks.ts) |
| **Jobs, locks and limits in PostgreSQL** | Several copies of the server work without another service ([PR 59](https://github.com/WB-DevWorld/DonLoft/pull/59)) | More load on the database | Measurements say so | [`api/src/jobs.ts`](../../api/src/jobs.ts), [`api/src/ratelimit.ts`](../../api/src/ratelimit.ts) |
| **Photo sizes made once, at upload** | Lists load small pictures; camera and place data are removed | Work at upload time; unusual formats get no sizes | Media grows beyond photos | [`api/src/renditions.ts`](../../api/src/renditions.ts) |
| **Trash empties after 30 days** | The owner's decision, 17 December ([PR 28](https://github.com/WB-DevWorld/DonLoft/pull/28)) | | The owner changes it (one setting) | [`api/src/config.ts`](../../api/src/config.ts) |
| **Named commands** for changes in the web app | The server is told what the person did ([PR 45](https://github.com/WB-DevWorld/DonLoft/pull/45)) | Every new action needs its command. A few changes still use the older comparison ([PR 89](https://github.com/WB-DevWorld/DonLoft/pull/89) moved sharing and publishing) | The last ones are moved | [`lib/intents.ts`](../../lib/intents.ts), [`lib/remote.ts`](../../lib/remote.ts) |
| **Staging follows `main`; production by hand** | Staging is always current; production changes on purpose | Each merge uses the shared server's disk and time | Production is stable | [deploy](../ops/deploy.md), [production](../ops/production.md) |
| **Staging's images are built in GitHub** and named exactly; Dokploy follows a branch of releases. Prepared on 24 December, not switched on | The shared server's disk stops filling with builds, and every earlier version stays available outside it | One more registry to depend on; a release comes after CI, not at the merge | Staging gets a server of its own | [releases](../ops/releases.md) |
| **Rules that may never break are in the database**, such as evidence that must be kept | New code cannot forget them ([PR 99](https://github.com/WB-DevWorld/DonLoft/pull/99)) | Triggers are harder to see and to change | A rule changes often | [`0033`](../../api/migrations/0033_file_holds.sql), [guide](../32-evidence.md) |
| **A blocked file stays readable to its owner** | A complaint may be wrong; nothing is destroyed ([PR 98](https://github.com/WB-DevWorld/DonLoft/pull/98)) | The file still uses space | The law asks for more | [guide](../32-moderation.md#blocking) |
| **Limits on old versions are off until an owner sets one** | Nobody loses files they did not agree to lose ([PR 104](https://github.com/WB-DevWorld/DonLoft/pull/104)) | Space grows | Costs say so | [guide](../32-keeping-files.md) |
| **Copies to a customer's storage run on the server** | They go on when the browser closes ([PR 101](https://github.com/WB-DevWorld/DonLoft/pull/101)) | DonLoft holds the customer's key for up to 7 days, encrypted | | [guide](../32-moving-out.md) |
| **Closing an account waits 30 days**, and closes it to everyone else at once | A mistake or a misused session can be undone, and nothing is shared meanwhile. The maintainers' choice; the owner can change it | Files stay 30 days longer than asked | The law or the owner asks for another number (one setting) | [guide](../closing-an-account.md) |
| **A closed person stays as an empty row** | Team files and records point at it; keys stay valid | A row without a name stays for good | | [guide](../closing-an-account.md#what-stays-and-why) |
| **An app kit in this repository**, attached to a GitHub release and not on a registry | It changes together with the API ([PR 102](https://github.com/WB-DevWorld/DonLoft/pull/102)) | Apps update by hand | Outside developers arrive | [`kit`](../../kit/README.md) |
| **Requests and timed work in one process** | One thing to deploy and watch (INFERRED) | Heavy work slows answers | Photo or video work grows | [`api/src/main.ts`](../../api/src/main.ts) |
| **The API document is tested** | It cannot drift silently ([PR 61](https://github.com/WB-DevWorld/DonLoft/pull/61)) | Each new route needs its description in the same change | | [`api/tests/contract.test.ts`](../../api/tests/contract.test.ts) |

## Tried and changed

| First | Then | Why |
| --- | --- | --- |
| Working out commands by comparing file lists | Named commands | It guessed wrongly in a real case |
| Limits in memory | Limits in PostgreSQL | Two copies would have allowed twice as much |
| S3 tests against a friendly server | A server that checks signatures | Signed addresses had to be proven |
| Installing staging by hand | A service in the hosting platform | The server's other apps are managed there |
| Copying another app's media design | A design from DonLoft's own needs ([media](../29-media.md)) | Different customers and costs |
