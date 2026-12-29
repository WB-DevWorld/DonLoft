# Usage, plan limits and costs

DonLoft measures what each workspace uses and enforces the limits of its plan. It takes no payments:
Shop and MoneyMove own those, and DonLoft holds no prices and no income.

## Who sees what

| Page | Who | What |
| --- | --- | --- |
| Storage, Billing | Everyone in the workspace | Its own storage, limits and monthly usage |
| Operations, Costs, Profit, plan limits | Operators | Every workspace's usage, server health, recorded bills |

**Operators** are the AccessLobby person IDs in `DONLOFT_OPERATORS`, comma-separated. There is no
separate DonLoft login. An empty list means nobody. The server checks it on every request, so
hiding the pages is only tidiness. A person who is not on the list sees their own ID at
`/#operations`, ready to be added; the API reads the list when it starts.

AccessLobby answers who someone is and whether their sign-in is still good. Its peer guide leaves
permissions to each app and says an organization role grants nothing in one, so the list is DonLoft's.
Changes an operator makes are written to `audit_event`. File names, contents and links never appear.

## What is measured

- **Stored.** `usage_entry` records every change in stored bytes, so the monthly average is exact:
  each byte counts for the time it was there. Trash and earlier versions count; restoring does not.
- **Downloaded.** `usage_transfer` has bytes and requests per workspace, UTC day and kind: `files`
  (members), `previews` (photo sizes), `shared`, `links` (review links, public pages, galleries) and
  `export`. The workspace that owns the file is counted, whoever downloads it.
  - A download cut short counts what was sent. A byte range counts the range.
  - When browsers fetch from storage directly, handing out the address counts as one whole download,
    because the storage does not report back.
  - Each API copy writes its counts every 10 seconds and when it stops. A crash loses at most that.
  - Counting began when migration 0026 ran on that server. The pages say so, rather than show 0.
- Months are UTC calendar months. A month still running is averaged over the days so far.

## Weekly use, in totals

Operations, Weekly use shows the last 12 weeks (from Monday, UTC) in five numbers (`api/src/weeks.ts`):

| Number | Counts |
| --- | --- |
| Sent for the first time | People who shared or published something for the first time: access, invitation, review link, link with several files, public page or gallery. Giving a file to an app does not count |
| Sent again | Of those, who did it again on a later day within 14 days. "So far" until the 14 days are over for all |
| Opened | Review links, links with several files, invitations and public pages opened for the first time, by anyone, the sender included. Links count from the day migration 0076 ran; earlier weeks say "Not counted". Links with several files count from migration 0081 |
| Answered | Files a visitor commented on, approved or wants changed, links with several files that got such an answer, and file requests that received files. Each once a week |
| Paying and stayed | "Not known" until Shop sends payment records |

They are totals from records DonLoft keeps anyway. The one thing added is the time at which a link was
first opened, without who. No names of files, people or workspaces are in the answer, nothing is sent to an outside service, and
when an account closes, its part leaves the past weeks too.

## Plan limits

A plan has a name, a storage limit, an optional largest file and an optional number of days in Trash. It can also leave "Send your own files like this" off the [links its workspaces send](35-deliveries.md). A workspace without one has the
server's `DONLOFT_DEFAULT_QUOTA_BYTES` and `DONLOFT_MAX_UPLOAD_BYTES`; a plan never lifts the latter.
Without days in Trash the server's `DONLOFT_TRASH_RETENTION_DAYS` applies (30).

- Changing a plan changes every workspace that has it, at once.
- After a limit is lowered below what a workspace holds, its files stay readable and new uploads are
  refused with `quota_exceeded`.
- Fewer days in Trash apply to what is trashed from then on. More days apply at once. Either way, an
  item never gets less time than it was promised ([keeping files](32-keeping-files.md)).
- Downloads by members are measured, not limited.

## The daily limit on links and public pages

Links and public pages need no sign-in, so what they send from one workspace in a day (UTC) has a limit.
Operators change it under Operations, Workspaces and plans, for every workspace at once. It counts from the
next download, what was sent earlier that day included. At the limit visitors are asked to come back the next
day; members are not affected. Until an operator has saved one, the server's `DONLOFT_PUBLIC_DAILY_BYTES`
applies (50 GB); after that the server's setting is not used.

`quota.entitlement_revision` goes up with each change, for the day Shop sends plan changes itself.

## Costs and profit

Bills are typed in from invoices, by month and currency. Currencies are never added together or
converted. Profit shows income as not known until Shop sends it. Until then it divides the bills by
each workspace's share of the average bytes stored: what that workspace must bring in to cover itself.

The price calculator, price list and provider pages are planning tools with public prices. For
operators the calculator starts with this month's measured usage; the other workloads are examples.
