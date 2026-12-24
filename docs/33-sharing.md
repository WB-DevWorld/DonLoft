# Sharing with people

How a person outside a workspace gets a file or folder. Server: `api/src/shares.ts`, `api/src/routes/shared.ts`, `sharing.ts` and `invites.ts`. Tables: `access_grant`, and from migration 0054 `share_cut`.

## What can be given

| | Look | Download | Add, rename, move inside, new versions | Move to Trash, delete, share on |
| --- | --- | --- | --- | --- |
| Can view | yes | no | no | no |
| Can download | yes | yes | no | no |
| Can edit | yes | yes | yes | no |

- A file can be shared as one fixed version or as always the latest. A folder, and editing, always follow the latest.
- Someone with a folder sees what is in it now and later. They never learn what is above or beside it, and cannot rename or move the shared folder itself.
- **What an editor adds belongs to the workspace that shared the folder** and uses its storage. Uploading does not make the uploader the owner.
- Can view is not copy protection. DonLoft offers no download and shows photos in a smaller size, but a document, sound or video must reach the browser to be shown. Pages must never promise more.

## When access ends

- Withdrawing, an end date, or the person giving it up ends it at once, for everything in the folder and for an upload that is still running.
- Trash ends all sharing of the item. **A restore never gives access back**, also not through a shared folder above it: `share_cut` marks the item as out of reach for every live share above. Moving the item out of the folder and in again, on purpose, removes the mark.
- Moving something out of a shared folder ends access to it.
- Restoring a database backup closes what was withdrawn, trashed or moved out since (`share_reach`, `deploy/backup/backup.sh`).
- A file blocked by staff disappears for recipients ([32-moderation.md](32-moderation.md)).

## Teams

Whoever may share outside the team ([team rules](../api/src/teams.ts)) may share a folder. Moving or copying existing files into a folder shared outside needs the same right, because it shares them. Uploading new files there does not.

## For code that adds a way in

Open a share with `openGrant()`, and reach an item only through `reached()`. Lock the tree before holding a grant, as withdrawing does, or the two wait for each other.
