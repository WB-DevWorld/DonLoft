# What DonLoft learned

**First written 23 December 2026, brought up to date 24 December against `main` at [`01b7bc1`](https://github.com/WB-DevWorld/DonLoft/commit/01b7bc1).** This folder tells other teams, and the next person or agent here, what was built, what went wrong and what we would do differently. It covers 14 to 24 December 2026.

| Read this | For |
| --- | --- |
| [Lessons learned](LESSONS_LEARNED.md) | Each problem we met, the task it came from and what to do about it. **Start here if you are on another team** |
| [What we would do differently](WHAT_WE_WOULD_DO_DIFFERENTLY.md) | The order and choices we would make if we started again |
| [Recommendations](RECOMMENDATIONS.md) | What to do next: here, and in a new project |
| [Project history](PROJECT_HISTORY.md) | Every significant task: why, how, what changed, what is unfinished |
| [Project retrospective](PROJECT_RETROSPECTIVE.md) | An honest look at twelve areas of the work |
| [Technical decisions](TECHNICAL_DECISIONS.md) | The choices behind the code, their reasons and what would change them |
| [Known issues and technical debt](KNOWN_ISSUES_AND_TECHNICAL_DEBT.md) | What is missing, untested or fragile today |
| [For another team](TRANSFER_GUIDE.md) | What to take, what to avoid, and how to take DonLoft over |
| [From other teams](FROM_OTHER_TEAMS.md) | Where all teams share their lessons, and what we took over |
| [Risks](RISKS.md) | What may go wrong, and who can lower it |
| [Glossary](GLOSSARY.md) | Words |
| [Sources](SOURCES.md) | What the whole knowledge base rests on, and references |
| [Guide for AI agents](AI_AGENT_GUIDE.md) | How to work in this repository without repeating our mistakes |

The [knowledge index](../../PROJECT_KNOWLEDGE_INDEX.md) is the way into everything; this folder is one part of it. These files add to the existing documents and do not replace them. Today's state is in the [launch status](../handoff/STATUS.md) and [implementation status](../handoff/IMPLEMENTATION_STATUS.md). Product decisions are in the [decisions log](../handoff/DECISIONS_LOG.md). Where they disagree with this folder, the newer date wins.

## How to read the claims

Since 24 December every document uses the [five labels](../../DOCUMENTATION_MAINTENANCE.md#labels). In the older texts here, *fact* means VERIFIED, *conclusion* INFERRED and *recommendation* RECOMMENDED.

- **Fact**: seen in a commit, pull request, test or file, which is linked.
- **Conclusion**: our reading of the facts. It could be wrong.
- **Recommendation**: advice. Nobody has decided it unless the text says so.

A pull request description is its author's report. Where we rely on one alone, the wording says "reported".

## What this is based on

| Source | Read | Limits |
| --- | --- | --- |
| Pull requests 1 to 87 and issues 44 and 68 | All descriptions of our own pull requests. Merge times and commits come from GitHub | Changed code was looked at where a claim needed it, not line by line |
| Commits on `main` | All, up to [`01b7bc1`](https://github.com/WB-DevWorld/DonLoft/commit/01b7bc1) | The four 0.3.x versions are snapshots. Their commit history was never exported ([VERSIONS.md](../../VERSIONS.md)) |
| Work threads of the project | All 21 besides the one that wrote this | Very long messages were read shortened. Work that nobody wrote down in a thread or pull request is lost |
| Documents in this repository | README, AGENTS, versions, handoff and operations documents | The pricing and competitor research was not checked again |
| The prototype's design conversations (before 16 December) | **Not available** | We know them only through the documents and code they left |
| Staging's database, logs and signed-in pages | **Not available** | We rely on the staging smoke test and on what the owner reported |

## Review log

The owner asked for a new round every three days. A round reads what is new since the row above it, adds findings to these files, and adds a row here. If the last date is much older than that, a round was missed.

| Date | Covered up to | Added |
| --- | --- | --- |
| 23 December 2026 | `main` [`b077e7a`](https://github.com/WB-DevWorld/DonLoft/commit/b077e7a) | First version of all files |
| 24 December 2026 | `main` [`01b7bc1`](https://github.com/WB-DevWorld/DonLoft/commit/01b7bc1), before the first version was merged. Pull requests only; threads were not read again | PRs [PR 80](https://github.com/WB-DevWorld/DonLoft/pull/80), [PR 82](https://github.com/WB-DevWorld/DonLoft/pull/82), [PR 83](https://github.com/WB-DevWorld/DonLoft/pull/83), [PR 85](https://github.com/WB-DevWorld/DonLoft/pull/85), [PR 86](https://github.com/WB-DevWorld/DonLoft/pull/86) and [PR 87](https://github.com/WB-DevWorld/DonLoft/pull/87) merged. Status, known issues and recommendations corrected |
| 24 December 2026 | `main` [`2b56bd5`](https://github.com/WB-DevWorld/DonLoft/commit/2b56bd5). Descriptions of pull requests 88 to 106; threads were not read | The [knowledge index](../../PROJECT_KNOWLEDGE_INDEX.md) and [maintenance rules](../../DOCUMENTATION_MAINTENANCE.md). Lessons 26 to 33, and a cause and an outcome for every older one. History 18 to 20, decisions, transfer guide, risks, glossary, sources |
| 24 December 2026 | `main` [`e147c07`](https://github.com/WB-DevWorld/DonLoft/commit/e147c07). Pull request 110 only | Several storages: tables, settings, how it works, history. New risk R-16: old backups and moved files |
| 24 December 2026 | `main` [`d4bb535`](https://github.com/WB-DevWorld/DonLoft/commit/d4bb535). Pull requests 103, 107, 109, 114 and 117, and 115 and 120 before their merge | Media addresses, public pages, folder sharing, closing an account. One known issue, lessons 34 and 35. The document checks now stop a merge |
| 25 December 2026 | `main` [`b017a5f`](https://github.com/WB-DevWorld/DonLoft/commit/b017a5f). Pull requests 119 and 123 to 135 (131 to 135 are open), the threads on storage, the staging server, product files and the launch, and the lessons of eight other teams (titles of all, the text of some) | Lessons 36 to 49, history 21 and 22, [From other teams](FROM_OTHER_TEAMS.md), and the rule to tell others the same day |
| 26 December 2026 | `main` [`4c8fdae`](https://github.com/WB-DevWorld/DonLoft/commit/4c8fdae). Pull requests 131, 133 to 135, 138 and 139, joined in [PR 140](https://github.com/WB-DevWorld/DonLoft/pull/140), the threads on the opening and the storefront, every new post on the noticeboard, and the newest lessons of AccessLobby and the storefront (of the others, titles and what they posted) | Lessons 50 to 56, one repaired fault in sign-in, history 23, and ten rows in [From other teams](FROM_OTHER_TEAMS.md) |
| 29 December 2026 | `main` [`73c3235`](https://github.com/WB-DevWorld/DonLoft/commit/73c3235). Pull requests 142 to 162 (162 is not on `main` yet), the newest messages of five building threads, every new post on the noticeboard, the storefront's lessons that could fit us, and titles or parts of the other teams' new ones | Lessons 63 to 69 (57 to 62 came with their own pull requests), amounts with a comma repaired, the real frequency of our planned checks, history 24 and 25, twelve rows in [From other teams](FROM_OTHER_TEAMS.md) |

**Rule for every round:** read the [index](../../PROJECT_KNOWLEDGE_INDEX.md) and the [maintenance rules](../../DOCUMENTATION_MAINTENANCE.md) first, and add what they lack. Read the other teams' news before you write ours. This repository is public. No keys, passwords, server addresses, account numbers, personal names, private plans or business figures. Write "the owner".
