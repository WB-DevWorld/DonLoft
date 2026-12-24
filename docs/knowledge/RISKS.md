# Risk register

What could go wrong, and what we do about it. 24 December 2026. How likely and how bad are **our judgement** (INFERRED), not measurements. A fault that exists already belongs in [known issues](KNOWN_ISSUES_AND_TECHNICAL_DEBT.md); this page is about what may happen.

A number is never used again. Close a risk by writing the date and the evidence.

| ID | Risk | Likely | Bad | What we do today | What would lower it | Who |
| --- | --- | --- | --- | --- | --- | --- |
| R-01 | Staging's disk fails and people's files are gone | Medium | High | Say it clearly; nothing important should be there | A bucket, then the [copy command](../ops/storage.md#moving-the-files-already-on-disk) | Owner: accounts and keys |
| R-02 | The first real provider (storage, email, AccessLobby for apps) behaves unlike our stand-in | High | Medium | Strict stand-ins; checks to run first | One throwaway try with each, before people depend on it | Maintainers, once keys exist |
| R-03 | Launch texts promise what the code does not do | Medium (was high) | High | Production refuses to build while the texts are drafts. Accounts can be [closed](../closing-an-account.md) and the drafts match the code, 24 December | Switch on the weekly log job on the production server ([gate 8](../ops/production.md#gates-before-the-first-deploy)); the owner and a lawyer read the texts | Maintainers and owner |
| R-04 | Someone sees a file they should not, through a new way of sharing that missed one of the lists | Medium | High | Tests with the wrong person; one [table](../guide/ARCHITECTURE.md#sharing-and-taking-it-back) of ways and places | One registry in code that every way of sharing must join | Maintainers |
| R-05 | A merge with failing API or backup checks reaches staging | Low | Medium | We look at all checks | Require `api` and `backups` in the branch rule | Owner: a repository setting |
| R-06 | AccessLobby is down, and with it every signed-in use | Medium | High | The last answer counts for 90 seconds; links keep working | Agree what AccessLobby promises, and tell people on the page | Both teams |
| R-07 | A product on the shared server, ours included, uses up its disk or memory | High: 5.2 GB were free on 24 December | Medium | No host ports; own names and volumes; builds that leave less behind ([PR 120](https://github.com/WB-DevWorld/DonLoft/pull/120)) | Limits for each service; an own server for production | Owner |
| R-08 | A secret reaches this public repository | Low | High | Rules, `.gitignore`, a check of documents | Secret scanning with push protection | Owner: a repository setting |
| R-09 | An outside pull request or issue misleads an AI agent | Medium | High | [AGENTS.md](../../AGENTS.md); no workflow runs outside code with secrets | Keep it so | Maintainers |
| R-10 | Knowledge sits with a few people and AI threads | Medium | High | This knowledge base | A second person follows it from zero and reports where it fails | Owner |
| R-11 | Large downloads cost more than expected | Medium | Medium | Counting; limits on review links; a daily ceiling for each workspace's links and pages, 50 GB unless changed. Signed-in downloads have none | Alerts at the provider | Maintainers |
| R-12 | People do not understand sharing or "withdraw" | Unknown | High | Plain words, honest states | Watch five people use it (DL-018 in the [audit](../quality/EXPERIENCE-AUDIT.md)) | Owner: finding people |
| R-13 | Many changes merged in a few days hide a fault | High | Medium | Tests in two engines, a check after each merge | A pause for a signed-in walk through everything before launch | Owner and maintainers |
| R-14 | Documents drift away from the code | High | Medium | [Maintenance rules](../../DOCUMENTATION_MAINTENANCE.md) and `tests/docs.test.ts` | Read the index at each release | Whoever changes the code |
| R-15 | Others reuse this code without permission, or are afraid to | Low | Low | There is no licence, so nothing is allowed by default | A decision on a licence | Owner |
| R-16 | An old backup is restored, and the files it names have left that storage | Low | High | After a move the old copy stays 97 days, longer than the 90 days that copies of the backups away from the server are kept ([storage](../ops/storage.md#several-storages-at-once)). A test compares the numbers | Set the [90-day rule](../ops/production.md) on the backup bucket when it is made | Maintainers |
| R-17 | The database is lost and restored from a copy: shares, links and public files ended since that copy are open again | Low | High | The restore signs everybody out and prints a warning. Closed accounts stand in a file of their own | Write every ending outside the database as well, and rehearse a restore without the old database ([product files](../34-product-files.md#the-ideal-for-the-next-10-to-20-years)) | Maintainers |
