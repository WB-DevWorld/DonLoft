# Closing a DonLoft account

How a person ends their DonLoft account, what is deleted, and what stays. This describes **what exists**, 24 December 2026 (VERIFIED in the code and its tests, not yet by a real person). Code: `api/src/account.ts`, `api/src/routes/account.ts`, `components/CloseAccount.tsx`.

## What the person does

**Settings, Close your DonLoft account.** The dialog says what ends and what stays, with the real numbers, and offers the export and the [copy to other storage](32-moving-out.md) first. An app they connected must be turned off before.

| | From asking until the day | On the day |
| --- | --- | --- |
| Their own files | They can open, download, export and copy them out. Nothing can be changed (403 `account_closing`) | Deleted for good, with earlier versions, Trash and everything about them |
| Links, public pages, files shared with others | Closed to everyone else | Gone |
| [Media addresses](29-media.md) | Stop, also at the media edge. Signed ones work again if they keep the account. Public photo sizes and an app's signing key end for good: publishing again, or the app, makes new ones | Gone |
| Storage of apps they connected | Same as their own files | Deleted |
| Files others shared with them | Open as before | They lose access |
| Teams | As before | They leave. Files stay with the organization, without the person's name |
| Changing their mind | **Keep my account**, on every page. Sharing works again | Not possible. Signing in again makes a new, empty account |

**The wait is 30 days**: `DONLOFT_ACCOUNT_CLOSING_DAYS`. The draft terms name the same number (`app/legal/details.ts`), and a test keeps the two equal. Change both. Asking twice does not move the date. A copy to the person's own storage that is still running finishes first.

## The two emails

With [email](ops/email.md) switched on, the person gets one message when the wait starts, with the date and how to keep the account, and one when the account has closed. So somebody whose session was misused hears of it in time. With email off nothing is sent, and no address is kept.

- They go to the address AccessLobby had verified for the session that asked. When staff start it, to the person's newest session that is still kept (a day after it expired at most); without one there is no email.
- That address waits in `account_closing` for the last day. It goes when the account closes or is kept. The last message is deleted as soon as it is sent or given up on, about a day.
- Keeping the account cancels a first message that has not left yet. At most 5 of each a day.
- An account that a restored backup brings back closes again without a second message. If a request was made after that backup, the restore keeps the request but not the address, so there is no last message.

## AccessLobby

DonLoft ends its own account only. The AccessLobby account stays, and the dialog says so.

**DonLoft does not learn when somebody's AccessLobby account ends** (VERIFIED: the contract has a sign-out message and refusals at sign-in, and nothing that says "this person is gone"). Their DonLoft account then stays, closed to them, until somebody asks. A suspension at AccessLobby can be temporary, so **it must never start a deletion here**. A signed notice of its own kind was asked for on 24 December ([request](https://github.com/WB-DevWorld/AccessLobby/issues/346)); once it exists and can be confirmed, it would start the same 30 days. For a person who can no longer sign in, staff use the command below, after making sure that the request really comes from that person.

```sh
docker compose exec api node dist/account-cli.js show  <person ID>   # what it holds, and whether it is closing
docker compose exec api node dist/account-cli.js close <person ID>   # start the 30 days, as the person's button does
docker compose exec api node dist/account-cli.js keep  <person ID>   # stop it
```

## What stays, and why

| What | How long | Why |
| --- | --- | --- |
| A file under a [hold](32-evidence.md), or with an abuse report that is still open | Until that ends. Nobody can open it. A job then deletes it | Evidence |
| Everything in a workspace staff [suspended](32-moderation.md) | Until the suspension is lifted | Evidence |
| Files in a team | The team decides | They belong to the organization |
| Audit records | No end date | They hold IDs, never names or file names. The ID no longer leads to a person |
| An empty row for the person, and the sizes and dates of what was deleted | No end date | Team files and records point at it |
| Database backups | 14 days on the server, up to 90 days in the copy away from it | They hold records, such as names of people and files, and not the files. Copies named `before-restore-*` stay until someone deletes them ([how](../deploy/staging/README.md#database-backups)) |
| What other people downloaded | | DonLoft cannot take it back |

The person is not told that a report or a hold exists: that could warn somebody under investigation. The dialog and the draft terms say in general that such files are kept.

## A restored backup does not bring an account back

The backup service keeps `closed-accounts`, a list of random IDs, next to the backups and in the copy away from the server. It is brought up to date every five minutes and before each backup and restore. A restore disables those people in the same step, and the API deletes what came back of them within a minute of its start. This also holds with `--keep-access` and on a new server.

Accounts that were *closing* follow the live database: a request made after the backup stays, and so does a change of mind. On a new server, which knows of neither, the wait is at least 7 more days.

If a server is lost, the list can miss accounts that closed after its last copy went out, one night at most. The audit record in the lost database was the only other trace.

## For whoever changes the code

- **A new table that names a person, or belongs to a workspace, must be cleared in `api/src/account.ts`.** `api/tests/account.test.ts` fails until it is, or until the test says why it can stay.
- A new way to open a file must need a workspace in state `active`. `closing` is closed to outsiders because of that.
- The job is `close-accounts`, once a minute.
- Turning off `DONLOFT_ACCOUNT_CLOSING_DAYS` is not possible; 1 is the least.

## Not built

- A message from AccessLobby when a person's account there ends.
- Closing a team. The organization owns it.
