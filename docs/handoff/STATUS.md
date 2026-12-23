# DonLoft launch status

**Live copy: [on the working branch](https://github.com/WB-DevWorld/DonLoft/blob/claude/project-thread-95hy5z/docs/handoff/STATUS.md)**, updated every 15 minutes while work is under way. `main` gets a copy with each merge.

**Updated: 23 December 2026, 10:45 UTC** · main `c8d354c`

**Not ready for real users.** Staging works and is healthy. A production launch waits for the owner's items below. Items marked *not checked* have no evidence yet.

## What DonLoft owns

The file workspace (private files, versions, sharing, links, galleries, file requests, comments, trash, export), its storage, photo sizes, file-change webhooks, and its own permissions and quotas. AccessLobby owns who a person is. Shop, payments and stock belong to other teams.

## Live versions

| Environment | Running | Evidence |
| --- | --- | --- |
| Staging (`staging.donloft.com`, password gate, AccessLobby sign-in) | `main`, deployed by Dokploy on each merge | [Smoke test 23 December 10:04 UTC](https://github.com/WB-DevWorld/DonLoft/actions/runs/51304900588): health, gate, security policy, sign-in and backups pass |
| Production | Nothing deployed | [Production kit](../ops/production.md) is prepared; none of its seven gates is closed |

## Completed

On the real server and tested in CI: AccessLobby sign-in, resumable uploads, versions, trash, sharing, invitation and review links, public pages, galleries, file requests, comments, activity, photo sizes, offline copies, full export, version credits, webhooks, limits, metrics, nightly backups with a weekly restore check. Details: [implementation status](IMPLEMENTATION_STATUS.md).

Checks on `af523af`, 23 December 10:33 UTC: 200 web tests pass; API 151 tests, 149 pass, 0 fail, 2 not run (they need the S3 test server, which CI has).

## In progress

| Work | State |
| --- | --- |
| Sign-in: the true reason when it is refused, cancelled or expired, on the page the person came from. Sessions end within about 30 seconds of a request after AccessLobby ends or suspends the person (receipts v0.2) | Built. 156 API tests: 154 pass, 0 fail, 2 need CI's S3 server. [PR 76](https://github.com/WB-DevWorld/DonLoft/pull/76), full checks running |
| Copy files already on disk into the bucket, checking every copy | [PR 75](https://github.com/WB-DevWorld/DonLoft/pull/75), open |

## Merged on 23 December

| Pull request | What | Evidence |
| --- | --- | --- |
| [73](https://github.com/WB-DevWorld/DonLoft/pull/73) | This status file | CI on `main` and the staging smoke test passed for `1c8f544` |
| [74](https://github.com/WB-DevWorld/DonLoft/pull/74) | Every file shared with a person is listed, not only the newest 200 | Pull request checks passed; checks on `main` still running |

## Outstanding

- Teams and organization workspaces, developer, team, operations, cost and profit pages, billing and app handoffs are still simulations. The owner's rule of 17 December is that every page works on the real server before real users.
- Uploaded files on staging's disk are not backed up; only the database is.
- *Not checked:* the new sign-in behaviour by a signed-in person on staging, real phones, Safari, a multi-gigabyte export, storage on real Backblaze B2.

## Blocked on the owner

| Needed | Blocks |
| --- | --- |
| Go-ahead for production, its address and server | Any production deployment |
| Storage keys (Backblaze B2) and a Cloudflare token for donloft.com | Production storage, direct uploads, off-server backups |
| AccessLobby production registration for DonLoft | Production sign-in |
| Company name, country, address, contact emails; approval of the Terms and Privacy texts | Public legal pages (still marked draft) |
| Decisions on teams, billing owner, developer access, and whether unfinished pages may launch | The simulated pages above |
| Decisions on restored shares, invitation claims and withdrawn access after a restore | Access rules |

## Other teams

Read on 23 December, 10:38 UTC, main branches only.

| Team | Read at | What it means for DonLoft |
| --- | --- | --- |
| AccessLobby | `ea81bb0` | Now offers 12-hour session receipts and one chosen organization per app (memberships v0.3). Its production still runs the 14 December release and refuses v0.3. |
| Matlao (ContentDomains) | `7f0bdd2` | Uses its own media storage. No DonLoft dependency for the launch. |
| [CETECH_Medusa](https://github.com/WB-DevWorld/CETECH_Medusa/blob/claude/project-thread-vemhgr/docs/handover/LAUNCH-STATUS.md) | `ee75eea` | Its status says no part is ready yet; go or no-go is proposed for 24 December, 18:00. Asks nothing of DonLoft. |
| [ERPNext](https://github.com/WB-DevWorld/CETECH-ERPNext/blob/claude/launch-status/docs/status/LAUNCH_STATUS.md), commerce bridge, PIM | `08a5c9d`, `677b33f`, `853a668` | Shop launch. No mention of DonLoft; no dependency found. |
| Tool Tracker | `577d62d` | Shows DonLoft files as a preview only; not connected. |
| POII, Monitoring-Stack | `831d45c`, `ba51b2a` | No dependency found. Monitoring does not watch DonLoft. |

**DonLoft needs from others:** from AccessLobby, a production client for DonLoft once the owner approves.

**Others need from DonLoft:** nothing blocking was found for 26 December.

## Update log

- 23 December, 10:45 UTC: PR 74 merged. Staging smoke test passed for `1c8f544`. PR 76 waits for its checks.
- 23 December, 10:42 UTC: status file merged (PR 73). Sign-in work built and tested. PR 74 and PR 75 opened. Other teams read again.
- 23 December, 10:36 UTC: first version, from a review of the code, CI, staging and nine other repositories.

## How this file is updated

- During active work: every 15 minutes, with a review of the other repositories every 30 minutes. Otherwise an hourly scheduled run does both; hourly is the shortest schedule available.
- Every update has its date and time and says only what was verified. Keep the last ten log lines; Git has the rest.
- Updates go to the live copy first and reach `main` with the next merge, so a status note does not release to staging. `docs/` is also left out of the staging images.
