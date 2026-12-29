# Project history

14 to 24 December 2026. Times are UTC. Entries were checked against GitHub on 23 and 24 December; see [what this is based on](README.md#what-this-is-based-on).

## The short version

| When | What happened |
| --- | --- |
| June to December | Planning conversations and a first storage study. No code (HISTORICAL, from the owner's notes) |
| 14 to 16 December | Seven versions of a browser-only prototype, made in an AI design tool. No server, no shared Git history |
| 16 December, 23:23 | The project moved here. The owner first asked for a full review with no changes, then approved the work at 23:54 |
| 17 December, 00:06 to 00:53 | One real file went from the browser to the server and back. Then trash, sharing and sign-in |
| 17 December, 12:58 | Staging went live |
| 17 December, evening | The main workspace moved from browser data to the real server |
| 21 December | An outside review and our own second review found real defects in merged code |
| 22 December | Parallel work: storage, webhooks, backups, defects, limits, logs, code split |
| 23 December | Launch preparation, app access, production rehearsal |
| 24 December, 00:06 to 01:13 | Safer sharing, usage and costs, team workspaces and the last page checks merged |
| 24 December, 01:59 to 10:46 | Abuse reports, evidence, link limits, moving out, clean-up rules, app kit, load test, experience standard, and this knowledge base |

**Production has never been deployed** (fact, 24 December). None of the [nine gates](../ops/production.md) is closed.

## 1. The prototype, 0.1.0 to 0.3.3

- **What and why:** a clickable file workspace, so the owner could judge the product before paying for a server.
- **Approach:** a static Next.js app. Files, people, sharing and billing were simulated in the browser.
- **What changed:** seven versions, listed in [VERSIONS.md](../../VERSIONS.md). The last two added operator price and profit tools.
- **Challenges:** no shared history. Three versions had recoverable commits; four existed only as folders.
- **Outcome:** a well-tested frontend (163 tests at 0.3.3) and useful design documents, but nothing real behind it.
- **Unfinished:** the simulated consoles outlived the prototype and had to be replaced one by one.
- **Next time:** Git from the first day, and one real function before a second set of screens.

## 2. Import and first checks

- **PRs:** [PR 1](https://github.com/WB-DevWorld/DonLoft/pull/1), [PR 2](https://github.com/WB-DevWorld/DonLoft/pull/2); dependency updates [PR 3](https://github.com/WB-DevWorld/DonLoft/pull/3), [PR 5](https://github.com/WB-DevWorld/DonLoft/pull/5), [PR 12](https://github.com/WB-DevWorld/DonLoft/pull/12), [PR 25](https://github.com/WB-DevWorld/DonLoft/pull/25), [PR 26](https://github.com/WB-DevWorld/DonLoft/pull/26). [PR 4](https://github.com/WB-DevWorld/DonLoft/pull/4), [PR 6](https://github.com/WB-DevWorld/DonLoft/pull/6), [PR 7](https://github.com/WB-DevWorld/DonLoft/pull/7), [PR 9](https://github.com/WB-DevWorld/DonLoft/pull/9) and [PR 10](https://github.com/WB-DevWorld/DonLoft/pull/10) were closed unmerged.
- **What and why:** bring every version into one repository, with a type check, tests, build and audit on each change. The build stopped depending on one host's address.
- **Challenges:** the original 0.3.x commits were missing. Snapshots were compared with the owner's folders byte for byte. The owner's request to pause arrived after the import branch had been pushed; work stopped there, and the owner was told.
- **Outcome:** `main` has worked since [`62d7ed4`](https://github.com/WB-DevWorld/DonLoft/commit/62d7ed4).
- **Unfinished:** the version tags could not be pushed from the build environment. VERSIONS.md lists the commits.

## 3. One real file, end to end

- **PRs:** [PR 8](https://github.com/WB-DevWorld/DonLoft/pull/8), [PR 11](https://github.com/WB-DevWorld/DonLoft/pull/11), [PR 13](https://github.com/WB-DevWorld/DonLoft/pull/13), [PR 14](https://github.com/WB-DevWorld/DonLoft/pull/14), [PR 15](https://github.com/WB-DevWorld/DonLoft/pull/15).
- **What and why:** the smallest complete product: upload, check, store, download, version, rename, trash, restore. It proves the design before more screens depend on it.
- **Approach:** Fastify, PostgreSQL and plain SQL. Space is reserved before an upload. Each part and the whole file are checked with SHA-256. Storage sits behind one interface.
- **Files:** [`api/src`](../../api/src), [`api/migrations`](../../api/migrations), [`lib/api.ts`](../../lib/api.ts), [`tests/e2e/server-files.mjs`](../../tests/e2e/server-files.mjs).
- **Outcome:** merged between 00:15 and 00:29 on 17 December, with a browser test of the whole journey. This was the most productive hour of the project (conclusion).
- **Next time:** do this first, before any second screen.

## 4. Staging

- **PRs:** [PR 16](https://github.com/WB-DevWorld/DonLoft/pull/16), [PR 20](https://github.com/WB-DevWorld/DonLoft/pull/20), [PR 21](https://github.com/WB-DevWorld/DonLoft/pull/21), [PR 22](https://github.com/WB-DevWorld/DonLoft/pull/22), [PR 24](https://github.com/WB-DevWorld/DonLoft/pull/24).
- **What and why:** one address where the owner can use each merge.
- **Approach:** the full stack is one Compose file that CI starts and tests. It was first installed by hand, then moved to the hosting platform the server already used.
- **Challenges and fixes:**
  - The server already ran many other apps. The plan had assumed an empty one. DonLoft now opens no host ports, and CI fails if it ever does.
  - The service name `api` also belonged to another app on the shared network, so requests could have reached the wrong server. It got a name of its own before the platform install.
  - Pull request previews failed until an empty `previews` setting was added.
  - The hosting account's payment limit stopped all checks for about two hours. The slow checks now run on `main`, weekly, or with the `full-ci` label.
- **Outcome:** live since 17 December, 12:58. Every merge to `main` deploys.

## 5. Sharing and sign-in

- **PRs:** [PR 17](https://github.com/WB-DevWorld/DonLoft/pull/17), [PR 18](https://github.com/WB-DevWorld/DonLoft/pull/18), [PR 19](https://github.com/WB-DevWorld/DonLoft/pull/19), [PR 23](https://github.com/WB-DevWorld/DonLoft/pull/23), [PR 76](https://github.com/WB-DevWorld/DonLoft/pull/76).
- **What and why:** give a file to a named person, with identity owned by [AccessLobby](https://github.com/WB-DevWorld/AccessLobby).
- **Approach:** tokens stay on the server and the browser holds only a cookie. Later, session receipts let DonLoft notice, at the next use after 30 seconds, that AccessLobby ended a session.
- **Files:** [`api/src/oidc.ts`](../../api/src/oidc.ts), [`api/src/accesslobby.ts`](../../api/src/accesslobby.ts), [`api/src/receipts.ts`](../../api/src/receipts.ts), [runbook](../ops/accesslobby.md).
- **Challenges:** registering needs exact return addresses, a DNS record, a reviewer and an activation. DonLoft's code was ready on 17 December, 14:16. Staging switched to real sign-in on 21 December, 19:53.
- **Outcome:** the owner reported that sign-in, upload, download and both sign-outs worked on staging on 21 December.
- **Unfinished:** the changes in PR 76 have not been tried by a signed-in person on staging.

## 6. Launch basics

- **PRs:** [PR 27](https://github.com/WB-DevWorld/DonLoft/pull/27) backups, [PR 28](https://github.com/WB-DevWorld/DonLoft/pull/28) trash emptied after 30 days, [PR 29](https://github.com/WB-DevWorld/DonLoft/pull/29) draft terms and privacy, [PR 30](https://github.com/WB-DevWorld/DonLoft/pull/30) limits, [PR 31](https://github.com/WB-DevWorld/DonLoft/pull/31) previews, [PR 32](https://github.com/WB-DevWorld/DonLoft/pull/32) production kit.
- **Why:** things real users need that no demo shows.
- **Outcome:** all merged on 17 December. The backup job had two hidden faults, found four days later (task 10).
- **Unfinished:** the legal pages are drafts without company details.

## 7. The main workspace on the real server

- **PRs:** [PR 33](https://github.com/WB-DevWorld/DonLoft/pull/33), [PR 35](https://github.com/WB-DevWorld/DonLoft/pull/35), [PR 36](https://github.com/WB-DevWorld/DonLoft/pull/36), [PR 37](https://github.com/WB-DevWorld/DonLoft/pull/37), [PR 38](https://github.com/WB-DevWorld/DonLoft/pull/38), [PR 39](https://github.com/WB-DevWorld/DonLoft/pull/39), [PR 40](https://github.com/WB-DevWorld/DonLoft/pull/40); photo sizes in [PR 34](https://github.com/WB-DevWorld/DonLoft/pull/34).
- **What and why:** staging had one plain page on the real server while the main app still ran on sample data. A check of every page on 17 December showed it.
- **Approach:** one new layer ([`lib/remote.ts`](../../lib/remote.ts)) turned the demo's changes into server commands by comparing the file list before and after.
- **Outcome:** seven areas moved in about one hour of merges.
- **Challenges:** the speed left defects: offline copies, export, session mix-ups and text that was only true in the demo. Tasks 8, 11 and 15 repaired them.
- **Next time:** give each action its own named command from the start, and move the texts together with the function.

## 8. The review of 21 December

- **PRs:** [PR 41](https://github.com/WB-DevWorld/DonLoft/pull/41), [PR 42](https://github.com/WB-DevWorld/DonLoft/pull/42), [PR 43](https://github.com/WB-DevWorld/DonLoft/pull/43).
- **What and why:** an outside AI review tested `main` and listed faults. We checked them against the code and reviewed everything again before building more.
- **Found (facts):** a failed sign-in could show the file list of the previous account on that device. Storage deletes left older versions behind. A crashed upload held its reserved space for good. Lists stopped at 200 versions.
- **Outcome:** six fixes with tests, a content security policy, a staging check after each deploy, and accessibility checks in CI that started from zero known problems.
- **Next time:** ask for an outside review after the first complete journey, not after forty merges.

## 9. Files straight to storage

- **PRs:** [PR 49](https://github.com/WB-DevWorld/DonLoft/pull/49), [PR 75](https://github.com/WB-DevWorld/DonLoft/pull/75).
- **What and why:** large files should not pass through the API, and files already on disk must survive the move to a bucket.
- **Files:** [`api/src/s3.ts`](../../api/src/s3.ts), [`api/src/copy-storage.ts`](../../api/src/copy-storage.ts), [`deploy/storage-edge`](../../deploy/storage-edge), [runbook](../ops/storage.md).
- **Challenges:** once a bucket was set, files already on disk would have become unreadable. The first S3 test server did not check signatures. Newer client checksums are refused by some providers.
- **Outcome:** both switches exist and are tested on a server that checks signatures.
- **Unfinished:** not tried with the real provider. The copy command has not run on staging.

## 10. Backups that restore

- **PRs:** [PR 46](https://github.com/WB-DevWorld/DonLoft/pull/46), [PR 52](https://github.com/WB-DevWorld/DonLoft/pull/52), [PR 56](https://github.com/WB-DevWorld/DonLoft/pull/56); copies off the server in [PR 78](https://github.com/WB-DevWorld/DonLoft/pull/78).
- **What and why:** a backup is only proven by restoring it.
- **Files:** [`deploy/backup`](../../deploy/backup), [`.github/workflows/staging-smoke.yml`](../../.github/workflows/staging-smoke.yml).
- **Found:** a failed backup was saved as an empty file and reported as a success. An older backup could not be restored over a newer database. A count that had not been made was shown as zero.
- **Outcome:** each week the newest and the oldest backup are restored into a throwaway database and compared.
- **Unfinished:** people's files on staging are not backed up. Restoring an old backup could reopen access that was withdrawn after it; that was closed on 24 December, also for a lost database.

## 11. Offline, export, links and keyboard

- **PRs:** [PR 47](https://github.com/WB-DevWorld/DonLoft/pull/47), [PR 51](https://github.com/WB-DevWorld/DonLoft/pull/51), [PR 53](https://github.com/WB-DevWorld/DonLoft/pull/53), [PR 55](https://github.com/WB-DevWorld/DonLoft/pull/55), [PR 74](https://github.com/WB-DevWorld/DonLoft/pull/74).
- **What and why:** seven reported defects. All seven were real.
- **Found:** a temporary server error deleted offline copies. A link could show one version's name with another version's contents. The export left out old versions. Closing a dialog lost the keyboard position.
- **Files:** [`lib/remote.ts`](../../lib/remote.ts), [`lib/blobs.ts`](../../lib/blobs.ts), [`lib/export.ts`](../../lib/export.ts), [`tests/e2e/stability.mjs`](../../tests/e2e/stability.mjs).
- **Unfinished:** multi-gigabyte exports, Safari and real phones are untested.

## 12. Telling other apps about changes

- **PRs:** [PR 48](https://github.com/WB-DevWorld/DonLoft/pull/48), [PR 54](https://github.com/WB-DevWorld/DonLoft/pull/54), [PR 71](https://github.com/WB-DevWorld/DonLoft/pull/71).
- **What and why:** every change was written to an outbox table, and nothing ever sent it.
- **Approach:** signed messages with retries over about three days, only to public HTTPS addresses. See the [contract](../30-webhooks.md).
- **Challenge:** a browser test failed now and then and looked like a timing problem. It was a real fault: the page stopped refreshing while a message was being sent.
- **Unfinished:** no app is connected yet.

## 13. A server that can grow

- **PRs:** [PR 58](https://github.com/WB-DevWorld/DonLoft/pull/58) logs and metrics, [PR 59](https://github.com/WB-DevWorld/DonLoft/pull/59) several copies, [PR 60](https://github.com/WB-DevWorld/DonLoft/pull/60) retried uploads, [PR 61](https://github.com/WB-DevWorld/DonLoft/pull/61) API document.
- **What and why:** four independent improvements proposed by the review and built in parallel.
- **Found:** request logs held share-link tokens and sign-in codes. Two copies would have run migrations and timed work twice. A resent file request stored a second file. The API document described things that did not exist.
- **Outcome:** [`api/tests/contract.test.ts`](../../api/tests/contract.test.ts) now compares the document with every route and test answer.
- **Unfinished:** staging still runs one copy.

## 14. Splitting the main page

- **PRs:** [PR 45](https://github.com/WB-DevWorld/DonLoft/pull/45), [PR 50](https://github.com/WB-DevWorld/DonLoft/pull/50), [PR 57](https://github.com/WB-DevWorld/DonLoft/pull/57), [PR 62](https://github.com/WB-DevWorld/DonLoft/pull/62), [PR 63](https://github.com/WB-DevWorld/DonLoft/pull/63), [PR 64](https://github.com/WB-DevWorld/DonLoft/pull/64), [PR 65](https://github.com/WB-DevWorld/DonLoft/pull/65), [PR 66](https://github.com/WB-DevWorld/DonLoft/pull/66), [PR 67](https://github.com/WB-DevWorld/DonLoft/pull/67), [PR 69](https://github.com/WB-DevWorld/DonLoft/pull/69), [PR 70](https://github.com/WB-DevWorld/DonLoft/pull/70).
- **What and why:** one file of 2,739 lines held the demo, the product and every screen.
- **Approach:** small moves without behaviour change, each with all browser tests, plus named commands in [`lib/intents.ts`](../../lib/intents.ts).
- **Outcome:** about 2,360 lines when it stopped. Named commands also fixed a real bug: trashing a folder that held an already trashed file sent a failing move.
- **Unfinished:** the rest needs a shared state store first. Each remaining piece would take about 30 inputs.

## 15. Pages that tell the truth

- **PRs:** [PR 72](https://github.com/WB-DevWorld/DonLoft/pull/72), [PR 79](https://github.com/WB-DevWorld/DonLoft/pull/79).
- **What and why:** record where a file version came from, and check every page on a real server at phone and desktop width.
- **Found:** Help, guides and Plans told real users that their files stay in the browser. "Try in the demo" did nothing. See [page checks](../31-page-checks.md).
- **Outcome:** [`tests/words.test.ts`](../../tests/words.test.ts) fails if the demo wording returns to the Help or guides.

## 16. Launch preparation

- **PRs:** [PR 73](https://github.com/WB-DevWorld/DonLoft/pull/73), [PR 77](https://github.com/WB-DevWorld/DonLoft/pull/77), [PR 78](https://github.com/WB-DevWorld/DonLoft/pull/78).
- **What and why:** a status other teams can read, proof of which version staging runs, and a rehearsed production set-up.
- **Challenges:** the smoke test had passed whether or not the new code was deployed. The shared server's disk was reported almost full on 23 December. The first launch report missed that another team was waiting for DonLoft; it was corrected the same morning.
- **Outcome:** CI starts the whole production kit with made-up keys ([`deploy/production/rehearse.sh`](../../deploy/production/rehearse.sh)).
- **Unfinished:** the real server, address, storage keys and AccessLobby production client.

## 17. Apps, teams, usage and safer sharing

| Work | State on 24 December, 01:33 |
| --- | --- |
| Other apps store files, signed in through AccessLobby, [PR 81](https://github.com/WB-DevWorld/DonLoft/pull/81) | Merged. Tested against a stand-in for AccessLobby. No real app connected |
| Real usage, plans and cost pages, [PR 80](https://github.com/WB-DevWorld/DonLoft/pull/80) | Merged. Download counts start with this release. Named operators must be set before anyone can open the company pages |
| Team workspaces, [PR 82](https://github.com/WB-DevWorld/DonLoft/pull/82) | Merged. Tested with test sign-in and simulated AccessLobby answers. No real person has chosen an organization yet |
| Private restore, named invitations, honest withdrawal, email, [PR 83](https://github.com/WB-DevWorld/DonLoft/pull/83) | Merged. Email is off until a provider is set, and no real one has been tried |
| Page checks for the rebuilt pages, [PR 86](https://github.com/WB-DevWorld/DonLoft/pull/86) and [PR 87](https://github.com/WB-DevWorld/DonLoft/pull/87); a steadier browser test, [PR 85](https://github.com/WB-DevWorld/DonLoft/pull/85) | Merged |

- **Why:** the owner's rule is that every page works on the real server before real users.
- **Approach:** five builds in parallel, with reserved migration numbers and an agreed merge order.
- **Challenges:** they changed the same three or four files, so every merge sent the others back through the slow checks. Building took about an hour; the last of the five merged two and a half hours after the start. One thread announced a function name to another and had to correct it 19 minutes later.
- **Next time:** see [lesson 20](LESSONS_LEARNED.md#20-parallel-work-needs-reserved-numbers-and-one-owner-per-shared-file).

## 18. A second pass before launch

- **PRs:** [PR 88](https://github.com/WB-DevWorld/DonLoft/pull/88) production steps, [PR 89](https://github.com/WB-DevWorld/DonLoft/pull/89) named commands for sharing, [PR 90](https://github.com/WB-DevWorld/DonLoft/pull/90) Apps page, [PR 91](https://github.com/WB-DevWorld/DonLoft/pull/91) restores that keep access closed, [PR 92](https://github.com/WB-DevWorld/DonLoft/pull/92) page split, [PR 93](https://github.com/WB-DevWorld/DonLoft/pull/93) and [PR 95](https://github.com/WB-DevWorld/DonLoft/pull/95) load and WebKit, [PR 97](https://github.com/WB-DevWorld/DonLoft/pull/97) search engines and first visit.
- **What and why:** close gaps on the known-issues list, and look at DonLoft under load and in a second browser engine for the first time.
- **Found:** a deadlock when files were added together, very slow large workspaces, limits too low for shared addresses, offline copies failing in Safari's private windows. See lessons [26](LESSONS_LEARNED.md#26-a-restore-can-undo-a-decision), [27](LESSONS_LEARNED.md#27-put-load-on-it-before-people-do), [28](LESSONS_LEARNED.md#28-a-second-browser-engine-finds-other-faults) and [31](LESSONS_LEARNED.md#31-record-the-page-before-you-move-the-code).
- **Unfinished:** real Safari and phones; the numbers come from one computer.

## 19. What a public service needs

- **PRs:** [PR 96](https://github.com/WB-DevWorld/DonLoft/pull/96) media edge, switched off, [PR 98](https://github.com/WB-DevWorld/DonLoft/pull/98) and [PR 105](https://github.com/WB-DevWorld/DonLoft/pull/105) reports, blocks and support, [PR 99](https://github.com/WB-DevWorld/DonLoft/pull/99) evidence, [PR 100](https://github.com/WB-DevWorld/DonLoft/pull/100) link limits, [PR 101](https://github.com/WB-DevWorld/DonLoft/pull/101) copy to own storage, [PR 102](https://github.com/WB-DevWorld/DonLoft/pull/102) app kit, [PR 104](https://github.com/WB-DevWorld/DonLoft/pull/104) clean-up, [PR 108](https://github.com/WB-DevWorld/DonLoft/pull/108) file safety, [PR 103](https://github.com/WB-DevWorld/DonLoft/pull/103) and [PR 117](https://github.com/WB-DevWorld/DonLoft/pull/117) media addresses, [PR 107](https://github.com/WB-DevWorld/DonLoft/pull/107) folder sharing, access requests and handover, [PR 109](https://github.com/WB-DevWorld/DonLoft/pull/109) public page settings, [PR 110](https://github.com/WB-DevWorld/DonLoft/pull/110) several storages.
- **What and why:** the owner's requirement files were compared with the code line by line, and the gaps were built in parallel.
- **Approach:** reserved migration numbers and an agreed merge order, after [lesson 20](LESSONS_LEARNED.md#20-parallel-work-needs-reserved-numbers-and-one-owner-per-shared-file).
- **Outcome:** merged from 08:42 on. Everything planned for it was on `main` by 14:30, except clips and document previews.
- **Unfinished:** none of it has been used by a signed-in person on staging, a real app or a real provider.

## 20. Honest screens and one knowledge base

- **PRs:** [PR 106](https://github.com/WB-DevWorld/DonLoft/pull/106) the [experience standard](../quality/EXPERIENCE-STANDARD.md) and its first audit; then this knowledge base.
- **What and why:** the screen had claimed withdrawals the server had not made. Separately, the owner asked for documents from which another team could take over, kept true from now on.
- **Found:** 23 findings about the experience. In the documents: designs that read like facts, no page about what exists, and draft legal texts that promise what no code does ([risk R-03](RISKS.md)). Closing an account was built within hours of that finding ([PR 114](https://github.com/WB-DevWorld/DonLoft/pull/114)).
- **Unfinished:** nobody from outside has followed these documents yet.

## 21. Previews, safer restores and one joined build

- **PRs:** [PR 119](https://github.com/WB-DevWorld/DonLoft/pull/119) previews of clips, sound and PDFs, [PR 124](https://github.com/WB-DevWorld/DonLoft/pull/124) images built in GitHub and log limits, [PR 125](https://github.com/WB-DevWorld/DonLoft/pull/125) restores after losing the database, [PR 126](https://github.com/WB-DevWorld/DonLoft/pull/126) stored files read again, [PR 127](https://github.com/WB-DevWorld/DonLoft/pull/127) closing emails, [PR 128](https://github.com/WB-DevWorld/DonLoft/pull/128) small pictures. All went in together as [PR 130](https://github.com/WB-DevWorld/DonLoft/pull/130) on 25 December.
- **What and why:** the last gaps from the plan, and the promises DonLoft made to the teams on the shared server.
- **Challenges:** little disk space, and a queue for GitHub's machines. See lessons [36](LESSONS_LEARNED.md#36-a-command-that-only-reads-can-stop-everyone) to [43](LESSONS_LEARNED.md#43-a-question-asked-once-at-the-start-can-leave-a-page-dead) and [46](LESSONS_LEARNED.md#46-when-machines-are-scarce-join-finished-work).
- **Unfinished:** staging still builds its own images. Pull requests 131, 133 to 135, 138 and 139 went into one more joined build on 26 December; 132 waits for the owner's answer on a licence.

## 22. Agreements between teams

- **Where:** [disk space on the shared server](https://github.com/WB-DevWorld/AccessLobby/issues/367), [files on product pages](https://github.com/WB-DevWorld/DonLoft/issues/122), [the product architecture](https://github.com/WB-DevWorld/Complicated-Storefront/issues/141).
- **What and why:** the owner asked the teams to find problems together, disagree openly and write down what they agree on.
- **Outcome:** one plan for the server; [who keeps which product file](../34-product-files.md); a set of proposed decision records. The owner has not approved the last two.
- **Learned:** lessons [44](LESSONS_LEARNED.md#44-ask-who-is-already-building-it), [45](LESSONS_LEARNED.md#45-silence-is-not-a-yes-and-eight-yeses-can-be-one) and [49](LESSONS_LEARNED.md#49-writing-a-lesson-down-is-not-sharing-it).

## 23. Sensitive files, departments and a second joined build

- **PRs:** [PR 131](https://github.com/WB-DevWorld/DonLoft/pull/131) the good copy of a damaged file, [PR 133](https://github.com/WB-DevWorld/DonLoft/pull/133) rules for identity, money and legal files, and departments, [PR 134](https://github.com/WB-DevWorld/DonLoft/pull/134) asking AccessLobby who left, [PR 135](https://github.com/WB-DevWorld/DonLoft/pull/135) files of the product cycle, [PR 138](https://github.com/WB-DevWorld/DonLoft/pull/138) lessons, [PR 139](https://github.com/WB-DevWorld/DonLoft/pull/139) shops of one app kept apart. All went in together as [PR 140](https://github.com/WB-DevWorld/DonLoft/pull/140) on 26 December.
- **What and why:** the last rules from the owner's files about who may open what, and a gap found while reading the storefront's code. They had waited for the opening, which then lost its date.
- **Challenges:** two of them had changed how a leaver's links are closed, so one function had to serve both. The first full run found the file menu too high and one browser test that never got its made-up answers.
- **Learned:** lessons [50](LESSONS_LEARNED.md#50-walk-the-whole-journey-with-a-clock) to [56](LESSONS_LEARNED.md#56-when-a-date-moves-look-at-everything-that-waited-for-it).
- **Unfinished:** no signed-in person has tried them on staging. Asking AccessLobby who left is off until DonLoft has its key. The numbers of days in the rules are our defaults, open to change by the owner.

## 24. Seven threads towards an opening of its own

- **PRs:** [PR 142](https://github.com/WB-DevWorld/DonLoft/pull/142) longer sign-in and steps against robots, 27 December. [PR 145](https://github.com/WB-DevWorld/DonLoft/pull/145), 28 December, joins [143](https://github.com/WB-DevWorld/DonLoft/pull/143) the API survives a database restart, [144](https://github.com/WB-DevWorld/DonLoft/pull/144) large files in file requests, [146](https://github.com/WB-DevWorld/DonLoft/pull/146) several files in one link, [147](https://github.com/WB-DevWorld/DonLoft/pull/147) client approval, [148](https://github.com/WB-DevWorld/DonLoft/pull/148) no practice wording on a real site, and the preparation of production.
- **What and why:** on 28 December the owner decided that DonLoft opens on its own and no longer waits for the shops, and asked for everything that needs no decision to be built in parallel.
- **Found:** the API ended when its database restarted, and failed restores and migrations printed people's data. See lessons [57](LESSONS_LEARNED.md#57-an-unused-database-connection-can-end-the-whole-program) to [61](LESSONS_LEARNED.md#61-a-short-name-in-a-query-can-hide-the-thing-it-was-meant-to-check).
- **Unfinished:** production's storage script and release workflow have not met the real provider.

## 25. Sending as the main path

- **PRs:** [PR 156](https://github.com/WB-DevWorld/DonLoft/pull/156), 29 December, joins [149](https://github.com/WB-DevWorld/DonLoft/pull/149) what waits for a person, [150](https://github.com/WB-DevWorld/DonLoft/pull/150) search inside files, [152](https://github.com/WB-DevWorld/DonLoft/pull/152) one Send panel, [153](https://github.com/WB-DevWorld/DonLoft/pull/153) receipts and client pages, [154](https://github.com/WB-DevWorld/DonLoft/pull/154) a shorter menu, [155](https://github.com/WB-DevWorld/DonLoft/pull/155) weekly totals, [157](https://github.com/WB-DevWorld/DonLoft/pull/157) faster opening. [PR 159](https://github.com/WB-DevWorld/DonLoft/pull/159), two hours later, joins [160](https://github.com/WB-DevWorld/DonLoft/pull/160), [161](https://github.com/WB-DevWorld/DonLoft/pull/161) and hourly production backups, which are not switched on.
- **What and why:** send, collect, get an answer and see what waits, with fewer places to look. The first page fell from 345 to 162 KB of scripts.
- **Challenges:** faults that appeared only on the joined code or only now and then. The first release brought one to staging, and the second repaired it. See lessons [62](LESSONS_LEARNED.md#62-showing-something-early-lets-people-act-before-you-are-done) and [65](LESSONS_LEARNED.md#65-an-answer-fetched-ahead-of-time-is-old-as-soon-as-somebody-changes-something) to [69](LESSONS_LEARNED.md#69-many-can-build-at-once-when-one-joins).
- **Unfinished:** no signed-in person has tried any of it on staging. The opening time was measured on a development computer, not on a phone.

## Designed, not built

Media delivery for video, sound and documents was researched on 17 December ([summary](../29-media.md)). Photo sizes ([PR 34](https://github.com/WB-DevWorld/DonLoft/pull/34)) and their addresses ([PR 103](https://github.com/WB-DevWorld/DonLoft/pull/103)) exist. The owner has since chosen media as a capability of DonLoft. Clips, sound and page previews are made by a small replaceable maker ([PR 119](https://github.com/WB-DevWorld/DonLoft/pull/119)), because no Image, Video or Audio Engine existed yet. Guest editing, view-only sharing and payments are not built either; [planned operations](../06-api-planned.yaml) lists the designed ones.
