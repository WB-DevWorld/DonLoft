# How much DonLoft can carry

Measured on 24 December 2026 with [`scripts/load-test.mjs`](../../scripts/load-test.mjs), which makes its own database, fills it and removes it. **Never run it against a shared server, staging included**; the script refuses any database that is not on the same computer.

```sh
npm --prefix api run build
LOAD_DATABASE_URL=postgres://postgres@127.0.0.1:5432/postgres node scripts/load-test.mjs
```

## Result

One copy of the API, PostgreSQL 16 and the test itself, all on one computer with 4 processors and 16 GB of memory. Files on its disk. 2,000 people with 100 files each, and one workspace of 50,000 files. Nothing failed.

| What | At once | Per second | Typical wait | 95 in 100 within |
|---|---|---|---|---|
| Open DonLoft (14 requests) | 1 | 67 | 0.01 s | 0.02 s |
| Open DonLoft | 100 | 91 | 1.1 s | 1.1 s |
| Open DonLoft | 300 | 90 | 2.6 s | 4.0 s |
| Open a workspace of 50,000 files, all of it | 1 | | 2.9 s | |
| Search it | 1 | 31 | 0.03 s | 0.04 s |
| List it for an export | 1 | | 9.5 s | |
| Add a 1 MB file | 20 | 89 | 0.2 s | 0.3 s |
| Add a 32 MB file | 10 | 6.5 | 1.5 s | 1.6 s |
| 20 people adding 1 MB files to one workspace | 20 | 70 | 0.3 s | 0.3 s |
| Public page, details | 100 | 1,339 | 0.07 s | 0.09 s |
| Public page, 1 MB file | 100 | 387 | 0.3 s | 0.3 s |
| 50 opening, 10 adding files, 10 downloading 32 MB | 70 | 61 | 1.1 s | 1.3 s |

The API used up to 370 MB of memory.

## What it means

- One copy opens DonLoft about 90 times a second. Past that, people wait longer; requests were not refused or lost at 300 at once.
- The API's single processor is the first limit for opening pages, then the 10 database connections. A second copy ([copies.md](copies.md)) is the way past it.
- A real server shares its processors with other things, and every person is a network away. Treat these as an upper bound, not a promise. Cloudflare, the storage provider and AccessLobby were not part of the test.

## Many addresses at once

Added on 26 December 2026: public pages (`/p/`) asked for as fast as possible, every time from a new address, as a flood of robots does. No
limit per address stops that. One copy answered 719 a second with 100 at once, 95 in 100 within 0.16 s, and none failed. That day's computer was slower
than the one above: public page details reached 789 a second instead of 1,339. What to do about a flood: [production](production.md#robots).

## What it found, fixed the same day

- **Several files added to one workspace at the same moment could fail.** Each addition held a reference to the workspace while asking for its lock, so PostgreSQL ended all but one of them. The lock no longer conflicts with those references (`lockTree` in `api/src/entries.ts`).
- **A very large workspace took minutes to open.** Every page of the list sorted the whole workspace again: 0.5 s for each of 253 pages. Migration 0032 adds the index the list is read from, and a page now takes 0.01 s.
- **The limit per address was too low for shared addresses.** 1,200 requests a minute is 85 openings, and one mobile network or office can be a single address. It is now 6,000, and 120 sign-ins instead of 30. The limit per person stays at 600.

## Known limits

- The page reads a workspace 200 items at a time, so one person opening more than about 115,000 files in a minute meets their own limit of 600 requests.
- Large uploads through the API are checked byte by byte, which is what uses the processor. Direct uploads ([storage.md](storage.md)) avoid that.
