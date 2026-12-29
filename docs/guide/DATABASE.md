# The database as built

**Checked against the migrations on `main` at [`d4bb535`](https://github.com/WB-DevWorld/DonLoft/commit/d4bb535), 24 December 2026.** The files in [`api/migrations`](../../api/migrations) are the source of truth. This page says what each table is for; `tests/docs.test.ts` fails when a table is missing here. The plan written before the server existed is in [07-data](../07-data.md).

## Rules that hold everywhere

| Rule | Why |
| --- | --- |
| Rows that belong to a workspace carry `scope_id`, and references include it | An ID from another workspace can never be linked by mistake |
| Migrations only add. A merged file is never edited | The previous version of the API must run on the newer database |
| Files are applied once, in name order, under a lock (`api/src/db.ts`) | Several copies can start together |
| Lock a workspace's tree with `lockTree` (`FOR NO KEY UPDATE`), never plain `FOR UPDATE` | Several files added at once would end each other ([lesson 27](../knowledge/LESSONS_LEARNED.md#27-put-load-on-it-before-people-do)) |
| Secrets are stored as digests or encrypted. One exception: `media_secret` | A stolen backup should not open anything |
| Numbers are reserved before parallel work | Two files start with `0008`. Harmless, and confusing |

## How the core fits together

```mermaid
erDiagram
  principal ||--o{ identity_link : "signs in as"
  principal ||--o{ scope_binding : "has a role in"
  storage_scope ||--o{ scope_binding : ""
  storage_scope ||--|| quota : "limited by"
  storage_scope ||--o{ entry : "holds"
  entry ||--o{ entry : "folder contains"
  entry ||--o{ file_version : "has versions"
  file_version }o--|| content : "is these bytes"
  content ||--o{ placement : "stored at"
  provider_account ||--o{ placement : ""
  content ||--o{ rendition : "has sizes"
  file_version ||--o{ access_grant : "shared as"
```

A **scope** is a workspace. An **entry** is a file or folder. A **version** points at **content**, and content has one or more **placements** in storage. Renaming, moving or changing the provider never changes an entry's ID.

## Tables

| Table | From | Holds |
| --- | --- | --- |
| **People and workspaces** | | |
| `principal` | 0001 | A person or an app |
| `identity_link` | 0001 | Which AccessLobby identity is which principal. Never matched by email |
| `storage_scope` | 0001 | A workspace: `personal`, `organization` or `application`. State `active`, `suspended`, `closing` or `closed` |
| `scope_binding` | 0001, 0020 | A principal's role: `viewer`, `editor` or `owner`, and for teams whether they are waiting, declined or gone |
| `account_closing` | 0065, 0072, 0074 | People who asked to close their account: when it closes, when it closed, and when the last kept file was gone. Until it closes, the address for the last email. When AccessLobby's word started it: when the account there closed, and when AccessLobby last said so |
| `person_standing` | 0074 | When AccessLobby was last asked about a person, whether their account there closed, and whether staff kept this one all the same |
| `team_membership` | 0020 | What AccessLobby last said about a person's organization, and when |
| `team_settings` | 0020 | A team's own rules |
| `department` | 0071 | Folders of a team that only some members can open. `entry.department_id` follows it by trigger |
| `department_member` | 0071 | Who is in a department, and whether they may edit there. Managers are not listed |
| `connected_app` | 0017 | An app and the storage that is its own |
| `app_space` | 0075 | Separate storage inside one app, for one shop or customer it serves, by the app's own key |
| **Files** | | |
| `entry` | 0001, 0056 | A file or folder: name, parent, state (`active`, `trashed`, `purged`), revision, and in a team who looks after it when that is not who added it |
| `file_version` | 0001, 0063 | One saved state of a file. `removed_at` when an earlier version was cleaned up; the row stays |
| `content` | 0001, 0012, 0034 | The bytes' length and SHA-256, how the digest was checked, and whether the file is safe to open |
| `file_content_ref` | 0001 | Counts the same contents once for each file when charging space |
| `placement` | 0001, 0038, 0070 | Where the bytes are, and which copy is read. `retire_after` when the file has moved and this copy may go. `checked_at` when it was last read again |
| `provider_account` | 0001 | A storage account. Holds the name of a secret, never the secret |
| `storage_rule` | 0037 | Operators' ordered rules: which files belong in which storage, and where a second copy goes |
| `storage_setting` | 0037 | One row: whether files already stored are being moved to follow the rules |
| `preview_old_copy` | 0038 | Old copies of picture sizes that have moved, and when they may go |
| `storage_problem` | 0038 | Files that could not be moved or copied, why, and when to try again |
| `storage_damage` | 0070, 0073 | Stored copies that did not read back as what was saved, and whether an operator asked for one to go |
| `storage_repair` | 0073 | Each time a good copy took over from a damaged one. IDs only |
| `version_about` | 0015 | Source, credit, licence, description and transcript of one version |
| `entry_mark` | 0005 | Each person's own stars, colours and tags |
| `version_rule` | 0063 | How many earlier versions a workspace keeps, if its owner set a limit |
| `file_hold` | 0033 | Files that must be kept |
| **Uploads and sizes** | | |
| `upload`, `upload_part` | 0001, 0012, 0083 | An upload under way and its parts. With `request_id`, somebody without an account is sending it to that file request, and `actor_id` is the request's owner |
| `scan_job` | 0034 | Files waiting for the virus scanner |
| `content_text` | 0087 | The words in each file's current version, for [searching](../text-search.md). Not logged, so not in backups; it fills again by itself |
| `rendition` | 0008, 0044, 0045 | Sizes made from a file: photos, clip and poster, voice, page previews, and sizes an app registered (`made_by`) |
| `media_profile` | 0044, 0045 | Size recipes: DonLoft's own and those an app declared (`owner_scope`) |
| `processing_job` | 0008 | Photos waiting for their sizes |
| **Sharing** | | |
| `access_grant` | 0002, 0054 | One person may view, download or edit a file or folder: one version, or always the latest when `version_id` is empty |
| `access_invite` | 0006, 0054 | An invitation not yet opened |
| `share_cut` | 0054 | Something inside a shared folder that a share no longer reaches, because it was restored from Trash |
| `share_reach` | 0054, 0069 | A view: everything inside folders that people can reach now, without what is marked as sensitive. The backup's closing step reads it |
| `access_request` | 0055 | Someone asked for access, with their verified email and message, and who decided |
| `waiting_seen` | 0085 | Until when a person has seen the files that arrived in a folder, or the comments and clients' answers about a file. Only for their own "Waiting for you" list |
| `waiting_seen_delivery` | 0086 | The same for clients' answers about several files in one link |
| `file_link` | 0007, 0052, 0076, 0080, 0081 | Review links and public pages, with password, limit and count, whether a review link asks for approval, and when it was first and last opened. Never by whom |
| `link_answer` | 0080 | What clients answered through a review link, about one version and its digest. Only ever added to |
| `delivery` | 0077, 0081, 0090 | Several files in one link: title, message, password, limit, count and end date, whether it asks for approval, and when it was first and last opened |
| `delivery_answer`, `delivery_answer_item` | 0081 | What clients answered about a delivery, with the version and digest of each file it was about |
| `client_page`, `client_page_item` | 0082 | A private page for one client: name, sender, message, logo, password and end, and the deliveries and requests on it |
| `delivery_item` | 0077 | Each file in it, with the exact version, name and folder it was sent with, and when it was taken out |
| `public_page` | 0053 | What an owner chose for a public page: title, description, picture text, search engines, other websites |
| `page_view` | 0057 | How often a public page was opened, by day. Never who |
| `public_limit` | 0067 | The daily limit an operator chose for links and public pages. One row, or none |
| `media_public` | 0044 | Public copies of a published photo's sizes, and when they were withdrawn |
| `media_withdrawal` | 0044 | Media addresses that must be refused, here and by the media edge |
| `collection` | 0008 | A set of versions: the draft and the published edition |
| `file_request` | 0008 | A link through which others add files |
| `file_handoff` | 0027 | A version given to an app until a date |
| `file_pick` | 0040 | An app's question to a person: choose a file for this |
| `file_reference` | 0040 | An app's note that one of its records uses a file. It gives no access |
| `withdrawal` | 0002 | Access that was taken back |
| `shared_copy` | 0023 | Browsers that opened a shared file, and whether they let go of it |
| `ended_share` | 0023 | What was shared when a file went to Trash |
| `comment_thread`, `comment_message` | 0009 | Review comments on one version |
| **Space and money** | | |
| `quota` | 0001, 0026 | A workspace's limit, what is used, what is reserved |
| `usage_entry` | 0001 | Each change in used space |
| `usage_transfer` | 0026, 0046 | What was downloaded, by workspace, day and kind (`media` for media addresses) |
| `usage_processing` | 0046 | What the media makers made, by workspace, month and profile: count, seconds, bytes |
| `plan` | 0026, 0063, 0078 | Limits an operator can give, days in Trash, and whether the links it sends invite their readers |
| `running_cost` | 0026 | Bills the operators typed in |
| **Trust and safety** | | |
| `audit_event` | 0001, 0051 | Who did what. Never file names or links |
| `abuse_report` | 0049 | Reports about something people outside can open |
| `takedown` | 0050 | What staff blocked, and when it was lifted |
| **Sign-in** | | |
| `auth_attempt` | 0003 | A sign-in under way. Digests only |
| `browser_session` | 0003, 0004, 0016, 0020, 0023 | A signed-in browser. The cookie is stored as a digest; AccessLobby's receipt and tokens are encrypted |
| `media_secret` | 0044 | The secret behind signed media addresses, if the settings give none. **Stored readable, so it is in every backup** |
| `media_key` | 0044 | Names of signing keys, DonLoft's and each app's, and when one was ended |
| `logout_token_seen` | 0004 | Logout messages already used |
| **Messages out** | | |
| `outbox` | 0001, 0039 | Events written with the change, and their position in the list apps read |
| `event_feed` | 0039 | How far old events have been dropped for each workspace |
| `webhook_endpoint`, `webhook_delivery` | 0013 | Where events go, and each attempt |
| `email_message` | 0023, 0072 | Emails waiting or sent. Emptied after sending |
| `activity` | 0010 | The history page |
| **Leaving** | | |
| `export_job`, `export_item` | 0036 | A copy to the owner's own storage, and each file in it |
| **Running it** | | |
| `scheduled_job` | 0014 | Timed work and who holds it |
| `command_receipt` | 0001, 0011 | Answers to repeated requests, kept 24 hours |
| `rate_limit` | 0014 | Counts for a minute. Unlogged: not in backups, emptied by a crash |
| `storage_report` | 0031 | The last comparison of storage with the records |
| `storage_health` | 0061 | The last check of each storage: a small file written, read and deleted |

## Rules the database enforces itself

| Rule | How |
| --- | --- |
| A held file cannot be deleted for good, and its stored copy cannot be retired | Triggers `entry_held` and `placement_held` (0033, replaced in 0063) |
| A hold is never deleted; a compliance hold is never shortened | Trigger `file_hold_guard` |
| Two live items in one folder cannot have the same name, whatever the case | Partial unique indexes on `entry` |
| A person cannot have two personal workspaces, or an organization two team workspaces | Partial unique indexes on `storage_scope` |
| A file has one public page | Partial unique index on `file_link` |
| Used and reserved space are never negative | Checks on `quota` |

## Changing the database

1. Take the next free number, and tell others who work in parallel.
2. Add columns and tables. Do not rename or drop.
3. State in a comment at the top what it is for.
4. Add the table here, and new routes or fields to the [API document](../06-api.yaml).
5. Run the API tests on the embedded database and on PostgreSQL 16 ([how](DEVELOPMENT.md#tests)).

Going back means running the older API on the newer database. One migration also changed data: 0023 ended sharing on files already in Trash, and going back does not bring that sharing back ([rollback](../ops/production.md#rollback)).

Backups and restoring are in [incidents and recovery](../ops/incidents.md).
