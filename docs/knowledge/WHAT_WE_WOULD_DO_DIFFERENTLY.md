# What we would do differently

If DonLoft started again tomorrow. 24 December 2026. This is our recommendation, based on the [lessons](LESSONS_LEARNED.md); it is not a decided plan.

## The eight biggest changes

1. **One real file before the second screen.** The prototype showed the idea well. After its first version, the next step should have been a real upload, not six more versions.
2. **Owners of data first.** Person, organization and app as owners of a space, before sharing, limits or prices.
3. **Demo and product apart from day one.** Separate data, texts and storage. Every simulated page labelled, with a list of what must become real.
4. **Files safe before features.** A real bucket, a copy of it somewhere else, and one full restore, before galleries, comments and webhooks.
5. **Start what waits for others first.** Web address, server, storage account, sign-in registration, company details for the legal pages. They cost days of waiting and little work.
6. **Test the wrong path first where it matters.** Wrong person, lost answer, half a list, two tabs, second server, full disk.
7. **An outside reader after the first journey,** and one real person on a phone soon after.
8. **Reasons beside dates.** Every "wait until" with its reason, so that a moved date frees the work at once ([lesson 56](LESSONS_LEARNED.md#56-when-a-date-moves-look-at-everything-that-waited-for-it)).

## The order we would use

| Step | Finished when |
| --- | --- |
| 1. Repository, automatic checks, public-or-private decision, rules for agents | A broken change cannot merge |
| 2. Who owns, pays, deletes, leaves | Ten real cases have an answer the owner accepts |
| 3. Look at the server and register with AccessLobby | Address, return addresses and hosting are known |
| 4. One journey on staging with real sign-in | One person uploads on a phone and downloads the same bytes elsewhere |
| 5. Backup and restore of data **and** files | A lost server is rebuilt in a rehearsal |
| 6. Outside review | Every finding is fixed or accepted in writing |
| 7. Sharing, with misuse tests | The wrong person cannot open it, and withdrawal is honest |
| 8. First connected app | One other team uses it on staging |
| 9. Production, small and invited | An outside check watches it |
| 10. Everything else | Asked for by someone who uses it |

DonLoft did step 1 early, and step 4 early with test names (with real sign-in on 21 December). Steps 5 and 6 came late. Steps 8 and 9 are not reached.

## What we would keep

- Small pull requests that each leave `main` usable, so the project can stop on any day.
- PostgreSQL for data, jobs, limits and the outbox. No extra queue or cache was needed so far.
- One storage interface with a strict test server.
- The API document tested against the server.
- Accessibility checks that never allow a new problem.
- Rehearsing production on a throwaway computer.
- Defaults the owner can change later, stated openly, instead of stopping for every question.

## What we are not sure about

- Whether the prototype could have been shorter. It gave the owner something to judge, and many of its screens are still in use.
- Whether five parallel builds were faster than two after two. They finished building in about an hour, then waited for each other's checks. We did not measure it.
- Whether a static web app stays right if public pages must be found by search engines and shown with previews.
