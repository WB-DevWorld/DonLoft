# DonLoft launch status

**Live copy: [on the working branch](https://github.com/WB-DevWorld/DonLoft/blob/claude/project-thread-95hy5z/docs/handoff/STATUS.md)**, updated every 15 minutes while work is under way. `main` gets a copy with each merge.

**Updated: 24 December 2026, 00:32 UTC** · main `c30981d`

**Not ready for real users.** Staging works and is healthy. A production launch waits for the owner's items below. Items marked *not checked* have no evidence yet.

## What DonLoft owns

The file workspace (private files, versions, sharing, links, galleries, file requests, comments, trash, export), its storage, photo sizes, file-change webhooks, and its own permissions and quotas. AccessLobby owns who a person is. Shop, payments and stock belong to other teams.

## Live versions

| Environment | Running | Evidence |
| --- | --- | --- |
| Staging (`staging.donloft.com`, password gate, AccessLobby sign-in) | `main`, deployed by Dokploy on each merge | [Smoke test 24 December 00:18 UTC](https://github.com/WB-DevWorld/DonLoft/actions/runs/51469757960): the API and the site run the code of `c30981d`; health, gate, security policy, sign-in and backups pass |
| Production | Nothing deployed | [Production kit](../ops/production.md) is prepared; none of its seven gates is closed |

## Completed

On the real server and tested in CI: AccessLobby sign-in, resumable uploads, versions, trash, sharing, invitation and review links, public pages, galleries, file requests, comments, activity, photo sizes, offline copies, full export, version credits, webhooks, limits, metrics, nightly backups with a weekly restore check. Details: [implementation status](IMPLEMENTATION_STATUS.md).

Checks on `af523af`, 23 December 10:33 UTC: 200 web tests pass; API 151 tests, 149 pass, 0 fail, 2 not run (they need the S3 test server, which CI has).

## In progress

The owner approved the open recommendations on 23 December, 22:30 UTC, and asked for everything to be built by 25 December, on staging first. Five pieces are being built in parallel, each merged when its checks pass. Pages, app access and safer sharing are merged; teams and usage have a pull request open. Several change the same files, so each takes in `main` and passes its checks again before it merges.

| Work | State |
| --- | --- |
| Team workspaces on the real server | [82](https://github.com/WB-DevWorld/DonLoft/pull/82) open |
| Usage and cost pages from real data | [80](https://github.com/WB-DevWorld/DonLoft/pull/80) open |

## Merged on 23 December

| Pull request | What | Evidence |
| --- | --- | --- |
| [73](https://github.com/WB-DevWorld/DonLoft/pull/73) | This status file | CI on `main` and the staging smoke test passed for `1c8f544` |
| [74](https://github.com/WB-DevWorld/DonLoft/pull/74) | Every file shared with a person is listed, not only the newest 200 | All pull request checks passed |
| [75](https://github.com/WB-DevWorld/DonLoft/pull/75) | A command that copies files already on disk into the bucket and checks every copy | All pull request checks passed, and the staging smoke test for `b628045`. The command has not been run on staging or on real Backblaze B2 |
| [76](https://github.com/WB-DevWorld/DonLoft/pull/76) | Sign-in says the true reason when it is refused, cancelled or expired. Sessions end soon after AccessLobby ends or suspends the person, and after 2 hours without use | All pull request checks passed, browser tests included. Not yet tried by a signed-in person on staging |
| [77](https://github.com/WB-DevWorld/DonLoft/pull/77) | The smoke test checks which version staging runs, so a deploy that failed is reported | Checks passed; the first run on staging confirmed the new code |
| [78](https://github.com/WB-DevWorld/DonLoft/pull/78) | Production set-up: database backups copied off the server, a full rehearsal, an hourly production check (off until the web address is set), and the AccessLobby request ([production](../ops/production.md), [AccessLobby](../ops/accesslobby.md)) | All five of our CI jobs passed, the rehearsal included. GitGuardian reported a password in an old commit; it is a variable name, no secret. CI on `main` and the staging smoke test passed for `b4eb9c8`. Not tried on real Backblaze B2 or a real server |
| [79](https://github.com/WB-DevWorld/DonLoft/pull/79) | Website and workspace pages improved; on a real server they say only what is true | All pull request checks passed. The staging smoke test passed for `b077e7a` |
| [81](https://github.com/WB-DevWorld/DonLoft/pull/81) | Other apps can keep files in DonLoft, signed in with AccessLobby ([guide](../31-apps.md)) | All pull request checks passed. The staging smoke test passed for `b077e7a`. CI on `main` passed too. No real app has connected; the tests use a stand-in for AccessLobby |
| [83](https://github.com/WB-DevWorld/DonLoft/pull/83) | Safer sharing, email invitations and withdrawal ([email](../ops/email.md)). Email is off until an email service is set | All pull request checks passed; CI on `main` and the staging smoke test passed for `c30981d`. No real email has been sent |

## Outstanding

- Teams and organization workspaces, developer, team, operations, cost and profit pages, billing and app handoffs are still simulations. The owner's rule of 17 December is that every page works on the real server before real users.
- Uploaded files on staging's disk are not backed up; only the database is.
- The staging server is shared. Other teams reported it almost full from 12:06 to 13:08 UTC on 23 December, and 14 GB free at 13:55. DonLoft released nothing in that time. A full disk stops every team's builds.
- *Not checked:* the new sign-in behaviour by a signed-in person on staging, real phones, Safari, a multi-gigabyte export, storage on real Backblaze B2.

## Blocked on the owner

| Needed | Blocks |
| --- | --- |
| The production web address and server | Any production deployment, and the AccessLobby production request |
| Backblaze B2 keys: one bucket for files, and a second one for backups with a key that cannot delete. A Cloudflare token for donloft.com | Production storage, direct uploads, off-server backups |
| An email service account with the sending domain verified ([steps](../ops/email.md)). Optional: without it the owner of a file copies the invitation link | Invitation and file request emails |
| Company name, country, address, contact emails; approval of the Terms and Privacy texts. Matlao's approved terms name BPA CETECH GLOBAL LTD in Accra; the owner has not said whether DonLoft uses the same company | Public legal pages, and the production build, which refuses drafts |
| One sign-in and sign-out on staging | Proof of the new sign-in behaviour with a real account |

## Other teams

Main branches read on 24 December, 00:32 UTC, with the Medusa, ERPNext and Tool Tracker live status files searched for DonLoft.

| Team | Read at | What it means for DonLoft |
| --- | --- | --- |
| AccessLobby | `5cacb18` | Guests and suppliers of an organization now have an end date; DonLoft does not use organization access yet, so nothing changes here. Also offers 12-hour session receipts and one chosen organization per app (memberships v0.3). A move of its production to three servers is prepared, not installed. Its production still runs the 14 December release and refuses v0.3. |
| Matlao (ContentDomains) | `4c40f91` | Now has code to take plan payments through Medusa. Uses its own media storage. No DonLoft dependency for the launch. |
| [CETECH_Medusa](https://github.com/WB-DevWorld/CETECH_Medusa/blob/claude/project-thread-vemhgr/docs/handover/LAUNCH-STATUS.md) | `6a3b246` | Its record says the owner now opens the shop on three new production servers and waits for them, even past 26 December. Asks nothing of DonLoft. |
| [ERPNext](https://github.com/WB-DevWorld/CETECH-ERPNext/blob/claude/launch-status/docs/status/LAUNCH_STATUS.md), commerce bridge, PIM | `9199d47`, `398bd82`, `ca29352` | Shop launch. Product pictures now go to their own shared picture store on Cloudflare R2, not to DonLoft. No dependency found. |
| [Tool Tracker](https://github.com/WB-DevWorld/Tool-Tracker/blob/claude/project-thread-7tqevz/docs/handoff/LAUNCH-STATUS.md) | `dba96e4` | Its file attachments through DonLoft are built against stand-ins (its PR 65, open, off by default) and wait for the owner's review. They are not part of its 26 December launch. Next: register it as a service in AccessLobby and connect it in DonLoft. |
| POII, Monitoring-Stack | `c6d5c75`, `ba51b2a` | No dependency found. Monitoring does not watch DonLoft. |

**DonLoft needs from others:** from AccessLobby, a production client for DonLoft. The owner approved it on 23 December. The [request](../ops/accesslobby.md#register-donloft-on-accesslobby-production) is written and waits only for the production web address. Team workspaces in production also need AccessLobby to update its production release, because they read the chosen organization through memberships v0.3, which its 14 December release does not have. Until then the Team page there says team workspaces are not ready; personal workspaces are not affected. Apps need the same update, because that release has no sign-in for apps.

**Others need from DonLoft:** Tool Tracker needs access for other apps, for its attachments. App access is merged (PR 81); Tool Tracker can start on staging from the [guide](../31-apps.md): it registers the app in AccessLobby staging, a reviewer approves it, and its owner connects it on the Developers page. No other request was found.

## Update log

- 24 December, 00:32 UTC: PR 83 (safer sharing) merged; CI on `main` and staging passed for `c30981d`. Tool Tracker has built its attachments on DonLoft's app access. No other team has a new request.
- 24 December, 00:01 UTC: staging passed at 23:48 UTC on 23 December with pages and app access (`b077e7a`). Teams, sharing and usage still wait in GitHub's test queue.
- 23 December, 23:32 UTC: PR 81 (app access) merged as `b077e7a`. CI on `main` and staging passed for `b4eb9c8`. Other teams read again; no new request.
- 23 December, 23:24 UTC: PR 79 (pages) merged as `e660e19`. GitHub's test queue is long, so staging is not yet confirmed on the new code.
- 23 December, 23:13 UTC: team workspaces (PR 82) wait for their checks. In production they need a newer AccessLobby release; added to what DonLoft needs from others.
- 23 December, 23:07 UTC: PR 78 (production set-up) merged as `b4eb9c8` after its checks passed. Pull requests 79 to 83 are open for the other five pieces. Other teams read again; no new request.
- 23 December, 22:44 UTC: other teams read again; no new request. PR 78 (production set-up) waits for its checks.
- 23 December, 22:44 UTC: the owner approved the recommendations; five builds started. Production set-up rehearsed on a throwaway computer. AccessLobby production request written.
- 23 December, 21:32 UTC: other teams read again. The shop launch may move past 26 December for new servers; DonLoft does not depend on it. No new request for DonLoft.
- 23 December, 20:32 UTC: other teams read again; no new request for DonLoft. Last staging check: 19:00 UTC, passed.

## How this file is updated

- During active work: every 15 minutes, with a review of the other repositories every 30 minutes. Otherwise an hourly scheduled run does both; hourly is the shortest schedule available.
- Every update has its date and time and says only what was verified. Keep the last ten log lines; Git has the rest.
- Updates go to the live copy first and reach `main` with the next merge, so a status note does not release to staging. `docs/` is also left out of the staging images.
