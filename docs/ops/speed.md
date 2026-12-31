# How long people wait

Status on 31 December 2026: **measured; the repairs are built on a branch and wait there.** They are
not merged, because the owner asked for a full audit of the project before more changes. Nothing here
was measured on staging or on a real phone.

The test is `scripts/speed-test.mjs`: a phone-sized Chromium on a slow connection (1.6 Mbit/s, 150 ms,
a four times slower processor), its own API and database, and 22 steps from opening DonLoft to opening
a shared link. Never point it at a shared server. `scripts/used-workspace.mjs` fills a workspace the
way years of use would: 5,200 things in Trash, 8,000 earlier versions, 5,000 ended links, sendings and
shares of each kind, 5,000 answered comments, 100,000 lines of history.

## Targets

For 3 of 4 visits. The first two are Google's public limits. The third is our own aim, taken from
research on attention, and not a standard.

| What | Target |
| --- | --- |
| The main content of a page is there | 2.5 s |
| The screen answers a press | 0.2 s |
| The result of a press is there | about 1 s, at most 2 s |

## Result

Main at 67a380d against the branch, on the same computer, PostgreSQL. New workspace: 4 rounds each, the
time 3 of 4 visits stay within. Used workspace: 1 round on main and 3 on the branch, so read it as an
order of size.

| Step | New, main | New, branch | Used, main | Used, branch |
| --- | --- | --- | --- | --- |
| Open DonLoft, signed in | 2.95 s | 2.56 s | 3.86 s | 3.11 s |
| Open a link with files, no account | 2.77 s | 2.72 s | 2.83 s | 2.78 s |
| Open a photo | 1.29 s | 0.75 s | 1.06 s | 0.77 s |
| Open a document | 0.93 s | 0.86 s | 1.22 s | 0.97 s |
| Add a small file: it is in the list | 1.01 s | 1.06 s | 6.88 s | 1.09 s |
| Add ten small files | 10.26 s | 3.88 s | 69.48 s | 4.09 s |
| Screen answers "Go to my files" | 0.40 s | 0.26 s | 0.42 s | 0.30 s |

Every other step stays within 0.7 s in all four. With 100 other people working at once (main, 3 rounds)
the times hardly change, except opening in the seconds when all 100 start: up to 4.7 s.

## What is slow, and why

1. **All of Trash is read again after every change.** The page reads the whole workspace, page after
   page, at opening and after every file, and Trash is part of it. With 5,200 things in Trash that is
   26 requests, one after another. This is the 69 seconds.
2. **All answered comments are read again too**: 1.8 MB before compression for 5,000 of them.
3. **Files are sent one at a time**, each followed by a full reading of the list.
4. **Each date in a list made its own date formatter**, a costly thing to make, several times per file.
5. **A photo waits for the whole original**, although a small picture of it is already on the screen.
6. **Opening asks for the list only after the sign-in has answered.**
7. **A link asks for what it shows only after the app has been downloaded.**

The server itself is not slow: ended links, shares, earlier versions and history do not slow its lists.

## What the branch changes

- Only the start of Trash is read; the rest when Trash, Storage or Billing is opened.
- `GET /v1/scopes/{scopeId}/threads` takes `itemId` and `resolved`. The page reads the open comments, and
  the answered ones of a file when it is opened. Without a filter the answer is as before.
- Three files are sent side by side, large ones one at a time, and one reading of the list serves all
  that arrived meanwhile (`lib/together.ts`). Names and folders are still given in turn.
- One date formatter for all lists. A long folder is drawn 60 files at a time while scrolling, so the
  browser's own search in the page finds only what is drawn; DonLoft's search finds all.
- A photo shows its small picture until the original is there.
- The browser remembers the id of the person's own workspace while they are signed in, and asks for its
  list at once. The id gives no access. It is forgotten at sign-out.
- A link's address asks for its data and its part of the app at once.

## Still open

- Opening and shared links are still above 2.5 s. For links the early request gained almost nothing.
  What is left is mostly the download of about 230 KB of scripts and the drawing after it.
- The test serves HTTP/1.1, which allows six downloads at a time. The real site is behind Cloudflare,
  where more run at once, so the real gain can differ. The test should use HTTP/2.
- Drawing a folder with thousands of files was changed but not measured.
- Checked on the branch: types, style, 297 unit tests, the comment tests of the API, the size budgets.
  **Not run: the browser journeys and the rest of the API tests.** They must pass before a merge, with
  extra care for pause, cancel and retry of several uploads, and for folders sent whole.
- There is no check yet that fails when a step becomes slow (`SPEED_CHECK=1` exists, but its steadiness
  on shared machines is unknown).
