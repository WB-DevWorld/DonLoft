# Identity, money and legal files

What exists since migration 0069, 25 December 2026. Someone who may edit marks a file or folder as an **identity**, **money** or **legal** document. The three kinds follow the same rules. A mark on a folder covers everything in it, also what is added later. DonLoft never marks anything by itself.

Server: `api/src/sensitive.ts`, `api/src/routes/sensitive.ts`. Pages: `components/SensitiveDialog.tsx`, `lib/sensitive.ts`. Tests: `api/tests/sensitive.test.ts`, `tests/e2e/sensitive.mjs`.

## What the mark does

| | Marked | Not marked |
| --- | --- | --- |
| Review links, [deliveries](35-deliveries.md), public pages, galleries, picture addresses that work by themselves | Refused (`sensitive_item`) | Allowed |
| Invitation for "anyone with the link" | Refused | Allowed |
| Invitation for one verified email address | Usable for 7 days | Up to 30 days |
| Access for a named person | 7 days unless chosen, at most 30 at a time | No end unless chosen |
| Given to an app | 7 days at most | Up to the time chosen |
| Seen by people who have a folder above it | No. Share the marked thing itself | Yes |
| Each opening | Noted: who, when, which version | Not noted |
| Kept offline on a device | No | Yes, for a person's own files |
| Addresses that let a browser fetch straight from storage | Not given | Given where switched on |

**Marking ends at once** the links, files in deliveries, pages, gallery entries, "anyone" invitations and media addresses the item has. They do not come back when the mark is taken off. People who have it keep it for 30 days at most.

## Rules that are easy to miss

- An editor may mark. Only an owner or manager takes a mark off, and they see who opened the file.
- The mark stays on a file that is moved out of a marked folder, copied, or restored from Trash.
- Sharing a folder that is itself marked, or lies in a marked one, shares everything in it: it was shared on purpose.
- Members of the same workspace still open marked files.
- Openings are noted once an hour for the same person, version and way (`sensitive.open` in `audit_event`), the owner's own too.
- A file request may point at a marked folder: senders only add files.
- An app's own storage cannot be marked. The owner may still take a marked file along in an export.
- A picture address that was signed before the mark can work for up to 5 minutes more at a media edge, if one is in use.

## After a restore from a backup

Marks set since the backup are put back, also with `--keep-access`, and access to those files ends within 30 days (`mark_sensitive` in `deploy/backup/backup.sh`). A mark that was taken off since comes back too, so a restore shows less and never more. A file that was moved into a marked folder since the backup returns to its old place without a mark of its own.

## For code that adds a way in

Read `sensitive` from the entry (`LABEL` in `api/src/entries.ts`). If the way needs no sign-in, call `refuseSensitive()` where it is made, check again where it is opened, and end it in `closeSensitive()`. If it opens the contents, call `noteOpened()`.
