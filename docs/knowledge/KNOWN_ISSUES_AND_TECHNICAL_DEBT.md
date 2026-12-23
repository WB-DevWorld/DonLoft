# Known issues and technical debt

Checked on 23 December 2026 against `main` at [`b077e7a`](https://github.com/WB-DevWorld/DonLoft/commit/b077e7a). What is simulated or not built is listed in the [implementation status](../handoff/IMPLEMENTATION_STATUS.md) and not repeated here. The [launch status](../handoff/STATUS.md) says what waits for the owner.

**Order:** *before real users* comes first, *soon* next, *later* last.

## Before real users

| Issue | Effect | What would close it |
| --- | --- | --- |
| Production has never been deployed | Nothing is proven there | The [seven gates](../ops/production.md) |
| Files on staging's disk have no backup | A lost disk loses them | A bucket, then the copy command ([storage](../ops/storage.md)) |
| Storage never tried with the real provider | Differences in deletes, headers and signatures may appear | The storage check in the runbook, on a throwaway bucket |
| On `main`, a restore from Trash brings sharing back, the first person to open an invitation gets it, and withdrawal is shown as complete at once | Access can be wider than the owner thinks | [PR 83](https://github.com/WB-DevWorld/DonLoft/pull/83), open |
| The Team page is a simulation on `main` | No shared ownership | [PR 82](https://github.com/WB-DevWorld/DonLoft/pull/82), open, and one real person choosing an organization |
| New sign-in behaviour ([PR 76](https://github.com/WB-DevWorld/DonLoft/pull/76)) not tried by a signed-in person | Unknown | A two-minute check on staging |
| Terms and privacy are drafts | Production refuses to build with them | The company's details and approval |
| Restoring an old backup can reopen access withdrawn since then | Known and reported by the restore, not prevented | A decision, then a step that closes that access again |

## Soon

| Issue | Effect | What would close it |
| --- | --- | --- |
| No real app uses app access or webhooks | The contracts are unproven | One team, one real call |
| [`app/page.tsx`](../../app/page.tsx) has 2,407 lines | Slow and risky changes | A state store, then a split |
| Sharing, review links and publishing still compare lists to find commands | The kind of guess that failed before | Named commands with tests for their order |
| No sweep for stored objects without a record | Space may be used by leftovers | A report first, deletion later |
| Copies named "(1)" from resent file requests before [PR 60](https://github.com/WB-DevWorld/DonLoft/pull/60) may remain on staging | Confusing, counted against the limit | A person looks and deletes |
| Nothing outside our own accounts watches the site | GitHub can start scheduled checks late | An outside check of `/health` |
| Multi-gigabyte export, Safari, real phones and screen readers untested | Unknown | People and devices |
| No load test | No basis for a promise about numbers | A measured test on a copy |

## Later

| Issue | Effect | What would close it |
| --- | --- | --- |
| Video, sound and document delivery designed, not built | Apps cannot rely on DonLoft for them | The owner's decision ([media](../29-media.md)) |
| No command to move files from a bucket back to disk | One-way move | Build it if it is ever needed |
| TypeScript 7 and newer Node type packages held back ([PR 6](https://github.com/WB-DevWorld/DonLoft/pull/6), [PR 7](https://github.com/WB-DevWorld/DonLoft/pull/7)) | The gap grows | A planned upgrade |
| Version tags exist only as a list | `git checkout v0.3.3` does not work until they are made | The owner or a maintainer creates them from [VERSIONS.md](../../VERSIONS.md) |
| Two migrations numbered `0008`, two documents numbered `31` | Confusing for readers. Harmless to the computer | Leave the migrations. Do not reuse numbers again |
| Price and competitor research is dated mid-December | Goes out of date | Check a figure before using it |

## Traps

- Port 443 could not be opened on GitHub's runners from 21 December. The cause is unknown; the tests use high ports ([PR 46](https://github.com/WB-DevWorld/DonLoft/pull/46), [PR 52](https://github.com/WB-DevWorld/DonLoft/pull/52)).
- A count that could not be made must be shown as unknown, never as zero.
- Every merge to `main` rebuilds staging on a server other teams share.
