# Deliveries: several files in one link

A delivery is up to 200 files, or a folder, in one link that opens without an account. It is for sending finished work: whoever opens it sees one page with every file and can take one, or all as a ZIP. Server: `api/src/deliveries.ts`, `api/src/routes/deliveries.ts`, `api/src/zip.ts`. Tables: `delivery` and `delivery_item`, migration 0077. Every address is in the [API document](06-api.yaml), under "Deliveries".

## How people send

**Send** is in the menu of a file or folder, in the bar for a selection, and on an open file (`components/Send.tsx`). It has three ways, and nothing else to learn first:

| Way | Who gets in | For |
| --- | --- | --- |
| Send a link | Anyone with the link, no account | One file, several, or a folder: a delivery |
| Invite a person | One person, signed in | One file or folder ([sharing](33-sharing.md)) |
| Publish | Everyone, on a public page | One file |

A sensitive document only offers "Invite a person". Review links, for comments or for following later changes, are in Manage access, and Send points there. "Anyone with the link" used to be the name of an invitation that only the first person could use; that one is now called "The first person who opens the link".

Somebody new meets this first: with no files, Home says "Send your first file", and once the chosen files are uploaded the Send panel opens by itself. With up to five files and nothing shared yet, Home still offers it.

Files sent to DonLoft from an Android phone's share menu can go straight on: **Save and send a link** saves them in Private and opens the Send panel with them once all are uploaded.

Pressing "Create link" again after a lost answer finds the same link. A file in a live delivery counts as shared: its entry says in how many (`deliveries`), Manage access lists them, and Make private takes the file out of all of them.

## What is fixed when it is sent

- **The exact version, name and folder of each file.** A newer version, a new name or a file added to the folder later never changes a delivery. To send something newer, send again.
- A folder means what is in it at that moment, with its folders inside. A folder with more than 200 files is refused; nothing is left out silently.
- Files that may not leave are left out, and the answer names each one with the reason (`leftOut`): marked as an identity, money or legal document, still being checked, or blocked. The Send panel shows them. A single file or folder that may not leave is refused, and if nothing remains, nothing is sent.

## What the sender chooses

An end after 1, 7 or 30 days, and if they like a title, a message, a password, a download limit and [**Ask for approval**](client-approval.md). Once the link is made, the panel leads to its [receipt](receipts.md) and can put it on a [client's page](client-pages.md). All of it can be changed later, and the link can be ended at once. There is no delivery without an end date. A workspace can have 1,000 live deliveries.

**One visitor counts once a day against the download limit**, however many of the files they take. This differs from a review link, which counts each version: a limit of 5 means five people, not five files.

The sender can ask for approval (`answers`): whoever opens the link then [approves the files or asks for changes](client-approval.md). A [receipt](receipts.md) says when it was opened, downloaded, answered and ended.

## When it ends

| What happens | The delivery |
| --- | --- |
| The end date passes, or the sender ends it | Closes |
| A file goes to Trash, or is marked as sensitive | Loses that file for good. Restoring the file does not bring it back. With no file left it closes |
| Staff block a file | Hides it while the block stands |
| Staff block the delivery, or suspend the workspace | Closes while that stands |
| Who sent it leaves the team or may no longer share there | Closes. It is not handed over |
| Who sent it loses a department | Loses the files of that department |
| A database backup is restored | Everything ended since stays ended (`deploy/backup/backup.sh`) |

Earlier versions that a live delivery uses are kept by the [clean-up](32-keeping-files.md). A live delivery can also stand on a [client page](client-pages.md), which leads to the same link and opens nothing by itself.

## What the receiver sees

`#delivery/{token}` (`components/Delivery.tsx`): the title, the message, the number of files, the size and the last day, one button for everything as a ZIP, and each file to open or download, under the folder it was in. A password is asked first. If the link ends while the page is open, the next press says so and the files leave the screen. A link with a download limit shows no small pictures, because looking would then not be counted. Below the files are "Send your own files like this", which a plan can leave out (Operations, Workspaces and plans), and a way to report the link. `tests/e2e/delivery.mjs` plays it with 20 files on a phone-sized screen; no real phone has been tried.

## For anyone building on it

- Open a delivery only through `resolveDelivery()` or `resolveDeliveryFile()`. They check the password, the end date, the staff blocks and each file. A route that reads the tables itself skips all of that.
- The two functions that end deliveries are in `api/src/delivery-ends.ts`, which must import nothing that runs. Putting them in `deliveries.ts` made an import cycle that stopped the API from starting; the tests found it.
- Traffic counts against the workspace's daily limit for links and public pages.
- The ZIP is written while it is sent, without compression, so nothing is stored for it and its size is known beforehand. It cannot be continued after a break: a single file can.
- A delivery can be reported as a whole or by file ([abuse reports](32-moderation.md)).
- Webhooks do not tell apps about deliveries.
- The limits above are first choices, not measured needs.
