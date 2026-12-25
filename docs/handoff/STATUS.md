# DonLoft launch status

**Live copy: [on the working branch](https://github.com/WB-DevWorld/DonLoft/blob/claude/project-thread-95hy5z/docs/handoff/STATUS.md)**, updated every 15 minutes while work is under way. `main` gets a copy with each merge.

**Updated: 24 December 2026, 22:07 UTC** · main `726a0d2`

**Not ready for real users.** Staging works and is healthy. A production launch waits for the owner's items below. Items marked *not checked* have no evidence yet.

## What DonLoft owns

The file workspace (private files, versions, sharing, links, galleries, file requests, comments, trash, export), its storage, photo sizes, file-change webhooks, and its own permissions and quotas. AccessLobby owns who a person is. Shop, payments and stock belong to other teams.

## Live versions

| Environment | Running | Evidence |
| --- | --- | --- |
| Staging (`staging.donloft.com`, password gate, AccessLobby sign-in) | `726a0d2` (`main`), deployed by Dokploy on each merge | Read on the server on 24 December, 21:56 UTC: the API and the site run the code of `726a0d2`, all four containers are healthy, backups are fine. The [last full outside check](https://github.com/WB-DevWorld/DonLoft/actions/runs/51662257745), at 20:33 UTC, was on the version before |
| Production | Nothing deployed | [Production kit](../ops/production.md) is prepared; none of its seven gates is closed |

## Completed

On the real server and tested in CI: AccessLobby sign-in, resumable uploads, versions, trash, sharing, invitation and review links, public pages, galleries, file requests, comments, activity, photo sizes, offline copies, full export, version credits, webhooks, limits, metrics, nightly backups with a weekly restore check, team workspaces, storage for other apps, usage, plan limits, costs and profit. Details: [implementation status](IMPLEMENTATION_STATUS.md).

CI on `main` passed for `d4bb535`: web and API tests, browser journeys, backup tests, the staging stack and the production rehearsal.

## In progress

On 24 December, 08:33 UTC, the owner asked for everything in ten design documents to be built. Each piece goes to staging first and is merged when its checks pass. No one has yet used the earlier work signed in on staging.

| Work | State |
| --- | --- |
| Video clips, audio and PDF previews for apps | [119](https://github.com/WB-DevWorld/DonLoft/pull/119): in the joined branch |
| The knowledge base covers the new pieces, and a missing document stops a merge | [116](https://github.com/WB-DevWorld/DonLoft/pull/116): in the joined branch |
| A size limit on every container's log. Images built in GitHub, a backup before each update and a way back: prepared, not switched on | [124](https://github.com/WB-DevWorld/DonLoft/pull/124): in the joined branch |
| Withdrawn access stays closed after a restore, also when the database itself was lost | [125](https://github.com/WB-DevWorld/DonLoft/pull/125): in the joined branch |
| Moved files stay as long as backups need them; a sample of the stored files is read again every day | [126](https://github.com/WB-DevWorld/DonLoft/pull/126): in the joined branch |
| Emails when an account closes, once email is on; stricter production settings | [127](https://github.com/WB-DevWorld/DonLoft/pull/127): in the joined branch |
| Small pictures for all photos, never the whole original | [128](https://github.com/WB-DevWorld/DonLoft/pull/128): in the joined branch |

These seven are joined in one branch, so that they are checked in full once and staging builds once. On our machine all 267 web tests, 368 API tests and both backup tests pass on the joined code (the API tests ran before the last piece, 124, went in; it changes nothing in the API). GitHub's full checks come next. The owner said again at 21:35 UTC that pending pull requests are to be merged, for the next eight hours. The merge waits for green checks, for more than 10 GB free on the shared staging server, and for a slot agreed with the other teams. Nothing is deployed on 25 December from 06:00 to 09:00 UTC, or on 26 December from 08:00 to 14:00 UTC.

### Signed-in check of staging

The owner began connecting and checking AccessLobby sign-in on staging at 12:01 UTC on 24 December. At 16:17 UTC the owner was stuck at the first step: "Continue with AccessLobby" was grey, without a message. The page asked the server once how to sign in, and stayed that way when the answer was refused or did not come. We could repeat it with a page opened from the browser's own copy when the staging password is missing; that this is what happened to the owner is likely, not confirmed. The fix is on staging since 21:45 UTC ([120](https://github.com/WB-DevWorld/DonLoft/pull/120)); the owner has not tried it yet. At 18:14 UTC the direct sign-in address opened for the owner, but AccessLobby refused the account ("denied"). By DonLoft's code that means the account has no current access to DonLoft on AccessLobby staging, where only listed accounts may enter; the server's log was not read. The owner has the steps to give that account access. The rest of the walk has no result yet.

| Checked before it | Result |
| --- | --- |
| AccessLobby staging, from outside | It runs `a83a82f`. It knows DonLoft, opens "Sign in to DonLoft Staging", refuses a wrong return address, and has every address DonLoft calls |
| DonLoft's code at `18a9bc7` with AccessLobby's own API code at `a83a82f`, on a test machine | All 25 steps passed, and again at 15:35 UTC with `850da10` and AccessLobby's next version, `3538be0`, which its staging does not run yet: sign-in and its refusals, session checks, suspension, choosing an organization, a team workspace, a member joining and leaving, token renewal, an app signing in and being stopped, operator access, signing out of all apps |
| What that test does not prove | The sign-in server was a stand-in, not Keycloak, and nothing was clicked. Some of AccessLobby's records were written straight into its test database |

## Merged on 23 and 24 December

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
| [80](https://github.com/WB-DevWorld/DonLoft/pull/80) | Usage, plan limits, costs and profit from real data, for named operators only ([guide](../31-usage-and-plans.md)) | All pull request checks passed |
| [82](https://github.com/WB-DevWorld/DonLoft/pull/82), [87](https://github.com/WB-DevWorld/DonLoft/pull/87) | Team workspaces, owned by AccessLobby organizations, and who can open a team's files said plainly | All pull request checks passed; CI on `main` and the staging smoke test passed for `01b7bc1`. No real person has chosen an organization on staging |
| [85](https://github.com/WB-DevWorld/DonLoft/pull/85), [86](https://github.com/WB-DevWorld/DonLoft/pull/86) | A steadier browser test; sharing, storage, developer and operations pages improved | All pull request checks passed |
| [84](https://github.com/WB-DevWorld/DonLoft/pull/84) | Lessons for other teams and AI agents ([start here](../knowledge/README.md)) | Documents only; the checks that ran passed |
| [88](https://github.com/WB-DevWorld/DonLoft/pull/88) | Production steps brought up to date; people who may not connect apps see the ID to send | All pull request checks passed. CI on `main` and the staging smoke test passed for `becd962` |
| [89](https://github.com/WB-DevWorld/DonLoft/pull/89), [92](https://github.com/WB-DevWorld/DonLoft/pull/92) | Main page code split into smaller parts, with named commands | All pull request checks passed; CI on `main` and the staging smoke test passed for `c266773` |
| [91](https://github.com/WB-DevWorld/DonLoft/pull/91) | Withdrawn access stays closed after a restore; stray storage is reported | Same |
| [90](https://github.com/WB-DevWorld/DonLoft/pull/90) | The Apps page is real: a person can give a file to a connected app | All pull request checks passed. CI on `main` and the staging smoke test passed for `1cf353a`. No real app has connected |
| [93](https://github.com/WB-DevWorld/DonLoft/pull/93), [95](https://github.com/WB-DevWorld/DonLoft/pull/95) | A [load test](../ops/load.md) and the faults it found: uploads at the same moment could fail, very large workspaces opened slowly, limits were too low for shared addresses. The browser tests also run in WebKit, the engine Safari uses | All pull request checks passed; CI on `main` and the staging smoke test passed for `1fc50fe` |
| [96](https://github.com/WB-DevWorld/DonLoft/pull/96) | A Cloudflare worker for media sizes, switched off | All pull request checks passed |
| [97](https://github.com/WB-DevWorld/DonLoft/pull/97) | Shared files kept out of search engines | Same |
| [98](https://github.com/WB-DevWorld/DonLoft/pull/98), [105](https://github.com/WB-DevWorld/DonLoft/pull/105) | Abuse reports, blocking, support look-up, readable audit records and their staff pages | CI on `main` and the staging smoke test passed for `1212f1c` |
| [99](https://github.com/WB-DevWorld/DonLoft/pull/99) | Files that are evidence can't be deleted for good | All pull request checks passed |
| [100](https://github.com/WB-DevWorld/DonLoft/pull/100) | Review links with passwords, download limits and counts, several per file | CI on `main` and the staging smoke test passed for `bf9a7ec` |
| [101](https://github.com/WB-DevWorld/DonLoft/pull/101) | An owner can copy a workspace to their own storage | All pull request checks passed; CI on `main` passed for `4304915` |
| [106](https://github.com/WB-DevWorld/DonLoft/pull/106) | A withdrawal is said to be done only once the server agrees; an experience standard | CI on `main` and the staging smoke test passed for `9a04db0` |
| [104](https://github.com/WB-DevWorld/DonLoft/pull/104) | Limits on earlier versions, Trash time per plan, temporary app files | The staging smoke test passed for `b60248a`, and CI on `main` too |
| [102](https://github.com/WB-DevWorld/DonLoft/pull/102) | A kit and a file picker for other apps, record links and an event list | All pull request checks passed; the staging smoke test passed for `2b56bd5`. CI on `main` passed too. No real app has used it |
| [108](https://github.com/WB-DevWorld/DonLoft/pull/108) | Uploads are checked before anyone can open or share them: real file type, disguised programs, archive bombs. A virus scanner is included but off ([file safety](../33-file-safety.md)) | All pull request checks passed, one of them against the real ClamAV scanner with the standard test virus. The staging smoke test and CI on `main` passed for `ea4fb4a`. The scanner is off on staging |
| [110](https://github.com/WB-DevWorld/DonLoft/pull/110) | Several storage providers at once, by rule, with second copies and health checks | All pull request checks passed, with a stand-in for storage; no real provider has been used. The staging smoke test passed for `e147c07`, which contains it; CI on `main` passed for `d2d2891` |
| [111](https://github.com/WB-DevWorld/DonLoft/pull/111) | One [index](../../PROJECT_KNOWLEDGE_INDEX.md) for all project documents, rules that keep it true, and a check for broken links | Documents and a check only; the checks that ran passed |
| [109](https://github.com/WB-DevWorld/DonLoft/pull/109) | Public pages: settings, embedding, view counts, a daily ceiling | All pull request checks passed. The staging smoke test passed for `18a9bc7`, which contains it; CI on `main` passed too |
| [112](https://github.com/WB-DevWorld/DonLoft/pull/112), [113](https://github.com/WB-DevWorld/DonLoft/pull/113) | The knowledge base describes the several storages, and the guide describes public pages | Documents only; the checks that ran passed. CI on `main` and the staging smoke test passed for `4f8f1bb` |
| [103](https://github.com/WB-DevWorld/DonLoft/pull/103) | Media addresses for apps: signed and public photo sizes, profiles and keys | All pull request checks passed. CI on `main` and the staging smoke test passed for `2eb667f`. No real app has used it |
| [107](https://github.com/WB-DevWorld/DonLoft/pull/107) | Shared folders, asking for access, and handing over when someone leaves a team | All pull request checks passed; the staging smoke test passed for `7d536d8`. CI on `main` failed for it in one test of 103's media addresses. The fault is in the test: it spoils a signature by writing an "A" first, and 1 in 64 already starts with "A". The code is right; the test will be corrected with the video clips. CI passed on the next release, `d4bb535` |
| [117](https://github.com/WB-DevWorld/DonLoft/pull/117) | A restored backup keeps ended media access ended | All pull request checks passed. The staging smoke test passed for `d7c6ddd` |
| [114](https://github.com/WB-DevWorld/DonLoft/pull/114) | People can close their DonLoft account, with 30 days to change their mind | All pull request checks passed. The staging smoke test passed for `d4bb535`, which contains 117 too; CI on `main` passed too |
| [120](https://github.com/WB-DevWorld/DonLoft/pull/120) | The sign-in button always works and says what is wrong; "Use another account"; operators can change the daily limit for links and public pages (115); staging builds leave less behind; the staging check fails when staging fails | All full checks passed. On staging since 21:45 UTC, read on the server at 21:56: the right version, healthy, no errors. The outside check and CI on `main` still wait for a machine at GitHub |
| [123](https://github.com/WB-DevWorld/DonLoft/pull/123) | [Files on product pages](../34-product-files.md): what the teams agreed | Documents only; the checks that ran passed. The owner has not approved it |

## Next steps

1. When a reading shows more than 10 GB free on the staging server and the checks are green, merge the joined branch, then check staging.
2. Read the other teams' records and answer what they ask of DonLoft.
3. Once the owner has given the web address, server and keys: send the AccessLobby production request, set up storage and off-server backups, then deploy production by its [seven gates](../ops/production.md).
4. After the signed-in walk through staging, fix what it shows.
5. After the launch: build the images in GitHub, so that nothing is built on the staging server, and limit log sizes in our own files.

## Decisions

| Date | Decision | By |
| --- | --- | --- |
| 24 December | Finished, tested work is merged as soon as it is safe, one piece at a time. This record is kept on GitHub and on the owner's computer | Owner |
| 24 December | Everything in the ten design documents is to be built, staging first | Owner |
| 23 December | DonLoft uses AccessLobby for people, organizations and apps; it has no logins of its own | Owner |
| 23 December | Launch day is 26 December | Owner |
| 24 December | The virus scanner is in the code but off until switched on | Team |
| 24 December | TypeScript 7 waits: the API's settings do not work with it yet | Team |

Older and technical decisions: [technical decisions](../knowledge/TECHNICAL_DECISIONS.md).

## Outstanding

- Payments are not built: plans have limits, no prices.
- Uploaded files on staging's disk are not backed up; only the database is.
- **The shared staging server is short of space: 9.6 GB free at 21:56 UTC on 24 December**, after our build, which took about 0.9 GB. Two teams moved old backups to the server's new second disk. It had 5.2 GB at 12:36 and 17.7 GB at 13:04 after a clean-up. All teams on it are agreeing one plan in [AccessLobby issue 367](https://github.com/WB-DevWorld/AccessLobby/issues/367): builds that can wait do wait below 10 GB. At 15:25 the owner allowed one trim of the shared build cache today; more space was free half an hour later, but we have not seen it reported as done. PR 120 repairs DonLoft's part.
- *Not checked:* the new sign-in behaviour by a signed-in person on staging, real phones, Safari itself, a multi-gigabyte export, storage on real Backblaze B2, a real app, a real email, a team workspace with a real organization.

## Blocked on the owner

| Needed | Blocks |
| --- | --- |
| The production web address and server | Any production deployment, and the AccessLobby production request |
| Backblaze B2 keys: one bucket for files, and a second one for backups with a key that cannot delete. A Cloudflare token for donloft.com | Production storage, direct uploads, off-server backups |
| An email service account with the sending domain verified ([steps](../ops/email.md)). Optional: without it the owner of a file copies the invitation link | Invitation and file request emails |
| Company name, country, address, contact emails; approval of the Terms and Privacy texts. Matlao's approved terms name BPA CETECH GLOBAL LTD in Accra; the owner has not said whether DonLoft uses the same company | Public legal pages, and the production build, which refuses drafts |
| Optional: the virus scanner switched on in Dokploy, after reading the staging server's free memory. It uses about 1 GB of memory at rest, may use up to 3 GB, and about 1 GB of disk ([steps](../33-file-safety.md)) | Virus scanning on staging; the other file checks work without it |
| Optional: "Watch Paths" on DonLoft's staging service in Dokploy, so that a documents-only merge does not build there | Less use of the shared server |
| Access to DonLoft on AccessLobby staging for the account the owner uses, then one signed-in walk through staging: sign in, choose an organization, open the team workspace, share a file, sign out | Proof of sign-in and team workspaces with a real account |

## Other teams

Main branches read on 24 December, 22:07 UTC, with the Medusa, ERPNext and Tool Tracker live status files searched for DonLoft.

| Team | Read at | What it means for DonLoft |
| --- | --- | --- |
| AccessLobby | `6be8a2e` | Guests and suppliers of an organization now have an end date; DonLoft asks AccessLobby who belongs to a team, so an ended guest loses the team. Also offers 12-hour session receipts and one chosen organization per app (memberships v0.3). A move of its production to three servers is prepared, not installed. Its production still runs the 14 December release and refuses v0.3. |
| Matlao (ContentDomains) | `d27ebe0` | Now has code to take plan payments through Medusa. Uses its own media storage. No DonLoft dependency for the launch. |
| [CETECH_Medusa](https://github.com/WB-DevWorld/CETECH_Medusa/blob/claude/project-thread-vemhgr/docs/handover/LAUNCH-STATUS.md) | `1e249a5` | Its record says the owner moved the opening of the Matlao and CETECH shops to Monday 28 December (17:21 UTC, 24 December); it says nothing about DonLoft, whose date stays 26 December. The shop launches on three new production servers, which are set up and passed their crash tests; the shop itself is not open yet. Asks nothing of DonLoft. |
| [ERPNext](https://github.com/WB-DevWorld/CETECH-ERPNext/blob/claude/launch-status/docs/status/LAUNCH_STATUS.md), commerce bridge, PIM | `de08738`, `819717e`, `a7a4b03` | Shop launch. Product pictures now go to their own shared picture store on Cloudflare R2, not to DonLoft. No dependency found. |
| [Tool Tracker](https://github.com/WB-DevWorld/Tool-Tracker/blob/claude/project-thread-7tqevz/docs/handoff/LAUNCH-STATUS.md) | `c237ee7` | By its own record, the owner signed in to its staging with AccessLobby at 13:04 UTC on 24 December, and it worked. Its file attachments through DonLoft are merged, off until connected, and not part of its launch. Next for DonLoft: its registration as a service, then the connection on our Developers page. |
| POII, Monitoring-Stack | `9588fc1`, `d22eebc` | No dependency found. Monitoring does not watch DonLoft. |

**Dependencies: what DonLoft needs from others**

| Team | Needed | Asked |
| --- | --- | --- |
| AccessLobby | A production release with memberships v0.3 (team workspaces) and sign-in for services (connected apps). Its 14 December release has neither; personal workspaces work without them. Later: a notice when a membership ends, so that review links close at once | [Issue 346](https://github.com/WB-DevWorld/AccessLobby/issues/346), 24 December. AccessLobby answered at 12:34 UTC: both will be in its next production release, which has no date. Not for the 26th |
| AccessLobby | A production client for DonLoft. The [request](../ops/accesslobby.md#register-donloft-on-accesslobby-production) is written; the owner sends it once the web address is known | Same issue |
| AccessLobby | A way to learn that an account ended for good, or that a membership ended. AccessLobby is building a check that DonLoft's server can ask; it is not merged there yet. DonLoft builds against it once it is on staging. Until then DonLoft staff close such an account on request | [Issue 346, our answer](https://github.com/WB-DevWorld/AccessLobby/issues/346#issuecomment-8033591817), 24 December. Not for the 26th |
| Tool Tracker | For file storage: a key made on its staging server, registration as a service with Read and change access by the account that owns DonLoft in AccessLobby staging, approval by a second person who reviews there, then the owner connects its ID on the Developers page. Its own sign-in is separate and works on staging | [Comment on its PR 65](https://github.com/WB-DevWorld/Tool-Tracker/pull/65#issuecomment-8017410162), 24 December |
| CETECH_Medusa | Remove its older images on the shared staging server, about 3.8 GB, if they can go. No longer urgent | [Issue 72](https://github.com/WB-DevWorld/CETECH_Medusa/issues/72), 24 December |
| Monitoring-Stack | An outside check of staging's `/health` | [Issue 3](https://github.com/WB-DevWorld/Monitoring-Stack/issues/3), 24 December |

**Others need from DonLoft:** Tool Tracker's storage is ready on staging ([guide](../31-apps.md)). We read its client code against our API and found nothing to change. No other request was found. To ask DonLoft for something, open an issue here.

## Update log

- 24 December, 22:07 UTC: seven waiting pull requests (116, 119, 124 to 128) are joined in one branch and tested on our machine; GitHub's full checks follow. The staging server has 9.6 GB free, so nothing merges yet. GitHub's machines are shared by all our teams and slow tonight.
- 24 December, 21:58 UTC: PRs 120 and 123 are live on staging since 21:45, read on the server at 21:56. 9.6 GB is free there, so the next merge waits for more than 10 GB. GitHub is not stuck, as we wrote before: all our teams share a limited number of machines, and about 127 jobs waited at 21:57.
- 24 December, 21:55 UTC: PR 120 merged at 21:33 and 123 at 21:44. The text of 120 told GitHub and Dokploy to skip the build, so 123 starts it. Staging is not confirmed yet: GitHub's machines have been stuck for all our teams since about 21:40, and our check waits with them. Other teams read again: they agreed on the storage plan and take turns on the staging server; no new request.
- 24 December, 20:33 UTC: after the crash, AccessLobby's staging answers again: its API, website and the sign-in page for DonLoft were checked at 20:32. All ten DonLoft staging checks passed at 20:33. Nobody has signed in with an account since. Merges wait for 10 GB free; PR 120 goes first, alone. Other teams read again; no new request.
- 24 December, 20:17 UTC: the shared staging server's Docker crashed at 20:01 (another team's command) and 71 containers stopped, DonLoft's too. Nothing was deleted, by that team's record. DonLoft's containers run again since 20:13; all ten staging checks passed at 20:16. AccessLobby's staging still answers 404, so nobody can sign in. Merges and deployments are on hold. We also found that our staging check marked itself passed even when it failed; the fix is in PR 120. The logs of all earlier passed runs were read: only the one at 20:12, during the outage, was wrong.
- 24 December, 19:32 UTC: other teams read again; no new request. The update of the staging server's deployment tool finished at 18:49. PR 120 stays ready and waits for the clean-up at 23:50 UTC and 10 GB free. All teams, DonLoft included, agree on the storage plan in AccessLobby issue 367. No news yet from the owner about access to DonLoft on AccessLobby staging.
- 24 December, 18:49 UTC: every full check passed on PR 120 with "Use another account". The shared staging server is under its 10 GB floor (8.9 GB at 18:06), so merges stay on hold. The owner made AccessLobby's team responsible for that server, and each team moves its builds to GitHub after its launch. Other teams read again.
- 24 December, 18:30 UTC: the owner's account was refused by AccessLobby staging; the steps that give it access are with the owner. PR 120 also lets a refused person use another account. No merge or deployment from 18:40 until AccessLobby has finished updating Dokploy.
- 24 December, 17:32 UTC: other teams read again; no new request. The shops' opening moved to 28 December, by Medusa's record. No report from the owner's walk through staging since 16:17. Merges still wait for 23:50 UTC.
- 24 December, 16:57 UTC: every full check passed on PR 120 with the sign-in fix, WebKit included. It waits for the clean-up at 23:50 UTC.

## How this file is updated

- During active work: every 15 minutes, with a review of the other repositories every 30 minutes. Otherwise an hourly scheduled run does both; hourly is the shortest schedule available.
- The owner's computer has a copy, `LAUNCH-STATUS.md`, that says when it was last matched. GitHub leads: the copy catches up when that computer is on.
- Every update has its date and time and says only what was verified. Keep the last ten log lines; Git has the rest.
- Updates go to the live copy first and reach `main` with the next merge, so a status note does not release to staging. `docs/` is also left out of the staging images.
