# DonLoft launch status

**Live copy: [on the working branch](https://github.com/WB-DevWorld/DonLoft/blob/claude/project-thread-95hy5z/docs/handoff/STATUS.md)**, updated every 15 minutes while work is under way. `main` gets a copy with each merge.

**Updated: 2 January 2027, 10:33 UTC** · main `6493d22`

**Opening day: not set. DonLoft opens on its own and no longer waits for the shops** (the owner's answer on 28 December, 09:13 UTC). It gets a date once the web address, server, storage keys, company details and the owner's signed-in test are done; see [Blocked on the owner](#blocked-on-the-owner).

**Not ready for real users.** Staging works and is healthy. A production launch waits for the owner's items below. Items marked *not checked* have no evidence yet.

## What DonLoft owns

The file workspace (private files, versions, sharing, links, galleries, file requests, comments, trash, export), its storage, photo sizes, file-change webhooks, and its own permissions and quotas. AccessLobby owns who a person is. Shop, payments and stock belong to other teams.

## Live versions

| Environment | Running | Evidence |
| --- | --- | --- |
| Staging (`staging.donloft.com`, password gate, AccessLobby sign-in) | `6493d22` (`main`), deployed by Dokploy on each merge | The [outside check](https://github.com/WB-DevWorld/DonLoft/actions/runs/53266712086) passed all eleven points on 2 January, 07:33 UTC: the API and the site run `6493d22`, sign-in is on, the backups restore, and they can be watched. Not read on the server itself |
| Production | Nothing deployed | [Production kit](../ops/production.md) is prepared; none of its nine gates is closed |

## Completed

On the real server and tested in CI: AccessLobby sign-in, resumable uploads, versions, trash, sharing, invitation and review links, public pages, galleries, file requests, comments, activity, photo sizes, offline copies, full export, version credits, webhooks, limits, metrics, nightly backups with a weekly restore check, team workspaces, storage for other apps, usage, plan limits, costs and profit. Details: [implementation status](IMPLEMENTATION_STATUS.md).

All full checks passed on `fe5f7d7`, the same files as `6493d22`.

## In progress

On 24 December, 08:33 UTC, the owner asked for everything in ten design documents to be built. Each piece goes to staging first and is merged when its checks pass. No one has yet used the earlier work signed in on staging.

| Work | State |
| --- | --- |
| Audit of the whole project | Asked by the owner on 31 December, 15:53 UTC: business, technology and decisions compared with each other, documents only. New features and design changes wait for it |
| Speed of every main step | Targets: main content within 2.5 seconds, a sign within 0.2 seconds of a press, its result within about 1 second, 2 at most. Measured on a test machine on 31 December: most steps meet them. The repairs for the rest are begun and wait for the audit |
| iPhone photos and HEVC video, off by default | [132](https://github.com/WB-DevWorld/DonLoft/pull/132): waits for the owner's answer on the licence |

### Signed-in check of staging

The owner began connecting and checking AccessLobby sign-in on staging at 12:01 UTC on 24 December. At 16:17 UTC the owner was stuck at the first step: "Continue with AccessLobby" was grey, without a message. The page asked the server once how to sign in, and stayed that way when the answer was refused or did not come. We could repeat it with a page opened from the browser's own copy when the staging password is missing; that this is what happened to the owner is likely, not confirmed. The fix is on staging since 21:45 UTC ([120](https://github.com/WB-DevWorld/DonLoft/pull/120)); the owner has not tried it yet. At 18:14 UTC the direct sign-in address opened for the owner, but AccessLobby refused the account ("denied"). By DonLoft's code that means the account has no current access to DonLoft on AccessLobby staging, where only listed accounts may enter; the server's log was not read. The owner has the steps to give that account access. The rest of the walk has no result yet.

| Checked before it | Result |
| --- | --- |
| AccessLobby staging, from outside | On 24 December: It knows DonLoft, opens "Sign in to DonLoft Staging", refuses a wrong return address, and has every address DonLoft calls |
| DonLoft `73c3235` with AccessLobby's own API code at `0a93b41`, on a test machine | All 30 steps passed on 29 December, 13:33 UTC: sign-in, refusal without access, team workspaces, leaving, suspension of a person and of an organization, apps, operators and sign-out |
| What that test does not prove | The sign-in server was a stand-in, not Keycloak, and nothing was clicked. Some of AccessLobby's records were written straight into its test database |

## Merged from 23 December to 1 January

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
| [130](https://github.com/WB-DevWorld/DonLoft/pull/130) | [116](https://github.com/WB-DevWorld/DonLoft/pull/116), [119](https://github.com/WB-DevWorld/DonLoft/pull/119) and [124](https://github.com/WB-DevWorld/DonLoft/pull/124) to [129](https://github.com/WB-DevWorld/DonLoft/pull/129) in one build: previews of videos, sound and PDFs for apps; withdrawn access stays closed even when the database was lost; moved files stay as long as backups need them; emails when an account closes, once email is on; small pictures for all photos; a size limit on every log. Images built in GitHub and a way back are prepared, not switched on | All eight full checks passed on `c1989d3`. CI on `main` and the staging check passed for `b017a5f` |
| [140](https://github.com/WB-DevWorld/DonLoft/pull/140) | [131](https://github.com/WB-DevWorld/DonLoft/pull/131), [133](https://github.com/WB-DevWorld/DonLoft/pull/133), [134](https://github.com/WB-DevWorld/DonLoft/pull/134), [135](https://github.com/WB-DevWorld/DonLoft/pull/135), [138](https://github.com/WB-DevWorld/DonLoft/pull/138) and [139](https://github.com/WB-DevWorld/DonLoft/pull/139) in one build: stricter rules for sensitive files; department folders; a damaged file is served from its good second copy; AccessLobby is asked who closed their account, off until its key is set; the shops of one connected app kept apart; lessons and product files. Also: an email address never becomes the name others see, and the whole file menu fits a laptop screen | All eight full checks passed on `68b3782`. The [outside check](https://github.com/WB-DevWorld/DonLoft/actions/runs/51996473253) of staging passed all ten points for `4c8fdae`. No signed-in person has used it on staging |
| [142](https://github.com/WB-DevWorld/DonLoft/pull/142) | [141](https://github.com/WB-DevWorld/DonLoft/pull/141): a started sign-in lasts 45 minutes, so a new person has time to open the confirmation email. The [steps against robots](../ops/production.md#robots), a load test with many addresses, and new lessons | All eight full checks passed on `14439a1`. CI on `main` and the [outside check](https://github.com/WB-DevWorld/DonLoft/actions/runs/52035565494) of staging passed for `d0550e5` |
| [145](https://github.com/WB-DevWorld/DonLoft/pull/145) | [143](https://github.com/WB-DevWorld/DonLoft/pull/143), [144](https://github.com/WB-DevWorld/DonLoft/pull/144), [146](https://github.com/WB-DevWorld/DonLoft/pull/146), [147](https://github.com/WB-DevWorld/DonLoft/pull/147) and [148](https://github.com/WB-DevWorld/DonLoft/pull/148) in one build: the API survives a database restart; large files in file requests; several files in one link; client approval; no demo wording on a connected site. Also production's storage in one step, deleted files recoverable for 30 days, and a failed restore no longer writes people's data to a log | All eight full checks passed on `4aa2dfb`, and all 25 steps with AccessLobby's code at `c35e2fb`. The [outside check](https://github.com/WB-DevWorld/DonLoft/actions/runs/52308410161) of staging passed for `a6adaaa`. No signed-in person has used it on staging; storage was not tried on real Backblaze B2 |
| [156](https://github.com/WB-DevWorld/DonLoft/pull/156) | [149](https://github.com/WB-DevWorld/DonLoft/pull/149), [150](https://github.com/WB-DevWorld/DonLoft/pull/150), [152](https://github.com/WB-DevWorld/DonLoft/pull/152), [153](https://github.com/WB-DevWorld/DonLoft/pull/153), [154](https://github.com/WB-DevWorld/DonLoft/pull/154), [155](https://github.com/WB-DevWorld/DonLoft/pull/155) and [157](https://github.com/WB-DevWorld/DonLoft/pull/157) in one build: what waits for a person on Home, one Send panel, a shorter menu, search inside files, receipts and a page for a client, faster opening, public pages with their own addresses, fuller weekly totals. The document service stays off | All full checks passed on `78ee6fe`, and the [outside check](https://github.com/WB-DevWorld/DonLoft/actions/runs/52435711376) for `575ce5a`. No signed-in person has tried it on staging |
| [159](https://github.com/WB-DevWorld/DonLoft/pull/159) | [160](https://github.com/WB-DevWorld/DonLoft/pull/160) and [161](https://github.com/WB-DevWorld/DonLoft/pull/161) in one build: a file uploaded in the first seconds after opening is always listed (a fault of 156), the Send panel can ask for approval, answers about several files wait on Home. [Hourly backups for production](../ops/production-storage.md#backups-every-hour), not switched on, and a failed database update no longer prints people's data | All full checks passed on `2ffb614`, the rehearsal of the production set-up included, and the [outside check](https://github.com/WB-DevWorld/DonLoft/actions/runs/52449121403) for `73c3235` |
| [164](https://github.com/WB-DevWorld/DonLoft/pull/164) | [162](https://github.com/WB-DevWorld/DonLoft/pull/162) and [163](https://github.com/WB-DevWorld/DonLoft/pull/163) in one build: `/health/backups/ok` tells a watcher outside GitHub when backups stop, amounts with a comma are no longer misread on the operator pages, the API no longer closes an idle connection before the web server does, and lessons 63 to 70. No database change | All full checks passed on `13fe5f9`, and the [outside check](https://github.com/WB-DevWorld/DonLoft/actions/runs/52665611405) for `1c36f59`. The operator pages were not opened by a signed-in person on staging |
| [165](https://github.com/WB-DevWorld/DonLoft/pull/165) | [166](https://github.com/WB-DevWorld/DonLoft/pull/166) and three repairs in one build: the API stops in time when an answer is under way, a held Enter key presses once, a failed restore says when it could not reach the database, the logo of a client page is chosen by its picture, forms say what is missing, and `/health/backups` shows the server's free disk space. No database change | All full checks passed on `e8e7672`, and the [outside check](https://github.com/WB-DevWorld/DonLoft/actions/runs/52982536313) for `67a380d`. Not walked by a signed-in person |
| [172](https://github.com/WB-DevWorld/DonLoft/pull/172) | [167](https://github.com/WB-DevWorld/DonLoft/pull/167), [170](https://github.com/WB-DevWorld/DonLoft/pull/170) and [171](https://github.com/WB-DevWorld/DonLoft/pull/171) in one build, after [168](https://github.com/WB-DevWorld/DonLoft/pull/168): newer versions of ten packages, one entry point for every session with a decision register and requirements against reality, and releases that follow every green `main`. No database change | All full checks passed on `fe5f7d7`, and the [outside check](https://github.com/WB-DevWorld/DonLoft/actions/runs/53078378550) for `6493d22` |

## Next steps

1. Signing in to the staging server works again since 26 December, 12:54 UTC (ERPNext's note).
2. Read the other teams' records and answer what they ask of DonLoft.
3. Once the owner has given the web address, server and keys: send the AccessLobby production request, set up storage and off-server backups, then deploy production by its [nine gates](../ops/production.md).
4. After the signed-in walk through staging, fix what it shows.
5. Let staging fetch images built in GitHub instead of building them (the owner said yes), and practise one step back. It needs about ten minutes of the owner in Dokploy, an agreed turn on the server, and at least 13 GB free. It did not happen in the turn of 28 December, 13:35 UTC.

6. When AccessLobby's production has them: lead a refused person to its page for asking to be let in (`/apps/enter/…`), and "Use another account" to its new page for switching accounts (`/accounts`). Both are on its staging only, and today's way keeps working.
7. Before AccessLobby lets people join two accounts (built, switched off): let a person move their own files to the account that stays. See [Closing an account](../closing-an-account.md#not-built).
8. After the pause: ask AccessLobby also about a team's organization itself (its STD-002, on its `main` since 2 January), so that a suspended organization's public pages can close. Today DonLoft asks only about people and their memberships.

## Decisions

| Date | Decision | By |
| --- | --- | --- |
| 24 December | Finished, tested work is merged as soon as it is safe, one piece at a time. This record is kept on GitHub and on the owner's computer | Owner |
| 24 December | Everything in the ten design documents is to be built, staging first | Owner |
| 23 December | DonLoft uses AccessLobby for people, organizations and apps; it has no logins of its own | Owner |
| 2 January | Everything completed on staging before the launch goes live with it; only what is not completed there may stay out | Owner |
| 1 January | Software updates get one shared, scheduled way in all projects; each keeps its own policy and release control | Owner |
| 28 December | DonLoft opens on its own date, once the owner's items are done. It no longer waits for the shops | Owner |
| 28 December | Staging switches to the images built in GitHub, after the other teams' quiet hours | Owner |
| 26 December | DonLoft opens when the Matlao and CETECH shops open, with no date yet (replaced on 28 December). Until then the waiting work is tested and merged on staging | Owner |
| 25 December | DonLoft opens on Monday 28 December (replaced on 26 December) | Owner |
| 23 December | Launch day is 26 December (replaced on 25 December) | Owner |
| 24 December | The virus scanner is in the code but off until switched on | Team |
| 24 December | TypeScript 7 waits: the API's settings do not work with it yet | Team |

Older and technical decisions: [technical decisions](../knowledge/TECHNICAL_DECISIONS.md).

## Outstanding

- Payments are not built: plans have limits, no prices.
- Uploaded files on staging's disk are not backed up; only the database is.
- **Space on the shared staging server:** 11.5 GiB free on 2 January, 07:31 UTC. `freeGiB` on `https://staging.donloft.com/health/backups` shows it, read about every five minutes, and every staging check prints it. All teams keep to one plan in [AccessLobby issue 367](https://github.com/WB-DevWorld/AccessLobby/issues/367). The nightly clean-up removes every unused image, so going back on staging means building the older version again.
- **Networks on the shared staging server:** Docker has no free address range left for a new network (AccessLobby read it on 26 December). DonLoft's network exists and stays when it is updated. If it is ever removed, it needs a fixed range to start again.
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

Main branches read on 29 December, 01:32 UTC, with the Medusa, ERPNext and Tool Tracker live status files searched for DonLoft.

| Team | Read at | What it means for DonLoft |
| --- | --- | --- |
| AccessLobby | `4333d38` | Guests and suppliers of an organization now have an end date; DonLoft asks AccessLobby who belongs to a team, so an ended guest loses the team. Also offers 12-hour session receipts and one chosen organization per app (memberships v0.3). A move of its production to three servers is prepared, not installed. Its production runs `79b9883`, with v0.3, since 28 December, 15:11 UTC (their word). |
| Matlao (ContentDomains) | `5e7031f` | Now has code to take plan payments through Medusa. Uses its own media storage. No DonLoft dependency for the launch. |
| [CETECH_Medusa](https://github.com/WB-DevWorld/CETECH_Medusa/blob/claude/project-thread-vemhgr/docs/handover/LAUNCH-STATUS.md) | `78196ec` | Refuses product pictures and documents in its own admin since 28 December. Its record says the owner moved the opening of the Matlao and CETECH shops to Monday 28 December (17:21 UTC, 24 December); On 26 December its record changed: neither shop opens on Monday, and the new date is not set. DonLoft no longer waits for them (the owner, 28 December). The shop launches on three new production servers, which are set up and passed their crash tests; the shop itself is not open yet. Asks nothing of DonLoft. |
| [ERPNext](https://github.com/WB-DevWorld/CETECH-ERPNext/blob/claude/launch-status/docs/status/LAUNCH_STATUS.md), commerce bridge, PIM | `ea6e7b7`, `84c10ad`, `511e42d` | Shop launch. Product pictures now go to their own shared picture store on Cloudflare R2, not to DonLoft. No dependency found. |
| [Tool Tracker](https://github.com/WB-DevWorld/Tool-Tracker/blob/claude/project-thread-7tqevz/docs/handoff/LAUNCH-STATUS.md) | `0e2f03b` | By its own record, the owner signed in to its staging with AccessLobby at 13:04 UTC on 24 December, and it worked. Its file attachments through DonLoft are merged, off until connected, and not part of its launch. Next for DonLoft: its registration as a service, then the connection on our Developers page. |
| POII, Monitoring-Stack | `0c41042`, `c85762b` | No dependency found. Can now warn when a backup at Backblaze is missing; useful once production runs ([how](../ops/production-storage.md#backups-every-hour)). Its monitoring asks staging's `/health` every 30 seconds since 27 December, and emails the owner after 2 minutes without a correct answer. |

**Dependencies: what DonLoft needs from others**

| Team | Needed | Asked |
| --- | --- | --- |
| AccessLobby | A production client for DonLoft. The [request](../ops/accesslobby.md#register-donloft-on-accesslobby-production) is written; the owner sends it once the web address is known | Same issue |
| AccessLobby | A way to learn that an account ended for good, or that a membership ended: their check is on staging since 25 December ([PR 374](https://github.com/WB-DevWorld/AccessLobby/pull/374)). DonLoft's side is built (134) and merged, off until its key is set. It then needs a service registered by the owner | [Issue 346](https://github.com/WB-DevWorld/AccessLobby/issues/346) |
| Tool Tracker | For file storage: a key made on its staging server, registration as a service with Read and change access by the account that owns DonLoft in AccessLobby staging, approval by a second person who reviews there, then the owner connects its ID on the Developers page. Its own sign-in is separate and works on staging | [Comment on its PR 65](https://github.com/WB-DevWorld/Tool-Tracker/pull/65#issuecomment-8017410162), 24 December |
| CETECH_Medusa | Remove its older images on the shared staging server, about 3.8 GB, if they can go. No longer urgent | [Issue 72](https://github.com/WB-DevWorld/CETECH_Medusa/issues/72), 24 December |
| Monitoring-Stack | Done on 27 December for staging's `/health`. Later `/health/backups/ok`, and production's two addresses a day before the opening | [Issue 3](https://github.com/WB-DevWorld/Monitoring-Stack/issues/3), 24 December |

**Others need from DonLoft:** Tool Tracker's storage is ready on staging ([guide](../31-apps.md)). We read its client code against our API and found nothing to change. No other request was found. To ask DonLoft for something, open an issue here.

## Update log

- 2 January, 10:33 UTC: Three packages of the lint tool had published weaknesses; repaired on the working branch for the next release. Nothing people use contains them: the check of the packages that run found none. AccessLobby is done on the shared staging server for today.
- 2 January, 07:33 UTC: All teams looked at. Outside check at 07:33: eleven of eleven, 11.5 GiB free, after builds of Matlao and Tool Tracker and ten small installs of AccessLobby. Staging's change to finished images moves from today to Sunday 3 January, 08:00 UTC, if the owner picks that hour and 13 GiB are free.
- 2 January, 04:32 UTC: AccessLobby installs on the shared staging server until about 06:00. New there: an app can ask whether an organization is suspended; noted as a next step, nothing built.
- 2 January, 03:32 UTC: All teams looked at. AccessLobby's staging now tells people to download their DonLoft files before they join two accounts; joining stays switched off everywhere. Matlao built on the shared staging server at 02:46 to 03:02 and AccessLobby installs until about 06:00.
- 2 January, 00:53 UTC: The owner decided for all projects that everything completed on staging before the launch goes live. DonLoft's production release already takes exactly what staging runs; [what settings still hold back](../ops/production.md#what-the-opening-release-holds) is written down. No date, nothing goes to production now.
- 2 January, 00:13 UTC: The nightly clean-up freed 8.5 GiB on the shared staging server. Outside check at 00:12: eleven of eleven, 20.1 GiB free. DonLoft asked for a turn at 15:00 UTC today to change staging over to finished images; the owner has not picked the time yet.
- 1 January, 19:32 UTC: Matlao put a new version on the shared staging server at 18:44; 11.6 GiB free afterwards, as Medusa read it. A shared way for automatic updates in all projects is proposed ([Monitoring-Stack 16](https://github.com/WB-DevWorld/Monitoring-Stack/pull/16)); DonLoft answered there and builds none of its own.
- 1 January, 17:33 UTC: All teams looked at: nothing waits for an answer from DonLoft. Outside check at 17:33: eleven of eleven, 13.6 GiB free.
- 1 January, 13:32 UTC: All teams looked at: nothing waits for an answer from DonLoft. Outside check by hand at 10:04: eleven of eleven, 13.6 GiB free. Matlao and ERPNext gave their turns of today back, so nobody builds on the shared staging server now.
- 1 January, 09:32 UTC: All teams looked at: nothing waits for an answer from DonLoft. Outside check by hand at 08:33: eleven of eleven, 13.6 GiB free. Turns on the shared staging server today: Matlao 10:15, ERPNext 11:00; AccessLobby installs nothing this morning.

## How this file is updated

- During active work: every 15 minutes, with a review of the other repositories every 30 minutes. Otherwise an hourly scheduled run does both; hourly is the shortest schedule available.
- The owner's computer has a copy, `LAUNCH-STATUS.md`, that says when it was last matched. GitHub leads: the copy catches up when that computer is on.
- Every update has its date and time and says only what was verified. Keep the last ten log lines; Git has the rest.
- Updates go to the live copy first and reach `main` with the next merge, so a status note does not release to staging. `docs/` is also left out of the staging images.
