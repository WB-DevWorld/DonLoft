# DonLoft experience standard

**Version 2.4.0 · 31 December 2026 · Kept by DonLoft's maintainers**

A new promise or a removed one changes the first number. A new rule changes the second. Clearer wording changes the third.

## Who it is for, and the job

**The job: own, share, retrieve and leave.** A person keeps a file, lets the right people see the right version, gets it back unchanged, and can take everything away.

| Person | What they come for | Where they often are |
| --- | --- | --- |
| Someone with files of their own | Keep, find and send a file | A phone, sometimes on a slow or paid connection |
| A member of a team | Work in files the organization owns | A computer, switching between their own and the team's files |
| Someone who receives a file | Open one file | Any browser, often with no account |
| A developer of another app | Store files for that app's users | The API, webhooks and Developers page |
| DonLoft's operators | Notice and repair a problem | Operations, logs and metrics |

**Tone.** Calm, short and exact. Say what happened, then what to do. No jokes about lost files. No blame.

## Promises, and what makes each true

| Promise | True only when | Test |
| --- | --- | --- |
| Your file is saved | The server has checked its digest and finished the upload | `api/tests/files.test.ts` |
| Only the people you chose can open it | The server decides at every read. What the screen shows never grants access | `api/tests/sharing.test.ts` |
| Someone sees the version you chose | The grant or public page names that version. A review link says that it follows the latest one | `api/tests/sharing.test.ts` |
| Access has ended | The server has said so. A press of a button is not enough | `tests/e2e/withdrawal.mjs` |
| DonLoft's copy is gone from a device | That browser has reported it. Until then it is "waiting" | `tests/e2e/withdrawal.mjs` |
| You can leave with everything | The export holds every version, Trash included if chosen | `api/tests/export.test.ts` |
| You can close your account | The server has given the date. Until then you can change your mind, and nobody else can open your files | `api/tests/account.test.ts`, `tests/e2e/close-account.mjs` |

**Never promise** that a file someone downloaded, printed or photographed can be taken back. Say so where people withdraw access.

## Who confirms what

| Event | Who confirms it | Who owns the next step if it fails |
| --- | --- | --- |
| Signed in | AccessLobby | AccessLobby. DonLoft says which of the two did not answer |
| Member of a team | AccessLobby says who belongs to the organization. A manager in DonLoft lets them in | The team's manager |
| Uploaded, shared, withdrawn | DonLoft's server | The person can try again. DonLoft's maintainers, if it repeats |
| Removed from a device | That device's browser | Nobody can force it. The owner sees that it is still waiting |
| An app received a file | The app, by downloading it | The app's team |
| An email arrived | Nobody. DonLoft only knows that it was handed over | The person can copy the invitation link |

## States every action has

| State | What people see | Never |
| --- | --- | --- |
| Working | What is happening ("Saving…"). The button cannot be pressed twice | A result |
| Done | What is now true, after the server agreed | "Done" because nothing failed yet |
| Refused | The reason in plain words and what to do. The screen shows the state before | The failed change left on screen |
| No answer | "DonLoft did not answer. Check your connection and try again." | A browser's own error text |
| Cannot tell | That the list may be out of date, and that DonLoft is checking again | A guess |
| Empty | What belongs here and the next step | The same look as an error |
| Offline | What this device has, and from when | Anything that looks up to date |

A failure message appears where the person is, inside the open dialog if there is one, and stays until they dismiss it. A count that could not be made is "unknown", never zero.

## Words

One word for one thing, in the menu, the dialog title, the button and the message.

| Use | For | Not |
| --- | --- | --- |
| Remove | Ending one person's access | Revoke, delete |
| Withdraw | Ending a review link or an invitation | Revoke, cancel |
| Unpublish | Ending a public page | Withdraw |
| Stop | Ending an app's use of a file | Revoke, disconnect |
| Close, Keep | Ending one's own DonLoft account, and changing one's mind | Delete, deactivate, cancel |
| Move to Trash, Delete forever | The two steps of deleting | Remove |
| Version | One saved state of a file | Revision |
| Kept offline | DonLoft's copy on this device | Pinned |
| Saved copy | What someone downloaded and DonLoft cannot reach | Cached copy |

## Look and controls

- Colours, spacing and type are the variables in `app/globals.css`. Add no new colour in a component. [Design baseline](../04-experience.md#visual-language).
- Saturated blue is for the action, the place and the focus. Red is for what cannot be undone.
- The person's own files are the loudest thing on the screen.
- Everything works with a keyboard. Closing a dialog returns the focus to what opened it.
- The menu has five places. A new page becomes a tab of one of them or goes under More (`components/Sidebar.tsx`); a new file action goes under More. No page may be reachable by its address only.
- The browser's Back button closes what is open, one thing at a time, and stays on the page (`lib/back.ts`; a new dialog gets this from `useModalDialog`).
- An open page shows what others did when the person comes back to it or uses it, without loading it again. The bell lights only for what somebody else did.
- A list to choose a file from shows its picture, not only its name, and takes an upload in the same place (`components/Look.tsx`).
- A file is checked against the place where it will be seen when it is chosen. If it can later disappear from there, its owner hears so before, and the place says so afterwards.
- A button that cannot be pressed has its reason beside it. In a form it can be pressed, and the empty field says what is missing.
- A picture that cannot be drawn shows the sign of its kind.
- An icon that means something has words for a screen reader.
- WCAG 2.2 level AA is the floor. `tests/e2e/accessibility.mjs` refuses new failures. Passing it does not prove that the pages are accessible.
- Dates and times follow the person's device. The text is English only for now.

## A slow or paid connection

- Lists fetch a small picture when it comes near the screen, in a size the server made, never a large original.
- **Use less data** in Settings takes the smallest size, and draws a picture that has no sizes only from a file up to 256 KB. Without a choice, DonLoft follows the browser's own data saver. A file over 2 MB then shows its size and a small picture before it is fetched, and an upload over 10 MB waits for Wi-Fi where the browser names the network (Android). One press goes ahead. It never changes a file, and never hides a price, an audience or a consequence.
- An upload, or a file sent to a file request, outlasts a lost connection: the page says that it is waiting, carries on by itself, and after it was closed sends only what is missing. An unfinished file is kept for a day.
- An answer that has not come after 45 seconds is treated as no answer. Uploads and downloads have no such limit.

| Budget, compressed | Limit | On 28 December | Kept by |
| --- | --- | --- | --- |
| Scripts for the first page | 185 KB | 162 KB (348 KB on 24 December) | `tests/export.mjs` |
| Styles for the first page | 20 KB | 14 KB | `tests/export.mjs` |
| Scripts that opening the app adds | 65 KB | 61 KB | `tests/export.mjs` |
| Styles that opening the app adds | 10 KB | 6 KB | `tests/export.mjs` |
| Main picture of the website on a phone | 70 KB | 61 KB | `tests/export.mjs` |
| Demo samples downloaded by a real build | None | None | `tests/export.mjs` |

Scripts for browsers from before 2018 are not counted: other browsers do not download them.

Someone signed in never downloads the website's pictures, and a visitor of the website never downloads the app. A page or dialog that is not needed to show the file list comes later (`late()` in `components/Late.tsx`).

**Time.** Goal: the main content within 2.5 seconds on a phone, at 1.6 Mbit/s with 150 ms delay and a processor slowed 4 times. VERIFIED on 28 December 2026 in Chromium on a development machine, first visit without copies on the device: signed in with a few files 2.2 to 2.5 seconds; a new, empty workspace 2.4 to 2.5 (6.5 before); the website 2.4 to 2.5; a workspace of 2,000 items 2.8 to 2.9 (7.6 before), which is above the goal. No automatic check measures time yet, and nobody has measured on real phones and connections ([DL-020](EXPERIENCE-AUDIT.md)).

## Changing this standard

Change it in the pull request that changes the behaviour, raise the version and add a line here.

| Version | Date | Change |
| --- | --- | --- |
| 1.0.0 | 24 December 2026 | First version |
| 2.0.0 | 24 December 2026 | New promise: people can close their account |
| 2.1.0 | 28 December 2026 | Sending to a file request, and uploads, outlast a lost connection. Less data asks before a large file |
| 2.2.0 | 28 December 2026 | New rules: what others did shows without reloading, and Back closes what is open |
| 2.3.0 | 28 December 2026 | Opening in 2.5 seconds on a slow phone connection is a goal, with smaller limits on what a first visit downloads |
| 2.4.0 | 31 December 2026 | New rules: choosing by picture, a file's rules against its place, and a reason for every button that cannot be pressed |
