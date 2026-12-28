# Department folders

What exists since migration 0071, 25 December 2026. A department is a folder at the **top of a team's workspace** that only its own members and the team's managers can open, such as Finance or Sales. Personal workspaces have none.

Server: `api/src/departments.ts`, `api/src/routes/departments.ts`. Pages: `components/DepartmentDialog.tsx`, `components/Team.tsx`, `lib/departments.ts`. Tests: `api/tests/departments.test.ts`, `tests/e2e/departments.mjs`.

## Who may do what

| | Manager of the team | Member of the department | Anyone else in the team |
| --- | --- | --- | --- |
| Make a department, choose its members, rename it, trash it, open it to everyone | Yes | No | No |
| Open its files | Yes | Yes | No. Answers are the same as for something that does not exist |
| Add and change files in it | Yes | With "Can edit" there | No |

- **The role in the department replaces the role in the workspace.** Someone who may only view the workspace can edit in a department, and the other way round.
- Managers are in every department and are not listed as members.
- Departments are not nested, and stay at the top of the workspace.
- Copying something out needs "Can edit" in the department. Moving needs it on both sides.
- Members of a department who may edit can share its files outside only if the team's rule lets editors do so.

## What ends, and when

When a folder becomes a department, when somebody is taken out, when something is moved in, and when a manager becomes an ordinary member, colleagues who are not in the department lose at once: files in it that were shared with them, review links and unused invitations they made for its files, its files in [deliveries](35-deliveries.md) they sent, files they gave to apps, and emails about its file requests. Public pages stay. Leaving the team ends every department membership, and coming back does not return it.

## Rules that are easy to miss

- A name can show that a department exists: making a folder with the same name at the top is refused as "name taken".
- A colleague who has a link to an item may ask for access to it, like anybody else. A manager decides.
- Collections belong to the whole team. Someone who is not in a department can't save a collection that has its files (`department_files`).
- Totals such as storage used count every department.
- `entry.department_id` is set by the database itself (triggers in migration 0071), whichever way an item is added or moved. Whatever a query writes there, the trigger puts in the right value.

## After a restore from a backup

Folders that became departments since the backup are departments again with the members they have now, also with `--keep-access` (`close_departments` in `deploy/backup/backup.sh`). People taken out since stay out, and a lowered role stays lowered. If the name is taken at the top, the restore says so and the folder stays open to the team until a manager changes it. Files that were only moved into a department since the backup return to their old place, where the team can open them. Members of a department that was opened to everyone since the backup are not put back: only managers can open it until they choose again.

## For code that adds a route or a list

An item by its id: `liveEntry()` or `roleForItem()` with `member(actor, need)`. A list: add `inDepartment()` or `itemInDepartment()` to its SQL. The test calls every documented route with an item in its path as a colleague outside the department, so a new one that forgets this fails there.
