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
| A new table with personal data must be in deletion and export | [Matlao XL-005](https://github.com/WB-DevWorld/ContentDomains/blob/main/docs/quality/CROSS-APP-LEARNING.md) | The same test | Deletion: as above. Export: it holds the files, versions, sharing, comments and history ([list](../32-moving-out.md)). We found no test that compares it with the tables, as deletion has |
| A check that compares only counts lets a repair hide a new fault | [Matlao XL-002](https://github.com/WB-DevWorld/ContentDomains/blob/main/docs/quality/CROSS-APP-LEARNING.md) | `tests/e2e/accessibility.mjs` | It compares counts, but the list of known problems is empty, so any fault fails. Remember this if a known problem is ever added |
| Test values must not be able to appear by chance | [POII L-47](https://github.com/WB-DevWorld/POII/blob/main/docs/lessons/LESSONS_LEARNED.md#l-47) | The test of media addresses | We had met it: that test passed by chance once in 64 runs. Repaired in [PR 119](https://github.com/WB-DevWorld/DonLoft/pull/119) |
| Ten yeses from one model are one yes | [The storefront](https://github.com/WB-DevWorld/Complicated-Storefront/blob/main/LESSONS_LEARNED.md) | How we agree with other teams | Taken over, in [lesson 45](LESSONS_LEARNED.md#45-silence-is-not-a-yes-and-eight-yeses-can-be-one) |
| Compare the time limits of every step a person passes, also across two systems | [AccessLobby 86](https://github.com/WB-DevWorld/AccessLobby/blob/main/docs/handoff/LESSONS_LEARNED.md) | `api/src/oidc.ts` | **True for us, repaired** ([lesson 50](LESSONS_LEARNED.md#50-walk-the-whole-journey-with-a-clock)) |
| After a restore, rehearse the next release too | [The storefront](https://github.com/WB-DevWorld/Complicated-Storefront/blob/main/LESSONS_LEARNED.md#a-restore-that-worked-and-would-have-stopped-the-next-release) | `deploy/backup/test.sh` | Already so (VERIFIED in the code): after restoring an older backup, the test applies the missing migration again |
| Two failed counts look the same: empty equals empty | [ERPNext L-78, Delivery Engine](https://github.com/WB-DevWorld/POII/issues/446) | Every script that compares, and the one place with `<( … )` | Already so (VERIFIED in the code): a restore check with no tables stops. In `deploy/production/rehearse.sh` the next line counts the containers, so an empty answer fails there |
| Cloudflare can keep a "not found" for an address that has just opened | [The storefront](https://github.com/WB-DevWorld/Complicated-Storefront/blob/main/LESSONS_LEARNED.md#the-cdn-kept-a-not-found-for-a-shop-that-had-just-opened) | `api/src/app.ts` | Already so for the API (VERIFIED in the code): every answer without a rule of its own says `no-store`. Not looked at from outside |
| Test approved changes together before they merge together | [POII L-67](https://github.com/WB-DevWorld/POII/issues/446) | [PR 140](https://github.com/WB-DevWorld/DonLoft/pull/140) | We work this way since 24 December, and it stopped a fault the same evening ([lesson 54](LESSONS_LEARNED.md#54-a-shared-limit-fills-up-one-small-addition-at-a-time)) |
| Signing out of one app leaves the shared sign-in open | [Tool Tracker L-055](https://github.com/WB-DevWorld/POII/issues/446) | `components/SignOut.tsx` | Already so (VERIFIED in the code): the dialog says it and offers both |
| Count how often a planned job really ran | [ERPNext, Matlao, the CETECH shop](https://github.com/WB-DevWorld/POII/issues/446) | The starts of both outside checks, 22 to 29 December | **True for us**, documents corrected ([lesson 63](LESSONS_LEARNED.md#63-a-check-planned-for-every-hour-runs-four-times-a-day)) |
| "12,50" is read as 1250 | [CashNarra, Matlao, Delivery Engine 93](https://github.com/WB-DevWorld/POII/issues/446) | `lib/operator.ts`, and every number field | **True for us, repaired** ([lesson 64](LESSONS_LEARNED.md#64-a-comma-can-make-a-price-a-hundred-times-too-high)) |
| An error message can carry people's data | [AccessLobby, Matlao](https://github.com/WB-DevWorld/POII/issues/446) | `deploy/backup/backup.sh`, `api/src/db.ts`, `api/src/observe.ts` | **True for us, repaired** on 28 and 29 December ([lesson 58](LESSONS_LEARNED.md#58-a-failed-restore-prints-the-row-it-stopped-at)). The API's own request log was already clean (VERIFIED in the code): it drops the details and cuts quoted values |
| Switching off the refused row in the server's log works only for the database's administrator | [Medusa](https://github.com/WB-DevWorld/POII/issues/446) | `deploy/backup/backup.sh` | Already so (VERIFIED in the code): the restore asks for it only when it may, so another user can still restore |
| A good copy can fail on a new server, because it names roles that only the old one had | [The CETECH shop](https://github.com/WB-DevWorld/Complicated-Storefront/blob/main/LESSONS_LEARNED.md#good-copies-that-a-new-server-could-not-have-used) | `deploy/backup/backup.sh`, `api/migrations` | Already so (VERIFIED in the code): no migration makes a role or gives one a right, and the weekly check restores into an empty server of its own |
| Removing a column closes the way back | [The CETECH shop](https://github.com/WB-DevWorld/Complicated-Storefront/blob/main/LESSONS_LEARNED.md#a-removed-field-that-would-have-closed-the-way-back) | All migrations, `deploy/release/rehearse.sh` | Already so (VERIFIED in the code): none removes a table or column, and the rehearsal runs the older version on the newer database |
| An older migration can refuse to run again because of a newer one | [AccessLobby](https://github.com/WB-DevWorld/POII/issues/446) | `api/src/db.ts` | Does not fit (VERIFIED in the code): each file runs once |
| A running container can lose files mounted from the repository at the next Dokploy deployment | [AccessLobby](https://github.com/WB-DevWorld/POII/issues/446) | Both Dokploy Compose files | Does not fit (VERIFIED in the files): nothing is mounted from the repository |
| A check that starts with `!` never stops a script | [Medusa, AccessLobby](https://github.com/WB-DevWorld/POII/issues/446) | All workflows and scripts | Already so (VERIFIED in the files): each one stands in a condition or is followed by its own stop |
| Attach a page listener once | [Tool Tracker](https://github.com/WB-DevWorld/POII/issues/446) | Every effect in `components`, `lib` and `app` | Already so (VERIFIED in the code): no effect without a list of dependencies adds a listener |
| Behind a service worker the server sees another `Sec-Fetch-Dest` | [Matlao](https://github.com/WB-DevWorld/POII/issues/446) | `api/src`, both Caddyfiles | Does not fit (VERIFIED in the code): nothing reads these headers |
| In Node 24 `pipeline()` throws when the visitor has already left | [Tool Tracker](https://github.com/WB-DevWorld/POII/issues/446) | `api/src` | Does not fit (VERIFIED in the code): we use it to write to disk, never to answer a visitor |

## Worth trying next

RECOMMENDED. Nobody has decided these.

| Lesson | From | Why it may matter here |
| --- | --- | --- |
| Is something lying over the message? Ask the browser what is on top at that place | [The storefront](https://github.com/WB-DevWorld/Complicated-Storefront/blob/main/LESSONS_LEARNED.md) | Our journeys ask only whether a message is visible |
| Look at each page as a new person, and with little content | [Matlao XL-016](https://github.com/WB-DevWorld/ContentDomains/blob/main/docs/quality/CROSS-APP-LEARNING.md), the storefront | On the first day every workspace is empty |
| Three answers instead of two: saved, not saved, not confirmed | [POII L-43](https://github.com/WB-DevWorld/POII/blob/main/docs/lessons/LESSONS_LEARNED.md#l-43) | It goes one step further than our [lesson 6](LESSONS_LEARNED.md#6-an-error-is-not-an-empty-list) |
| Time a restore at full size | [POII L-26](https://github.com/WB-DevWorld/POII/blob/main/docs/lessons/LESSONS_LEARNED.md#l-26) | Theirs took 3 minutes to save and 44 to restore |
| Delay every request by 300 ms in one browser test | [Tool Tracker L-029](https://github.com/WB-DevWorld/POII/issues/446) | People act while a page still loads. Our journeys run against a server on the same machine |
| Follow a refusal to its end, on both sides | [AccessLobby 89](https://github.com/WB-DevWorld/AccessLobby/blob/main/docs/handoff/LESSONS_LEARNED.md) | A refused person can now ask to be let in at AccessLobby. Our page could lead there |
| When one thing can arrive in two ways, run the same test through both | [The storefront](https://github.com/WB-DevWorld/Complicated-Storefront/blob/main/LESSONS_LEARNED.md#every-part-was-tested-and-the-walk-through-all-of-them-still-found-a-wrong-company) | Files arrive by upload, by file request and from apps |
| Look at one real answer before you write the pretend one | [The storefront](https://github.com/WB-DevWorld/Complicated-Storefront/blob/main/LESSONS_LEARNED.md#a-pretend-answer-that-was-kinder-than-the-real-one) | Sign-in and membership answers here come from a stand-in |
| Several questions to the database don't see the same moment, not even in one transaction | [The CETECH shop](https://github.com/WB-DevWorld/Complicated-Storefront/blob/main/LESSONS_LEARNED.md#half-of-a-change-and-a-page-that-waited-for-nothing) | Our longer answers are put together from several questions |
| Write down three more cases of the same kind before you say "nothing to change" | [Delivery Engine 93](https://github.com/WB-DevWorld/POII/issues/446) | It found our comma. The rows above that were only read deserve it too |
| Restore with the old server really gone | [The CETECH shop](https://github.com/WB-DevWorld/Complicated-Storefront/blob/main/LESSONS_LEARNED.md#good-copies-that-a-new-server-could-not-have-used) | Our rehearsal has not used the real buckets |
| Leave one browser open while another person works | [ERPNext](https://github.com/WB-DevWorld/POII/issues/446) | Open pages now follow changes; nobody has tried two people side by side on staging |
| Test with the version you ship | [Tool Tracker](https://github.com/WB-DevWorld/POII/issues/446) | GitHub uses Node 24, as our images do. A computer with another version can say "passed" for the wrong one |

## Adding to this page

In each round, and whenever another team's lesson helps: one row with the lesson, a link, what you looked at and the result. "Nothing for us" is recorded in the [review log](README.md#review-log). A weakness you find in DonLoft while comparing does **not** go here while it is open: repair it first, or tell the owner.
