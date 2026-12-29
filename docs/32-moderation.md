# Abuse reports, blocks and support

How DonLoft handles a complaint about something people can open, and how its staff help a customer. Server: `api/src/takedown.ts` and `api/src/routes/moderation.ts`. Pages: `components/Report.tsx`, `components/Staff.tsx` and `components/StaffNotice.tsx`; staff find theirs under Operations. Tables: migrations 0049 to 0051. Routes: [06-api.yaml](06-api.yaml), tag Operators.

## Reporting

Anyone who can open something can report it: a public page, a review link, a gallery or one file in it, a [delivery](35-deliveries.md) or one file in it, a file request, a [client page](client-pages.md), or a file shared with them. No account is needed for links. The reporter chooses a reason and may add details and a way to reach them.

- A report changes nothing by itself. Staff decide.
- The owner is never told who reported or what they wrote.
- One address can send 20 reports an hour. At most 100 open reports are kept about one thing.
- 180 days after a case is closed, the details, the contact, the link and the reporter's account are removed. The reason, the decision and the times stay.

## Who staff are

The people in `DONLOFT_OPERATORS` ([31-usage-and-plans.md](31-usage-and-plans.md)). Everyone else gets 403.

## What staff see

IDs, types, sizes, states, times and the workspace's name and owner. Never file contents, and no file names, with two exceptions:

- a report shows the name the reporter saw;
- a report links to the page when it is public, or when the reporter chose to pass their private link on.

## Blocking

| What | Effect |
| --- | --- |
| File | Nobody outside the workspace can open it: links, public page, galleries, people it was shared with, alone or in a folder, apps. It cannot be shared again, and neither can a copy with the same contents in that workspace. Its owner can still open it, and can move it to Trash, but it is held as evidence and not deleted for good until the block is lifted ([32-evidence.md](32-evidence.md)). |
| Collection or file request | Its page closes and cannot be opened again. The files in it stay as they were. |
| Workspace | Suspended. Members can read, download and export, and change nothing. Everything outside is closed. A suspended person or team cannot open a second workspace. |

The owner sees the reason and staff's message on the item and in the workspace history. Lifting a block opens what was shared before. Open reports about something are closed when it is blocked.

Anything new that lets people outside a workspace open a file must read it with `outsideVersion()`, not `liveVersion()`, keep the condition that the workspace is `active`, and call `refuseIfTakenDown()` before a share is made.

## Helping a customer

`GET /v1/operator/lookup` takes any ID a customer can give (workspace, file, version, upload, share, or the request ID of an error) or one of their links. It answers with the state of the file, its uploads and why they stopped, active blocks and the latest audit records.

## Audit records

Every decision, opened report, lookup and look at the audit records is recorded in `audit_event` with who did it. `GET /v1/operator/audit` reads them all, including what customers did, such as sharing or changing a team. `detail` says why. It must never hold file names or links.

## What is not here

- Blocking known files across workspaces. The same bytes can be lawful for one person and not for another. Malware is a separate check.
- Emailing the owner about a block. They see it when they open DonLoft.
- Suspending a person. AccessLobby decides who can sign in.
- Telling staff that a reported file is kept from a [closed account](closing-an-account.md#what-stays-and-why). It is deleted once the report is closed without a block, or the block is lifted.
