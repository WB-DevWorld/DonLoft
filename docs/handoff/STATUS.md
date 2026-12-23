# DonLoft launch status

**Live copy: [on the working branch](https://github.com/WB-DevWorld/DonLoft/blob/claude/project-thread-95hy5z/docs/handoff/STATUS.md)**, updated every 15 minutes while work is under way. `main` gets a copy with each merge.

**Updated: 23 December 2026, 21:32 UTC** · main `7ed83cb`

**Not ready for real users.** Staging works and is healthy. A production launch waits for the owner's items below. Items marked *not checked* have no evidence yet.

## What DonLoft owns

The file workspace (private files, versions, sharing, links, galleries, file requests, comments, trash, export), its storage, photo sizes, file-change webhooks, and its own permissions and quotas. AccessLobby owns who a person is. Shop, payments and stock belong to other teams.

## Live versions

| Environment | Running | Evidence |
| --- | --- | --- |
| Staging (`staging.donloft.com`, password gate, AccessLobby sign-in) | `main`, deployed by Dokploy on each merge | [Smoke test 23 December 19:00 UTC](https://github.com/WB-DevWorld/DonLoft/actions/runs/51413332086): the API and the site run the code of `7ed83cb`; health, gate, security policy, sign-in and backups pass |
| Production | Nothing deployed | [Production kit](../ops/production.md) is prepared; none of its seven gates is closed |

## Completed

On the real server and tested in CI: AccessLobby sign-in, resumable uploads, versions, trash, sharing, invitation and review links, public pages, galleries, file requests, comments, activity, photo sizes, offline copies, full export, version credits, webhooks, limits, metrics, nightly backups with a weekly restore check. Details: [implementation status](IMPLEMENTATION_STATUS.md).

Checks on `af523af`, 23 December 10:33 UTC: 200 web tests pass; API 151 tests, 149 pass, 0 fail, 2 not run (they need the S3 test server, which CI has).

## In progress

Rules for AI agents on outside pull requests (`AGENTS.md`) are on the working branch and go to `main` with the next merge. [All five checks on `main`](https://github.com/WB-DevWorld/DonLoft/actions/runs/51358847759) passed for `7ed83cb`.

## Merged on 23 December

| Pull request | What | Evidence |
| --- | --- | --- |
| [73](https://github.com/WB-DevWorld/DonLoft/pull/73) | This status file | CI on `main` and the staging smoke test passed for `1c8f544` |
| [74](https://github.com/WB-DevWorld/DonLoft/pull/74) | Every file shared with a person is listed, not only the newest 200 | All pull request checks passed |
| [75](https://github.com/WB-DevWorld/DonLoft/pull/75) | A command that copies files already on disk into the bucket and checks every copy | All pull request checks passed, and the staging smoke test for `b628045`. The command has not been run on staging or on real Backblaze B2 |
| [76](https://github.com/WB-DevWorld/DonLoft/pull/76) | Sign-in says the true reason when it is refused, cancelled or expired. Sessions end soon after AccessLobby ends or suspends the person, and after 2 hours without use | All pull request checks passed, browser tests included. Not yet tried by a signed-in person on staging |
| [77](https://github.com/WB-DevWorld/DonLoft/pull/77) | The smoke test checks which version staging runs, so a deploy that failed is reported | Checks passed; the first run on staging confirmed the new code |

## Outstanding

- Teams and organization workspaces, developer, team, operations, cost and profit pages, billing and app handoffs are still simulations. The owner's rule of 17 December is that every page works on the real server before real users.
- Uploaded files on staging's disk are not backed up; only the database is.
- The staging server is shared. Other teams reported it almost full from 12:06 to 13:08 UTC on 23 December, and 14 GB free at 13:55. DonLoft released nothing in that time. A full disk stops every team's builds.
- *Not checked:* the new sign-in behaviour by a signed-in person on staging, real phones, Safari, a multi-gigabyte export, storage on real Backblaze B2.

## Blocked on the owner

| Needed | Blocks |
| --- | --- |
| Go-ahead for production, its address and server | Any production deployment |
| Storage keys (Backblaze B2) and a Cloudflare token for donloft.com | Production storage, direct uploads, off-server backups |
| AccessLobby production registration for DonLoft | Production sign-in |
| Company name, country, address, contact emails; approval of the Terms and Privacy texts. Matlao's approved terms name BPA CETECH GLOBAL LTD in Accra; the owner has not said whether DonLoft uses the same company | Public legal pages (still marked draft) |
| Decisions on teams, billing owner, access for other apps (Tool Tracker waits for it) and developers, and whether unfinished pages may launch | The simulated pages above |
| Decisions on restored shares, invitation claims and withdrawn access after a restore | Access rules |

## Other teams

Main branches read on 23 December, 21:32 UTC, with the Medusa, ERPNext and Tool Tracker live status files searched for DonLoft.

| Team | Read at | What it means for DonLoft |
| --- | --- | --- |
| AccessLobby | `c26600f` | Guests and suppliers of an organization now have an end date; DonLoft does not use organization access yet, so nothing changes here. Also offers 12-hour session receipts and one chosen organization per app (memberships v0.3). A move of its production to three servers is prepared, not installed. Its production still runs the 14 December release and refuses v0.3. |
| Matlao (ContentDomains) | `4c40f91` | Now has code to take plan payments through Medusa. Uses its own media storage. No DonLoft dependency for the launch. |
| [CETECH_Medusa](https://github.com/WB-DevWorld/CETECH_Medusa/blob/claude/project-thread-vemhgr/docs/handover/LAUNCH-STATUS.md) | `3469d6b` | Its record says the owner now opens the shop on three new production servers and waits for them, even past 26 December. Asks nothing of DonLoft. |
| [ERPNext](https://github.com/WB-DevWorld/CETECH-ERPNext/blob/claude/launch-status/docs/status/LAUNCH_STATUS.md), commerce bridge, PIM | `2ae1018`, `918c6cf`, `d88baa9` | Shop launch. Product pictures now go to their own shared picture store on Cloudflare R2, not to DonLoft. No dependency found. |
| [Tool Tracker](https://github.com/WB-DevWorld/Tool-Tracker/blob/claude/project-thread-7tqevz/docs/handoff/LAUNCH-STATUS.md) | `1caae6b` | Needs a way for another app to store and read files for a person. Without it, its file attachments do not launch on 26 December. |
| POII, Monitoring-Stack | `831d45c`, `ba51b2a` | No dependency found. Monitoring does not watch DonLoft. |

**DonLoft needs from others:** from AccessLobby, a production client for DonLoft once the owner approves.

**Others need from DonLoft:** Tool Tracker needs access for other apps, for its attachments. DonLoft accepts signed-in people only; app access is not built and waits for the owner's decision on which apps come first. AccessLobby's code now lets an approved service sign in with its own key (MID-002), which DonLoft could use; whether it runs on staging is *not checked*. No other request was found.

## Update log

- 23 December, 21:32 UTC: other teams read again. The shop launch may move past 26 December for new servers; DonLoft does not depend on it. No new request for DonLoft.
- 23 December, 20:32 UTC: other teams read again; no new request for DonLoft. Last staging check: 19:00 UTC, passed.
- 23 December, 19:32 UTC: staging check passed at 19:00 UTC. Other teams read again; no new request for DonLoft.
- 23 December, 18:32 UTC: staging check passed at 17:33 UTC. Other teams read again; no new request for DonLoft.
- 23 December, 17:32 UTC: other teams read again. No new request for DonLoft and no change in its running code. Staging passed at 14:47 UTC; a new check was started.
- 23 December, 16:32 UTC: other teams read again. No new request for DonLoft and no change in its running code. Last staging check: 14:47 UTC, passed.
- 23 December, 15:32 UTC: other teams read again. An outside pull request in AccessLobby tried to collect credentials through AI tools. DonLoft was checked: no pull request from an outside person, and no workflow runs outside code with secrets or a write token.
- 23 December, 14:49 UTC: PR 77 merged. Staging is confirmed to run `7ed83cb`, which includes PRs 73 to 76.
- 23 December, 14:34 UTC: other teams read again. Found that the smoke test would not notice a deploy that failed, for example on a full server; the fix is under way.
- 23 December, 13:32 UTC: other teams read again. AccessLobby added a register of services, which DonLoft's app access could use once it supports sign-in. No new request, no change in DonLoft's code.

## How this file is updated

- During active work: every 15 minutes, with a review of the other repositories every 30 minutes. Otherwise an hourly scheduled run does both; hourly is the shortest schedule available.
- Every update has its date and time and says only what was verified. Keep the last ten log lines; Git has the rest.
- Updates go to the live copy first and reach `main` with the next merge, so a status note does not release to staging. `docs/` is also left out of the staging images.
