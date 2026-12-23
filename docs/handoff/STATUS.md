# DonLoft launch status

**Updated: 23 December 2026, 10:36 UTC** · main `af523af` · target: 26 December 2026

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

- Sign-in refusals: show the true reason, and a page instead of raw text when sign-in is cancelled or fails.
- End a DonLoft session soon after AccessLobby ends or suspends it (session receipts). Today it can last up to 8 hours.

## Outstanding

- Teams and organization workspaces, developer, team, operations, cost and profit pages, billing and app handoffs are still simulations. The owner's rule of 17 December is that every page works on the real server before real users.
- Uploaded files on staging's disk are not backed up; only the database is.
- No tool yet moves files already on disk into the bucket.
- The list of files shared with you stops at 200.
- *Not checked:* real phones, Safari, a multi-gigabyte export, storage on real Backblaze B2.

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

Read on 23 December, 10:31 UTC, main branches only.

| Team | Read at | What it means for DonLoft |
| --- | --- | --- |
| AccessLobby | `ea81bb0` | Now offers 12-hour session receipts and one chosen organization per app (memberships v0.3). Its production still runs the 14 December release and refuses v0.3. |
| Matlao (ContentDomains) | `7f0bdd2` | Uses its own media storage. No DonLoft dependency for the launch. |
| CETECH_Medusa, commerce bridge, ERPNext, PIM | `70f6658`, `677b33f`, `b0cda3d`, `853a668` | Shop launch. No mention of DonLoft; no dependency found. |
| Tool Tracker | `577d62d` | Shows DonLoft files as a preview only; not connected. |
| POII, Monitoring-Stack | `831d45c`, `ba51b2a` | No dependency found. Monitoring does not watch DonLoft. |

**DonLoft needs from others:** from AccessLobby, a production client for DonLoft once the owner approves.

**Others need from DonLoft:** nothing blocking was found for 26 December.

## Update log

- 23 December, 10:36 UTC: first version, from a review of the code, CI, staging and nine other repositories.

## How this file is updated

- During active work: every 15 minutes, with a review of the other repositories every 30 minutes. Otherwise an hourly scheduled run does both; hourly is the shortest schedule available.
- Every update has its date and time and says only what was verified. Keep the last ten log lines; Git has the rest.
- A change to this file alone is merged with `[skip ci]` in the merge commit title, after the pull request's own checks pass. `docs/` is left out of the staging images, so a status note does not restart staging.
