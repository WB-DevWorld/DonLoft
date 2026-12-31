# Requirements against reality

What DonLoft was meant to do, and what it does. **Checked on 31 December 2026 against `main` at [`67a380d`](https://github.com/WB-DevWorld/DonLoft/commit/67a380d).** All checks of that commit had passed in GitHub; we read the code and tests named here and did not run them again.

**Verified** means: in the code, and proven by automatic tests that use stand-ins for AccessLobby and storage. **No row says that a real customer has used it.** *Not verified* means that it is built, but the proof that matters is missing. R numbers come from the [product report](../01-product.md), DD numbers from the [decision register](DECISION_REGISTER.md).

| Requirement | Built as | Evidence | Status | Still missing |
| --- | --- | --- | --- | --- |
| R01 A clear way in | Website, demo, guides | [`opening.mjs`](../../tests/e2e/opening.mjs) | Verified | Watching new people |
| R02 The acting workspace is obvious | Workspace choice, departments | [`team-workspace.mjs`](../../tests/e2e/team-workspace.mjs), [`departments.mjs`](../../tests/e2e/departments.mjs) | Verified | A real organization |
| R03 The file list works on a phone | Small screens, both browser engines | [`accessibility.mjs`](../../tests/e2e/accessibility.mjs) | Not verified | Real phones |
| R04 Keep and organize files | Checksums for each part and file | [`files.test.ts`](../../api/tests/files.test.ts) | Verified | |
| R05 Find a file | Names, and words inside files | [`search.test.ts`](../../api/tests/search.test.ts) | Verified | Words in files shared from elsewhere |
| R06 Predictable work on several files | Selection, count, cancel | [`workspace-files.mjs`](../../tests/e2e/workspace-files.mjs) | Verified | |
| R07 Safe preview | Real type checked, nothing uploaded runs | [`safety.test.ts`](../../api/tests/safety.test.ts) | Partly | Pictures of Office files are off on staging |
| R08 Sharing is not publishing | Separate, and a withdrawn link stops | [`links.test.ts`](../../api/tests/links.test.ts), [`withdrawal.mjs`](../../tests/e2e/withdrawal.mjs) | Verified | |
| R09 Getting things back | Trash, versions | [`lifecycle.test.ts`](../../api/tests/lifecycle.test.ts) | Verified | |
| R10 Honest offline use | Chosen files on the device | [`pins.test.ts`](../../tests/pins.test.ts), [`offline.test.ts`](../../tests/offline.test.ts) | Verified | |
| R11 A deliberate hand-over to an app | One version, until a date | [`apps.test.ts`](../../api/tests/apps.test.ts) | Not verified | A real app |
| R12 Failures explained | Repeating never acts twice | [`retry.test.ts`](../../api/tests/retry.test.ts) | Verified | |
| R13 Right people only; restore proven | Refusals tested; a restore is rehearsed for each change | [`sharing.test.ts`](../../api/tests/sharing.test.ts), CI job `backups` | Partly | Two real accounts |
| R14 Broken connections | Uploads resume and finish once | [`retry.test.ts`](../../api/tests/retry.test.ts), [`limits.test.ts`](../../api/tests/limits.test.ts) | Verified | A really poor network |
| R15 A way out for customers | Export; copy to the customer's own storage | [`export.test.ts`](../../api/tests/export.test.ts), [`moving-out.test.ts`](../../api/tests/moving-out.test.ts) | Not verified | A real provider; very large exports in Safari |
| DD-04 Several storage providers | Rules, moves, second copies | [`stores.test.ts`](../../api/tests/stores.test.ts) | Not verified | A real provider |
| DD-10 Sign-in only through AccessLobby | OpenID Connect; practice sign-in refused in production | [`oidc.test.ts`](../../api/tests/oidc.test.ts) | Not verified | A signed-in walk by a person, recorded |
| DD-13 Drive | Most of this table | | Partly | Payment |
| DD-13 Storage for apps | API, kit, webhooks | [`webhooks.test.ts`](../../api/tests/webhooks.test.ts) | Not verified | One connected app |
| DD-13 Media | Photo sizes, short clips, signed addresses | [`media-addresses.test.ts`](../../api/tests/media-addresses.test.ts) | Partly | [Longer video, the edge](KNOWN_ISSUES_AND_TECHNICAL_DEBT.md#later) |
| DD-14 A team keeps its files | Team workspaces, handing over | [`teams.test.ts`](../../api/tests/teams.test.ts) | Partly | Rules for files of other apps |
| DD-15 Trash 30 days | The default | [`config.ts`](../../api/src/config.ts) | Verified | |
| DD-16 Nothing hidden | Every page reachable; shorter menu | [`Sidebar.tsx`](../../components/Sidebar.tsx) | Built differently | The owner's word on the menu |
| DD-17 Limit set by staff | Operations page | [`operator.test.ts`](../../api/tests/operator.test.ts) | Verified | |
| DD-19 Ended for good | A restore is private | [`ended.ts`](../../api/src/ended.ts) | Verified | |
| DD-23 Sensitive files | No links; ends within 30 days | [`sensitive.test.ts`](../../api/tests/sensitive.test.ts) | Verified | |
| Paying | Plans have limits, no prices | | Not built | A decision |
| Production | Prepared | [nine gates](../ops/production.md#gates-before-the-first-deploy) | Not built | All nine |

## Keeping it true

Whoever changes what a row describes changes the row, with the evidence, in the same pull request. The weekly comparison ([how](../../DOCUMENTATION_MAINTENANCE.md#comparing-the-three-truths)) looks at every row that is not Verified. A row goes back to *Not verified* when its test is removed.
