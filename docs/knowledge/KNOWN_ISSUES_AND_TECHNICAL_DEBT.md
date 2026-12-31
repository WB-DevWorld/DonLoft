# Known issues and technical debt

Checked on 24 December 2026 against `main` at [`01b7bc1`](https://github.com/WB-DevWorld/DonLoft/commit/01b7bc1). What is simulated or not built is listed in the [implementation status](../handoff/IMPLEMENTATION_STATUS.md) and not repeated here. The [launch status](../handoff/STATUS.md) says what waits for the owner.

**Order:** *before real users* comes first, *soon* next, *later* last.

## Before real users

| Issue | Effect | What would close it |
| --- | --- | --- |
| Production has never been deployed | Nothing is proven there | The [nine gates](../ops/production.md) |
| Files on staging's disk have no backup | A lost disk loses them | A bucket, then the copy command ([storage](../ops/storage.md)) |
| Storage never tried with the real provider | Differences in deletes, headers and signatures may appear | The storage check in the runbook, on a throwaway bucket |
| Moving between storages and second copies were tried only with an S3 stand-in ([runbook](../ops/storage.md)) | A real provider may be slower, charge for reads or answer differently | A second bucket with real keys on staging, and a few files moved there and back |
| A damaged file is noticed only when its turn comes, within about 90 days, and helped only if another copy exists ([storage](../ops/storage.md#are-the-files-still-what-was-saved)) | Until then people get the damaged copy | Second copies by rule for files that matter most; later, checking a file as it is downloaded |
| Copying a workspace to the owner's own storage was tried only with an S3 stand-in ([guide](../32-moving-out.md)) | A real service may answer differently | One copy to a throwaway bucket at each service we name |
| `DONLOFT_SECRETS_KEY` is not set on staging | A copy under way pauses at each deploy, and the owner types the key again | Set it once in the staging settings |
| Team workspaces never tried by a real AccessLobby person | Choosing an organization and opening its workspace may fail | Two people from one organization on staging |
| AccessLobby's production does not support organizations or app sign-in yet (read on 23 December) | Teams and connected apps would not work in production | A newer AccessLobby release there |
| Someone who leaves an organization is noticed only when they next use DonLoft | Their review links stay open until then, or until a manager removes them | A message from AccessLobby when a membership ends |
| New sign-in behaviour ([PR 76](https://github.com/WB-DevWorld/DonLoft/pull/76)) not tried by a signed-in person | Unknown | A two-minute check on staging |
| The virus scanner is off on staging ([file safety](../33-file-safety.md)) | Files are not scanned for viruses | Check the server has 2 GB of free memory, then set `COMPOSE_PROFILES=scanner` |
| The document service is off on staging and was never tried there ([document previews](../document-previews.md)) | Office files show an icon and those from before 2007 are found by name only | 1.5 GB of free memory, then `COMPOSE_PROFILES=documents` |
| The secret that signs media addresses is stored readable in the database unless `DONLOFT_MEDIA_SIGNING_SECRET` is set | Whoever gets a database backup can sign addresses of picture sizes | Set it in the settings before real users ([settings](../guide/CONFIGURATION.md#api-storage-and-file-safety)) |
| Many robots at once, from many addresses, all reach the API: its limits count one address or one person | Pages could become slow for everybody | The [Cloudflare rules](../ops/production.md#robots), before opening |
| Terms and privacy are drafts | Production refuses to build with them | The company's details and approval |

## Soon

| Issue | Effect | What would close it |
| --- | --- | --- |
| No real app uses app access or webhooks | The contracts are unproven | One team, one real call |
| An app’s space for one shop cannot be removed, and webhooks do not cover spaces ([apps](../31-apps.md#keep-shops-or-customers-apart)) | A shop that leaves is emptied file by file; the app reads a space’s changes from the event list | Before the first shop leaves an app |
| [`components/App.tsx`](../../components/App.tsx) (`app/page.tsx` until 28 December 2026) still has about 2,300 lines. It holds sign-in, page choice and dialogs | Changes there need care | Move sign-in and starting up, then the pages for visitors, after launch |
| One document service opens files of all customers one after the other | A file that took it over could see later files, but not send them out | A new container for each file, if customers ask for it |
| Files shared from other workspaces, scans, and a name mixed with words inside are not found by their text ([text search](../text-search.md)) | A person may think that a file is not there | Real searches people make, then the most wanted one first |
| Stored objects without a record are reported once a day, not removed ([storage](../ops/storage.md)) | Space may be used by leftovers | Read the first real report, then a decision on deletion |
| Sending from the phone's share menu was tried only in a desktop browser. iPhones do not offer it to websites | Unknown on real phones | Two Android phones with DonLoft installed |
| An unfinished file sent to a file request keeps its space reserved for up to a day | The owner's storage looks fuller than it is | Closing the request gives the space back within a minute. A shorter time, if people notice it |
| Copies named "(1)" from resent file requests before [PR 60](https://github.com/WB-DevWorld/DonLoft/pull/60) may remain on staging | Confusing, counted against the limit | A person looks and deletes |
| Production will be watched only by GitHub until its address is given to the teams' [monitoring](https://github.com/WB-DevWorld/Monitoring-Stack/issues/3), which has asked staging's `/health` every 30 seconds since 27 December | GitHub starts our hourly check about four times a day, with gaps of up to 11 hours ([counted](LESSONS_LEARNED.md#63-a-check-planned-for-every-hour-runs-four-times-a-day)) | Give them production's `/health` and `/health/backups/ok` a day before the opening |
| Safari itself, real phones and screen readers untested. The main journeys run in Safari's engine (WebKit) in CI | Unknown | People and devices |
| Safari's engine keeps an export in memory: 2 GB took 5 GB of memory on a computer, and 4.3 GB failed. Single files over 32 MB go straight to disk instead (`contentAddress` in `lib/api.ts`); for signed-in people that is not yet tried on staging | A large export may fail in Safari, above all on a phone | A signed-in person downloads one large file; exports advise a computer with another browser |
| DonLoft does not yet ask AccessLobby whose account ended ([more](../closing-an-account.md#when-the-accesslobby-account-ends-first)) | Their files stay until somebody asks | A service and key in AccessLobby ([steps](../ops/accesslobby.md#ask-who-closed-their-account-or-left)). It is built |
| Staff cannot turn off an app whose owner is gone | That owner's DonLoft account does not close | A command for staff |
| The emails that an account is closing, and has closed, wait for an email service | Until then someone whose session was misused may notice only when they open DonLoft | [Email switched on](../ops/email.md) |
| After a lost database, what was withdrawn in its last five minutes (longer if the last copy off the server is older) opens again ([restoring](../../deploy/staging/README.md#database-backups)) | Someone may get back in until the owner withdraws again | Continuous archiving of the database (WAL), once production exists |
| Holds placed after a backup are gone when it is restored | A file kept as evidence could be deleted | Put them back in the restore, as with blocks |
| Email never sent through a real provider ([runbook](../ops/email.md)) | Invitations must be copied by hand until then | A provider and one real message |
| What one workspace's links and public pages send in a day has a ceiling, 50 GB until an operator changes it in Operations; what signed-in people and apps download is counted, not limited. With direct storage, a handed-out address counts as one full download, and each API copy notices the ceiling up to 10 seconds late | Costs can still grow through signed-in use | Real numbers from the first weeks, a limit per plan, then a check against the provider's own numbers |
| [Load test](../ops/load.md) measured one copy on one computer, without Cloudflare, AccessLobby or the storage provider | An upper bound, not a promise | Watch [the metrics](../ops/monitoring.md) as people arrive; add a second copy before it is needed |

## Later

| Issue | Effect | What would close it |
| --- | --- | --- |
| Clips only up to two minutes, one page of a PDF, no streaming in several qualities ([media](../29-media.md)) | Longer videos need a video service or a Video Engine, which registers its sizes like any app | When an Engine or a video service is chosen |
| No command to move files from a bucket back to disk | One-way move | Build it if it is ever needed |
| TypeScript 7 and newer Node type packages held back ([PR 6](https://github.com/WB-DevWorld/DonLoft/pull/6), [PR 7](https://github.com/WB-DevWorld/DonLoft/pull/7)) | The gap grows | A planned upgrade |
| Version tags exist only as a list | `git checkout v0.3.3` does not work until they are made | The owner or a maintainer creates them from [VERSIONS.md](../../VERSIONS.md) |
| Two migrations numbered `0008`, two documents numbered `31` | Confusing for readers. Harmless to the computer | Leave the migrations. Do not reuse numbers again |
| Price and competitor research is dated mid-December | Goes out of date | Check a figure before using it |

## Traps

- Code for the web app goes in `app`, `components` or `lib`. The staging image and its version check know only those folders; a new one would be left out.
- Port 443 could not be opened on GitHub's runners from 21 December. The cause is unknown; the tests use high ports ([PR 46](https://github.com/WB-DevWorld/DonLoft/pull/46), [PR 52](https://github.com/WB-DevWorld/DonLoft/pull/52)).
- A count that could not be made must be shown as unknown, never as zero.
- Every merge to `main` rebuilds staging on a server other teams share.
- A row that points at a workspace holds a share of that workspace's lock. Take the lock with `lockTree` (`FOR NO KEY UPDATE`), never a plain `FOR UPDATE`, or several files added at once fail ([load](../ops/load.md)).
- Safari cannot store a file object in a private window. Store and read files on the device only through `lib/blobs.ts`, which falls back to their bytes.
