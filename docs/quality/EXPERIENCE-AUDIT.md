# DonLoft experience audit

**One continuing list. Next free number: DL-028.** A number is never changed or reused. A finding is not removed when it is fixed.

- **S1** Someone could be misled about who can open their file, lose it, or be unable to finish. Blocks a release.
- **S2** The task works only with effort, luck or a workaround. Repair it, or write down why not.
- **S3** Friction or inconsistency. Tracked.
- **S4** Refinement.

**State:** *Fixed* means the original symptom was tried again and is gone. *Open* means it still happens. *Unknown* means nobody has looked, which is not the same as working. The owner is DonLoft's maintainers unless the line names someone else.

## Findings

| ID | Severity | State | What people met | Evidence, or what would close it | Look again when |
| --- | --- | --- | --- | --- | --- |
| DL-001 | S1 | Fixed | "Revoked review link" appeared before the server had agreed. With no connection the link stayed open while the owner was told that it had ended | Seen on `1fc50fe`. `tests/e2e/withdrawal.mjs` | Sharing or the change queue changes |
| DL-002 | S1 | Fixed | When the list could not be loaded again after a failure, the failed change stayed on screen. A public file could look private | Seen on `1fc50fe`. `tests/store.test.ts`, `tests/e2e/withdrawal.mjs` | `lib/useWorkspace.ts` changes |
| DL-003 | S1 | Fixed | The reason for a failure appeared behind the open dialog, where a screen reader cannot reach it, and left after 3.6 seconds | Seen on `1fc50fe`. `tests/e2e/withdrawal.mjs` | A new kind of dialog or message |
| DL-004 | S2 | Fixed | The browser's own error text was shown, and a request without an answer waited for ever | `tests/no-answer.test.ts` | A new kind of request |
| DL-005 | S1 | Fixed | A link was shown before it existed. Sharing from Compare gave no link, and said that the file had changed | Seen on `1fc50fe`. `tests/e2e/withdrawal.mjs` | Links, Compare or collections change |
| DL-006 | S2 | Fixed | After a withdrawal nothing showed when it ended, or which devices had confirmed | `api/tests/safer-sharing.test.ts`, `tests/e2e/withdrawal.mjs` | Offline copies of shared files change |
| DL-007 | S2 | Fixed | A screen reader heard only a file's name, not its size, date, or that it was public. The automatic check read an empty workspace, so it saw no files | `tests/e2e/accessibility.mjs` now reads pages with files, the file menu and dialogs, in light and dark | A new page or dialog |
| DL-008 | S3 | Fixed | Revoke, remove, withdraw and end were used for one thing, and "revision" and "version" for another | [Words](EXPERIENCE-STANDARD.md#words). Read by eye on the connected pages; no test guards all of them | New text |
| DL-009 | S2 | Fixed | A list downloaded the whole file, up to 8 MB each, for every small picture, also far down the page | `tests/e2e/stability.mjs` | Lists or pictures change |
| DL-010 | S3 | Fixed | No way to use less data | **Use less data** in Settings. `tests/data-use.test.ts`, `tests/e2e/stability.mjs` | Pictures or settings change |
| DL-011 | S3 | Fixed | Nothing noticed when the first page grew | Limits in `tests/export.mjs` | The limit is reached |
| DL-012 | S4 | Fixed | The address `/#settings` named the tab Settings and showed Private | Opens Settings over Home. `tests/e2e/stability.mjs` | |
| DL-013 | S4 | Fixed | "Inspect file" opened "File inspector", and "Publish" opened "Public access" | The dialogs carry the menu's words | |
| DL-014 | S2 | Fixed | The first visit downloaded the demo's video and sound | [PR 97](https://github.com/WB-DevWorld/DonLoft/pull/97), `tests/export.mjs` | The offline shell changes |
| DL-015 | S4 | Fixed | Some dates were British for everyone and others followed the device | They follow the device. Operations, for DonLoft's staff, keeps British dates | |
| DL-016 | S2 | Unknown | No one has used DonLoft with a screen reader | A person does the worked case with VoiceOver, NVDA and TalkBack | Before real users |
| DL-017 | S2 | Unknown | No one has checked real phones. Safari's engine passes the main journeys, which is not the same | The worked case on an iPhone and a low-cost Android phone | Before real users |
| DL-018 | S2 | Unknown | No one outside the project has been watched using DonLoft. Whether people understand "Withdraw" or "waiting for a device" is a guess | Five people share and take back a file without help. Count who believes that it ended when it had not. Then let them look around without a task or an explanation, and write down where they stop | Before real users |
| DL-019 | S3 | Open | The text is English only | A decision on languages. Owner: DonLoft's owner | A market is chosen |
| DL-020 | S3 | Unknown | How long pages take on a real phone and connection | Measure on staging, then set limits in the standard | Real people arrive |
| DL-021 | S2 | Open | A person who leaves an organization is noticed when they next use DonLoft. Review links they made stay open until then, or until a manager removes them | A message from AccessLobby when membership ends. Owner of the message: AccessLobby | AccessLobby sends it |
| DL-022 | S3 | Fixed | A small picture was drawn from the whole file, and a photo over 8 MB showed none | Lists take the sizes the server makes. `tests/pictures.test.ts`, `tests/e2e/stability.mjs`, `api/tests/media.test.ts` | A new kind of link or share |
| DL-023 | S2 | Fixed | Someone opening a link with a bad connection was told that it had expired or been withdrawn. A collection or file request stayed on "Opening link…" for ever | `tests/e2e/withdrawal.mjs` | A new kind of link |
| DL-024 | S2 | Fixed | The logo of a client page disappeared for the client when its file went to Trash, was marked as sensitive, was blocked or went into a department. Its owner was not told | `api/tests/client-pages.test.ts`, `tests/logos.test.ts`, `tests/e2e/client-page.mjs` | A file can be used in a new place |
| DL-025 | S2 | Fixed | A logo, or a file for an app, had to be chosen by its name. Two of the three lists took no upload | `tests/e2e/client-page.mjs`, `tests/e2e/apps.mjs` | A new list to choose a file from |
| DL-026 | S3 | Fixed | Grey buttons in 16 forms did not say what was missing, also for a client asking for changes | `tests/e2e/client-approval.mjs` for that one. The others were read in the code | A new form |
| DL-027 | S3 | Fixed | A picture the browser cannot draw left an empty square | `tests/e2e/client-page.mjs` | A new kind of picture |

## History

| Date | What was done | Limits |
| --- | --- | --- |
| 31 December 2026 | Every list to choose a file from, every button that can be grey, every small picture and every menu, read in the code. Repairs seen in Chromium at 1280, 390 and 320 pixels | Not staging, not a real phone, no participants |
| 24 December 2026 | First audit, of `1fc50fe` and then of the fixes, in Chromium at 1280 and 390 pixels, against the real API with test sign-in | Not staging signed in, not a real phone or screen reader, no participants. Demo-only pages were not audited |

Earlier page-by-page work is in [page checks](../31-page-checks.md). Faults that people do not meet directly are in [known issues](../knowledge/KNOWN_ISSUES_AND_TECHNICAL_DEBT.md).
