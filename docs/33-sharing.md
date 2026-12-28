# Sharing with people

How a person outside a workspace gets a file or folder. Several files in one link, without an account: [deliveries](35-deliveries.md). Server: `api/src/shares.ts`, `api/src/routes/shared.ts`, `sharing.ts` and `invites.ts`. Tables: `access_grant`, and from migration 0054 `share_cut`.

People find all of it under **Send** and **Manage access** in a file's menu.

## What can be given

| | Look | Download | Add, rename, move inside, new versions | Move to Trash, delete, share on |
| --- | --- | --- | --- | --- |
| Can view | yes | no | no | no |
| Can download | yes | yes | no | no |
| Can edit | yes | yes | yes | no |

- A file can be shared as one fixed version or as always the latest. A folder, and editing, always follow the latest.
- A version that waits for its virus check, or was blocked, never opens for the people it is shared with. "Always the latest" means the latest version that passed; the one before it stays open meanwhile. A file with no such version is listed in a shared folder as "Being checked" or "Blocked, not safe". What an editor uploads to a shared folder goes through the same check.
- Someone with a folder sees what is in it now and later. They never learn what is above or beside it, and cannot rename or move the shared folder itself.
- **What an editor adds belongs to the workspace that shared the folder** and uses its storage. Uploading does not make the uploader the owner.
- Can view is not copy protection. DonLoft offers no download and shows photos in a smaller size, but a document, sound or video must reach the browser to be shown. Pages must never promise more.

## When access ends

- Withdrawing, an end date, or the person giving it up ends it at once, for everything in the folder and for an upload that is still running.
- Trash ends all sharing of the item. **A restore never gives access back**, also not through a shared folder above it: `share_cut` marks the item as out of reach for every live share above. Moving the item out of the folder and in again, on purpose, removes the mark.
- Moving something out of a shared folder ends access to it.
- Restoring a database backup closes what was withdrawn, trashed or moved out since, also when the database was lost (`share_reach`, `deploy/backup/backup.sh`).
- Identity, money and legal files have shorter access and no links, and stay hidden from people who have a folder above them ([sensitive files](sensitive-files.md)).
- In a team, files in a department stay closed to colleagues outside it, unless someone who may share there gives them one ([departments](departments.md)).
- A file blocked by staff disappears for recipients ([32-moderation.md](32-moderation.md)).

## Asking for access

`access_request` (migration 0055), `api/src/routes/access-requests.ts`.

- An address like `/#open/<item>` gives nobody access. It opens the item for people who have it, and offers the others to ask. An invitation that did not open, and a share that gives too little, offer the same.
- **Asking tells nothing.** The answer is the same whether the item exists, was refused before or is waiting already. Limits: 20 requests an hour for a person, one waiting per item, 200 waiting per workspace, and a week of silence after a refusal.
- The people who may share see the name, the address AccessLobby verified, and the message. They choose what to give, which can be less than what was asked. Approving shares the latest version, as an invitation does.
- A refusal is not told. There are no emails about requests yet.
- Trash drops waiting requests.

## Teams

Whoever may share outside the team ([team rules](../api/src/teams.ts)) may share a folder. Moving or copying existing files into a folder shared outside needs the same right, because it shares them. Uploading new files there does not.

## When someone leaves a team

The organization owns the files, so they stay, and the person loses access at once. What still needs a person moves in a handover (`api/src/handover.ts`, migration 0056): on the Team page a manager chooses who takes over, while removing someone or any time later under "Needs someone new".

- Files and folders get a new person who looks after them (`entry.responsible_id`). Who added them does not change.
- Open file requests and live outside shares carry the new name. Emails about a request stay off until the new person turns them on.
- **Review links, [deliveries](35-deliveries.md), unused invitations and files offered to apps end when someone leaves and are not handed over**: the person who left knows their addresses.
- A handover gives and takes no access.

## For code that adds a way in

Open a share with `openGrant()`, and reach an item only through `reached()`. Lock the tree before holding a grant, as withdrawing does, or the two wait for each other.
