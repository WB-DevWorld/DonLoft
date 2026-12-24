# DonLoft completion review

**24 December 2026 · the connected web app and API on `main` · next review when the first real people use DonLoft, or when a line's proof changes**

**DonLoft is not complete against the standard.** Everything that machines can check in the main journeys passes. What people would have to show is unknown, and two requirements fail.

| Word | Meaning |
| --- | --- |
| Verified | The named proof ran, and holds within the limit written beside it |
| Failed | We know that it is not met |
| Unknown | Nobody has the evidence. It is not a mild "yes" |
| Not applicable | DonLoft does not do this |

Proof is a test or document in this repository. Unless a line says otherwise, tests ran against the real API with test sign-in, in Chromium and Safari's engine. None of it was done by a signed-in person on staging. [DL numbers](EXPERIENCE-AUDIT.md) are findings.

## Ten questions

| | Question | Answer |
| --- | --- | --- |
| Q01 | Does it solve the need it was made for? | For keeping, sharing and leaving: yes in tests. With real people: unknown |
| Q02 | Does it look, read and behave like one product? | Yes, within the [standard](EXPERIENCE-STANDARD.md) |
| Q03 | Can people find it, and reach it in more than one way? | Search, menus, keyboard and touch layouts are there. Whether people find them is unknown |
| Q04 | Is every state honest when something goes wrong? | Yes for sharing, uploads and offline. This is where the audit found the most |
| Q05 | Can the wrong person get in, or data be damaged? | Tests say no |
| Q06 | Can everyone use it? | Automatic checks pass. Screen readers are unknown. English only |
| Q07 | Does it adapt without taking control? | Yes: screen size, dark, less motion, less data, offline |
| Q08 | Is it fast, light and able to recover? | Size is limited and load was measured. Time on real phones is unknown. **Files have no backup yet** |
| Q09 | Does the person stay in charge of their data and of other apps' use of it? | Yes in tests. No real app has done it |
| Q10 | Do we learn, and can we change it safely? | Tests, audit and retrospectives exist. Nobody has measured what people feel |

## Twenty principles

| ID | Principle | Status | Why |
| --- | --- | --- | --- |
| P01 | Human-centeredness | Unknown | No one outside the project has been watched (DL-018) |
| P02 | Simplicity | Verified | Each page was checked for one purpose and one main button ([page checks](../31-page-checks.md)). Our own reading |
| P03 | Capability | Verified | `tests/e2e/workspace-files.mjs`, `tests/e2e/team-workspace.mjs` |
| P04 | Adaptability | Verified | 320, 390 and 1280 pixels, dark, less data, a lost connection in the middle of a task: `tests/e2e/stability.mjs`. Not on real phones |
| P05 | Predictability | Verified | Results come after the server's answer: `tests/e2e/withdrawal.mjs` |
| P06 | User autonomy | Verified | Export of everything, withdrawal, Trash and restore: `api/tests/export.test.ts`, `api/tests/lifecycle.test.ts` |
| P07 | Discoverability | Unknown | Needs people (DL-018) |
| P08 | Accessibility and inclusion | Unknown | `tests/e2e/accessibility.mjs` passes. No screen reader (DL-016), English only (DL-019) |
| P09 | Continuity | Verified | Interrupted uploads continue and offline copies catch up: `tests/e2e/stability.mjs`, `api/tests/direct.test.ts` |
| P10 | Beauty | Unknown | A matter of judgement that nobody independent has given |
| P11 | Craftsmanship | Verified | Page by page at two sizes ([page checks](../31-page-checks.md)), then the audit's pages. Our own reading |
| P12 | Delight | Unknown | Not measured (DL-018) |
| P13 | Performance | Unknown | The [server's load](../ops/load.md) was measured on one computer. Real phones were not (DL-020) |
| P14 | Resource efficiency | Verified | Size limits, and pictures fetched when seen: `tests/export.mjs`, `tests/e2e/stability.mjs`. DL-022 remains |
| P15 | Resilience | Failed | The app recovers from lost answers, but stored files have no backup ([known issues](../knowledge/KNOWN_ISSUES_AND_TECHNICAL_DEBT.md)) |
| P16 | Trustworthiness | Verified | The worked case below. DL-021 remains |
| P17 | Sustainability | Unknown | Less is downloaded and stored once, but energy was not estimated |
| P18 | Engineering excellence | Verified | `.github/workflows/ci.yml`: types, tests, a real database, two browser engines, a rehearsed deployment |
| P19 | Evolvability | Verified | Repeatable migrations and an API document that tests hold to the code: `api/tests/foundation.test.ts`, `api/tests/contract.test.ts` |
| P20 | Continuous learning | Verified | [Lessons](../knowledge/LESSONS_LEARNED.md) every three days, and the audit |

## Thirty-four requirements

Labels are short names in our own words. *(should)* marks those that are advice and not obligations.

| ID | About | Status | Proof and its limit |
| --- | --- | --- | --- |
| CX-01 | Known people, tasks and situations | Verified | Written down in the [standard](EXPERIENCE-STANDARD.md#who-it-is-for-and-the-job). They come from the owner and from our reasoning, not from research |
| CX-02 | Main tasks without training, quick ways for experts | Unknown | Search by keyboard and range selection exist. "Without training" needs people (DL-018) |
| CX-03 | Same controls, words, focus and feedback everywhere | Verified | `tests/e2e/withdrawal.mjs`, `tests/words.test.ts`. No test guards every word (DL-008) |
| CX-04 | Look chosen on purpose | Verified | [Design baseline](../04-experience.md#visual-language). Our own reading |
| CX-05 | Every state shown, nothing unconfirmed shown as done | Verified | `tests/e2e/withdrawal.mjs`, `tests/e2e/stability.mjs`, `tests/no-answer.test.ts`. Sharing, files and offline; other settings were read, not made to fail |
| CX-06 | More than one way to do a task (should) | Verified | Menu, right-click, keyboard and drag and drop, with buttons for each. Keyboard paths: `tests/e2e/withdrawal.mjs` |
| CX-07 | Plain words and clear consequences | Verified | `tests/words.test.ts` and reading by eye. Not tried with people |
| CX-08 | Own identity from named design values | Verified | Variables in `app/globals.css`, versioned with the [standard](EXPERIENCE-STANDARD.md) |
| CX-09 | WCAG 2.2 AA, with people and assistive technology | Unknown | `tests/e2e/accessibility.mjs` finds nothing. The manual half has not been done (DL-016, DL-017) |
| CX-10 | Names, dates and languages (should) | Failed | Dates follow the device and names keep any letters. The text is English only (DL-019) |
| CX-11 | Measure confidence and delight on their own (should) | Unknown | Not measured (DL-018) |
| CA-01 | How it looks is separate from what a person may do | Verified | Every permission is decided by the server: `api/tests/sharing.test.ts`, `api/tests/teams.test.ts` |
| CA-02 | Choices are explicit and can be undone | Verified | Dark mode and less data: `tests/data-use.test.ts` |
| CA-03 | Rare things out of the way, still findable (should) | Verified | Past access and app settings are folded; costs and consequences are not. Our own reading |
| CA-04 | Careful guess when the situation is unclear | Verified | DonLoft tries the server and does not rely on the browser saying "online": `tests/e2e/withdrawal.mjs` |
| CA-05 | Respect data saving (should) | Verified | `tests/data-use.test.ts`, `tests/e2e/stability.mjs`. Only Chromium-based browsers report the setting; others use the switch |
| CA-06 | Clear rules for offline | Verified | Own files only, removed at sign-out: `tests/e2e/stability.mjs`, `tests/offline.test.ts` |
| CA-07 | Whose workspace this is, always visible | Verified | `tests/e2e/team-workspace.mjs` |
| CA-08 | Tasks that cross into another app (should) | Unknown | `tests/e2e/apps.mjs` uses a stand-in. No real app is connected |
| CE-01 | Limits for speed | Unknown | Size limits are enforced: `tests/export.mjs`. Time was never measured on real devices (DL-020) |
| CE-02 | Send no more than needed (should) | Verified | `tests/export.mjs`, `tests/e2e/stability.mjs`. DL-022 remains |
| CE-03 | Small answers, time limits, safe retries (should) | Verified | `tests/no-answer.test.ts`, `api/tests/retry.test.ts` |
| CE-04 | Correct data, separate customers, measured queries | Verified | `api/tests/files.test.ts`, `api/tests/foundation.test.ts`, `api/tests/scale.test.ts` |
| CE-05 | What may be cached, and where | Verified | Private answers are not stored by shared caches; old offline versions are named as old: `tests/e2e/stability.mjs`. The media edge is built and switched off |
| CE-06 | Servers sized by evidence (should) | Verified | [Load test](../ops/load.md). One computer, without the real network |
| CE-07 | Availability, backup and recovery | Failed | The database is backed up and its restore rehearsed. **Stored files are not backed up**, and production does not exist ([gates](../ops/production.md)) |
| CE-08 | Lighter methods before AI (should) | Not applicable | DonLoft runs no AI. It records whether a file was made with it |
| CE-09 | Safe, repeatable builds and migrations | Verified | `.github/workflows/ci.yml`, `api/tests/foundation.test.ts` |
| CE-10 | Resources for each result (should) | Unknown | Storage and downloads are measured for each workspace ([usage](../31-usage-and-plans.md)), not for each finished task |
| CE-11 | Trade-offs written down | Verified | [Technical decisions](../knowledge/TECHNICAL_DECISIONS.md) |
| CT-01 | The server decides who may do what | Verified | `api/tests/sharing.test.ts`, `api/tests/teams.test.ts`, `api/tests/apps.test.ts` |
| CT-02 | Little data, kept for a set time, access that ends | Verified | `api/tests/lifecycle.test.ts`, `api/tests/safer-sharing.test.ts`, `api/tests/observe.test.ts`. DL-021 remains, and the privacy notice is a draft |
| CT-03 | Fact, waiting and confirmed are told apart | Verified | `tests/e2e/withdrawal.mjs` |
| CT-04 | Nothing is released without its checks | Verified | `.github/workflows/ci.yml`, `.github/workflows/staging-smoke.yml`. Staging only |

## Worked case: take back a file without claiming that it is deleted

`tests/e2e/withdrawal.mjs` plays it with two people and three browsers. The owner shares one version. Both people open it, one of them in two browsers.

| Step | Status | What the test sees |
| --- | --- | --- |
| The owner withdraws one person's access | Verified | The server refuses that person at once. The other person keeps theirs |
| A device is offline at that moment | Verified | The owner sees that it is still waiting, until that device reports |
| The server cannot be reached | Verified | Nothing is called withdrawn, the reason stays on screen, and the link is still listed |
| The answer is lost on its way back | Verified | DonLoft asks again and shows what is true |
| Another account signs in on the same device | Verified | Nothing of the first account is left: `tests/e2e/stability.mjs`, `tests/e2e/team-workspace.mjs` |
| Copies that people saved | Verified | DonLoft says separately that it cannot reach them |
| With the keyboard | Verified | The focus returns to the file. Not tried with a screen reader (DL-016) |
| Bytes for each successful opening | Unknown | Downloads are counted for each workspace, not for each opening |
| People understand what "waiting" means | Unknown | DL-018 |

## What would complete it

1. **The owner:** a storage account, so that files can be backed up and production can exist.
2. **People:** the worked case with a screen reader, on two real phones, and with five people who have not seen DonLoft.
3. **AccessLobby:** a message when someone leaves an organization.
4. **DonLoft:** time limits after the first real measurements, and small pictures from the sizes the server makes.
