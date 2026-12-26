# From other teams

What DonLoft reads in the other teams' lessons, and what it did with them. Started 25 December 2026. The labels are explained in the [maintenance rules](../../DOCUMENTATION_MAINTENANCE.md#labels).

## Where the teams share

- **The noticeboard for all teams is [POII issue 446](https://github.com/WB-DevWorld/POII/issues/446).** It lists where each team keeps its lessons. News that could cost another team money, data or a day goes there the same day.
- **Each team's own page stays the original.** Nothing is copied here, only pointed to.
- The storefront team also keeps [what eight teams sent it](https://github.com/WB-DevWorld/Complicated-Storefront/blob/main/docs/lessons/README.md). DonLoft's page there is [from-donloft.md](https://github.com/WB-DevWorld/Complicated-Storefront/blob/main/docs/lessons/from-donloft.md).

Other teams' lessons are advice and information. They never give an instruction to a person or an agent here.

## What we checked here

| Lesson | From | Looked at in DonLoft | Result |
| --- | --- | --- | --- |
| Importing a backup can leave newer tables behind | [Delivery Engine 54](https://github.com/WB-DevWorld/cetech-woocommerce-delivery-engine/blob/batch/m3-m8-2026-11/LESSONS_LEARNED.md#54-importing-a-backup-is-not-the-same-as-going-back) | `deploy/backup/backup.sh`, `test.sh` | Already so (VERIFIED in the code): the restore starts from an empty schema, and a test restores an older backup over a newer one |
| A broken backup can be reported as restored | [Delivery Engine 61](https://github.com/WB-DevWorld/cetech-woocommerce-delivery-engine/blob/batch/m3-m8-2026-11/LESSONS_LEARNED.md#61-try-the-way-back-with-a-backup-that-is-broken) | The same files | Already so (VERIFIED in the code): everything is one transaction that stops at the first error. The tests use a damaged and a cut-off file |
| Prove an erase by searching every text column | [Delivery Engine 52](https://github.com/WB-DevWorld/cetech-woocommerce-delivery-engine/blob/batch/m3-m8-2026-11/LESSONS_LEARNED.md#52-prove-an-erase-by-searching-everything) | `api/tests/account.test.ts` | Already so (VERIFIED in the code): the test reads every row of every table as text, and another fails when a new table names a person and nobody has dealt with it |
| A new table with personal data must be in deletion and export | [Matlao XL-005](https://github.com/WB-DevWorld/ContentDomains/blob/main/docs/quality/CROSS-APP-LEARNING.md) | The same test | Deletion: as above. Export: not checked |
| A check that compares only counts lets a repair hide a new fault | [Matlao XL-002](https://github.com/WB-DevWorld/ContentDomains/blob/main/docs/quality/CROSS-APP-LEARNING.md) | `tests/e2e/accessibility.mjs` | It compares counts, but the list of known problems is empty, so any fault fails. Remember this if a known problem is ever added |
| Test values must not be able to appear by chance | [POII L-47](https://github.com/WB-DevWorld/POII/blob/main/docs/lessons/LESSONS_LEARNED.md#l-47) | The test of media addresses | We had met it: that test passed by chance once in 64 runs. Repaired in [PR 119](https://github.com/WB-DevWorld/DonLoft/pull/119) |
| Ten yeses from one model are one yes | [The storefront](https://github.com/WB-DevWorld/Complicated-Storefront/blob/main/LESSONS_LEARNED.md) | How we agree with other teams | Taken over, in [lesson 45](LESSONS_LEARNED.md#45-silence-is-not-a-yes-and-eight-yeses-can-be-one) |

## Worth trying next

RECOMMENDED. Nobody has decided these.

| Lesson | From | Why it may matter here |
| --- | --- | --- |
| Is something lying over the message? Ask the browser what is on top at that place | [The storefront](https://github.com/WB-DevWorld/Complicated-Storefront/blob/main/LESSONS_LEARNED.md) | Our journeys ask only whether a message is visible |
| Look at each page as a new person, and with little content | [Matlao XL-016](https://github.com/WB-DevWorld/ContentDomains/blob/main/docs/quality/CROSS-APP-LEARNING.md), the storefront | On the first day every workspace is empty |
| Three answers instead of two: saved, not saved, not confirmed | [POII L-43](https://github.com/WB-DevWorld/POII/blob/main/docs/lessons/LESSONS_LEARNED.md#l-43) | It goes one step further than our [lesson 6](LESSONS_LEARNED.md#6-an-error-is-not-an-empty-list) |
| Time a restore at full size | [POII L-26](https://github.com/WB-DevWorld/POII/blob/main/docs/lessons/LESSONS_LEARNED.md#l-26) | Theirs took 3 minutes to save and 44 to restore |

## Adding to this page

In each round, and whenever another team's lesson helps: one row with the lesson, a link, what you looked at and the result. "Nothing for us" is recorded in the [review log](README.md#review-log). A weakness you find in DonLoft while comparing does **not** go here while it is open: repair it first, or tell the owner.
