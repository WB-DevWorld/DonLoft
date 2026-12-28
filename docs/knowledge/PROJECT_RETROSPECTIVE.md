# Project retrospective

24 December 2026. Twelve areas, each with what worked and what we would improve. Every improvement answers five questions: what could be better, why the first way was weaker, the better way, what it gives, and **now or later**. "Now" means before real users. These are our conclusions and recommendations; the facts behind them are in the [history](PROJECT_HISTORY.md) and [lessons](LESSONS_LEARNED.md).

## Summary

**Went well:** a complete journey with a real file within an hour of server work. Small pull requests that kept `main` usable. Tests on a real PostgreSQL. A rehearsal of production without production. An owner who asked for a review before the building started.

**Went badly:** screens came long before a server. Demo and product were mixed. Faults in backups and offline copies stayed hidden behind green checks. Questions about who owns a file came after sharing had been built. Three large pull requests waited on each other on the last evening.

**The plain result:** on 24 December DonLoft works on staging and has never served a real user.

## 1. Architecture and planning

**Worked:** one storage interface, so disk and bucket could be exchanged. Space reserved before uploads. An outbox written in the same transaction as each change.

| | |
| --- | --- |
| Could be better | Ownership (person, organization, app) was planned in documents but only personal spaces were built |
| Why it was weaker | Sharing, links and limits were built on one kind of owner and had to be widened afterwards ([PR 81](https://github.com/WB-DevWorld/DonLoft/pull/81), [PR 82](https://github.com/WB-DevWorld/DonLoft/pull/82)) |
| Better way | Build the owner of each space as person, organization or app from the first migration, even if only one is switched on |
| Benefit | No second pass through every access rule |
| When | Done here on 24 December. For a new project: first week |

## 2. Code organization

**Worked:** the server has one file per subject ([`api/src/routes`](../../api/src/routes)).

| | |
| --- | --- |
| Could be better | `app/page.tsx` (now [`components/App.tsx`](../../components/App.tsx)) had 2,690 lines and held most of the app's state. [PR 92](https://github.com/WB-DevWorld/DonLoft/pull/92) moved the state out; about 1,830 lines are left |
| Why it was weaker | Every web change touches it, so parallel work collides there and small pieces cannot be tested alone. It grew back by about 330 lines within two days of the split |
| Better way | Move the state to a store with tests, then split by page |
| Benefit | Smaller changes, fewer conflicts, a faster first load if pages load separately (the last is an expectation, not measured) |
| When | **Later**, after launch week |

## 3. Development workflow

**Worked:** one topic per pull request, merged on green checks, staging updated by each merge.

| | |
| --- | --- |
| Could be better | The slow browser and stack tests run on `main` or with a label, so some faults were found after merging (issues [44](https://github.com/WB-DevWorld/DonLoft/issues/44) and [68](https://github.com/WB-DevWorld/DonLoft/issues/68)) |
| Why it was weaker | It saves minutes, and moves the discovery to the shared branch |
| Better way | Use `full-ci` on every change to sign-in, sharing, storage, offline copies or deployment. Split the slow tests so they run side by side |
| Benefit | `main` stays green, and shorter queues |
| When | The label **now**; splitting **later** |

## 4. Technology choices

**Worked:** Fastify, plain SQL and a static web app are easy to run and test. See [technical decisions](TECHNICAL_DECISIONS.md).

| | |
| --- | --- |
| Could be better | Provider behaviour was assumed from the common S3 interface |
| Why it was weaker | Version deletes, checksum headers and signatures differ between providers |
| Better way | Test the chosen provider with a throwaway bucket before writing the adapter's details |
| Benefit | Surprises arrive before people's files do |
| When | **Now**, as soon as the owner has a bucket |

## 5. Component design

**Worked:** dialogs, menus and empty pages now share their frame ([`components/Popup.tsx`](../../components/Popup.tsx), [`components/EmptyPage.tsx`](../../components/EmptyPage.tsx)).

| | |
| --- | --- |
| Could be better | Shared pieces came after many pages had their own version |
| Why it was weaker | The same faults (lost keyboard position, a cut-off menu, vague empty pages) appeared on several pages |
| Better way | Make the dialog, menu, empty page and error message first, with keyboard and 320-pixel tests |
| Benefit | A fault is fixed once |
| When | Done for the main ones. **Later** for the rest |

## 6. Database

**Worked:** plain SQL migrations, applied once by name, that only add. Rules that the database itself enforces, such as keys that include the workspace.

| | |
| --- | --- |
| Could be better | Two files share the number `0008`, and gaps now come from reserved ranges |
| Why it was weaker | The order is clear to the computer and unclear to a reader |
| Better way | Reserve ranges before parallel work, or name files by date and time |
| Benefit | No collisions |
| When | Ranges are used **now**. Names by time: only in a new project |

## 7. API and integrations

**Worked:** the API document is tested against the server. Webhooks follow an open standard. Apps sign in with AccessLobby, so DonLoft keeps no app keys.

| | |
| --- | --- |
| Could be better | The document followed the code only from [PR 61](https://github.com/WB-DevWorld/DonLoft/pull/61) on, and neither webhooks nor app access has a real user |
| Why it was weaker | An interface without a caller is a guess |
| Better way | Start each integration with one named team and one real call on staging |
| Benefit | The first real problem appears while it is cheap |
| When | **Now** for the first connected app |

## 8. Security and performance

**Worked:** tokens stay on the server. A policy limits what the pages may load. Limits per person and address. Logs without private data.

| | |
| --- | --- |
| Could be better | Withdrawal said "complete" while copies could remain on devices, the first person to open an invitation got it, and a restore from Trash brought sharing back |
| Why it was weaker | The success path was built first, and "what if it goes to the wrong person" was asked later |
| Better way | For each sharing feature, write the misuse tests before the page. Load was tested only on 24 December ([report](../ops/load.md)) and found real faults, so measure early |
| Benefit | Access rules that hold when people make mistakes |
| When | The fixes merged on 24 December ([PR 83](https://github.com/WB-DevWorld/DonLoft/pull/83)). The load test is done, on one computer |

## 9. Testing and quality

**Worked:** browser journeys with real files. Accessibility checks that began at zero known problems. Tests that failed before the fix.

| | |
| --- | --- |
| Could be better | Few people have used it. Safari, real phones, screen readers and very large files are untested |
| Why it was weaker | Automatic checks repeat what we thought of |
| Better way | One hour with someone who has never seen it, on their own phone, before launch. A short signed-in list after every sign-in or sharing change |
| Benefit | Finds what no test asks |
| When | **Now** |

## 10. Documentation and communication

**Worked:** dated documents, runbooks next to the operations they describe, a status file that says "not checked".

| | |
| --- | --- |
| Could be better | Old statements stayed. Until this change, two documents still said the backend was on hold, six days after it was built. Document numbers were used twice (`31`) |
| Why it was weaker | A reader cannot tell which page is true |
| Better way | Change the documents in the same pull request as the code. Mark history as history. One page per fact, linked from the others |
| Benefit | A newcomer or an agent starts from the truth |
| When | **Now** |

## 11. Priorities and time

**Worked:** the owner's order (automation, harden, one real file) was right.

| | |
| --- | --- |
| Could be better | Price tools came before uploads. Backups of the database came before any plan for the files themselves |
| Why it was weaker | Effort went to what was easy to show |
| Better way | Order work by "what hurts a real user most if it is missing": sign-in, files safe, right access, recovery; then the rest |
| Benefit | A smaller product that can open earlier |
| When | **Now**: file storage with backups comes before new features |

## 12. Working together

**Worked:** parallel threads with clear subjects, one owner for the status file, one thread fixing a shared check while others waited.

| | |
| --- | --- |
| Could be better | The owner received many separate requests over several days, and some were already done. Requests in other teams' files were found late |
| Why it was weaker | Waiting for the owner stopped production, and each extra question cost trust |
| Better way | One list of what only the owner can do, with exact values, kept current in one place. Search the other teams' status files for our name each round |
| Benefit | Fewer interruptions and fewer surprises |
| When | **Now** |
