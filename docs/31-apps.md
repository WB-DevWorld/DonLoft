# Apps that keep files in DonLoft

An app can store and fetch its files in DonLoft from its own server. It gets storage of its own. Of
other people's files it sees only the ones they give it. It signs in through AccessLobby, so there is no DonLoft password
or key. This page is for the app's owner and its developer, and records what the code does.

**State on 24 December 2026:** built and tested against a stand-in for AccessLobby. No real app has
connected yet. AccessLobby's production site has no sign-in for apps yet, so this works on staging first.

## Connect an app

1. **Make a key pair** on the app's server. The private key never leaves it.

   ```sh
   openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out app-private.pem
   openssl pkey -in app-private.pem -pubout -out app-public.pem
   ```

2. **Register the app in AccessLobby**, under Developer tools, Services and AI agents. Choose
   *Service*, give DonLoft *Read and change* (or *Read only*), and choose when it ends. The person or
   organization registering it must also own DonLoft in AccessLobby: a service can use only its owner's apps.
3. **Paste the public key** on the app's page in AccessLobby.
4. **Approval.** An AccessLobby reviewer who did not register the app approves it.
5. **Connect it in DonLoft**, on the Developers page. Paste its ID, which is the last part of the
   address of its page in AccessLobby. The person who does this owns the app's storage.
6. **Give the developer the connection details** shown on the app's card. None of them is a secret.

The card says *Connected* after the app's first request.

## Store and fetch files

[`examples/donloft-app.mjs`](examples/donloft-app.mjs) is a client for Node 22 or later without any
packages. Copy it into the app. The API tests run that same file.

```js
import { readFileSync } from 'node:fs'
import { donloft } from './donloft-app.mjs'

const files = donloft({
  url: 'https://staging.donloft.com',
  issuer: 'https://stagingiam.accesslobby.com/realms/accesslobby-first-party',
  appId: process.env.DONLOFT_APP_ID,
  privateKey: readFileSync(process.env.DONLOFT_KEY_FILE, 'utf8'),
})

const saved = await files.put(`${attachmentId}-${fileName}`, data, { once: attachmentId })
// Save saved.fileId and saved.versionId with the attachment.
const response = await files.get(saved.fileId, saved.versionId)
await files.remove(saved.fileId)
```

- **Use it on the server only.** Whoever holds the private key is the app.
- **Check your own user's rights first.** DonLoft knows the app, not the app's users.
- **Start each name with your own ID.** Names are unique in a folder, and a second file with the
  same name is refused with 409.
- **Repeat safely.** Pass the same `once` when an answer was lost, and nothing is stored twice.
- **Keep both `fileId` and `versionId`.** A version never changes, so that pair always gives the same
  bytes. `put` checks the SHA-256 of the file on arrival.
- **A new file may be checked for viruses first.** While `safety` is `pending`, reading it answers 409
  `being_checked` with `Retry-After`; try again then. 409 `file_blocked` is final. A disguised program or an archive bomb is
  refused with 422. See [file safety](33-file-safety.md).
- **Evidence.** A file that must be kept can be [held](32-evidence.md), so nobody deletes it for good before its date.
- **Removing** moves the file to Trash. DonLoft deletes it for good after 30 days, or after the time in
  the storage's plan (`trashDays` in `GET /v1/scopes/{scope}/usage`). Until then the app can restore it.
- **Temporary files.** `put(name, data, { once, keepHours: 24 })` stores a file that DonLoft deletes by
  itself after that many hours (1 to 8,760). It is deleted for good, not moved to Trash. `keep(fileId)`
  keeps it after all. A time can only be set when a file is first stored, so nothing that was meant to
  stay can expire. A temporary file stays past its time while it is shared or protected. Each file shows
  its time as `expiresAt`.

`put` holds the whole file in memory. For very large files, send the parts yourself with `files.call`
and the [upload operations](06-api.yaml).

## Files people give to the app

On the Apps page, or with *Give to an app* in a file's menu, a person lets one app download one version of
a file for 1, 7, 30 or 90 days. The app looks for new files itself. Once a minute is enough.

```js
for (const file of await files.received()) {
  if (file.fetched) continue
  const response = await files.receive(file.id)
  // file.name, file.note, file.from (the person's name), file.sha256 and file.expiresAt describe it.
}
```

- **Only what was given.** That version, not later ones, and nothing else of the person's.
- **It ends** on its date, when someone stops it, when the file goes to Trash, when the person leaves the
  team it belongs to, or when the app is switched off. The app then gets 404, or 403 `app_off`. Restoring a
  file from Trash does not give it to the app again.
- **The person sees** when the app first downloaded it. DonLoft cannot take back a copy the app made.
- **Read only access is enough** in AccessLobby.
- **The person who connected the app** does not see these files in DonLoft.
- **Only apps that have signed in** can be given files. Others are shown as not connected.

An app is offered to the person who connected it. To offer it to everyone who can sign in, the operator adds
its AccessLobby ID to `DONLOFT_SHARED_APPS`. Taking it off the list stops the files others gave it. An app
that is registered again gets a new ID, which has to be added again.

In a team, giving a file to an app counts as sharing outside the team, so the team's rule for that applies.

## Without the example

Ask AccessLobby for a token: `POST <sign-in address>/protocol/openid-connect/token` with
`grant_type=client_credentials`, `client_id=machine-<app ID>` and a `private_key_jwt` assertion that
lasts a minute at most. Send the token to DonLoft as `Authorization: Bearer`. It lasts five minutes.
`GET /v1/scopes` returns the app's storage. Its ID goes in every other path.

The operations an app may call list `appToken` in [the API document](06-api.yaml). They cover storage
use, listing, folders, uploads, versions, downloads, photo sizes, renaming, copying, Trash and
restoring, and the files people gave the app. Sharing, links, galleries, comments, webhooks and deleting for good are for people.

## When DonLoft refuses

| Status and code | Meaning | What to do |
| --- | --- | --- |
| 401 `app_sign_in_failed` | The token is missing, wrong or too old | Get a new token |
| 403 `app_access_denied` | AccessLobby does not let the app use DonLoft: not approved, stopped, ended, or no access | Look at the app in AccessLobby |
| 403 `app_not_connected` | Approved in AccessLobby, but not connected here | Connect it on the Developers page |
| 403 `app_off` | Switched off in DonLoft | Switch it on there |
| 403 `app_read_only` | AccessLobby gave it *Read only* | Register it again with *Read and change* |
| 403 `app_not_allowed` | Apps cannot do this | See the list above |
| 429 | Too many requests | Wait as long as `Retry-After` says |
| 503 `app_sign_in_unavailable` | AccessLobby did not answer | Try again after `Retry-After` |

DonLoft asks AccessLobby again every 30 seconds, so access that ends there ends here within that time.
Switching the app off in DonLoft works at once.

## Keep it running

- **Registrations end**, after a year at most. The card warns 30 days before. Register the app again,
  then choose *Edit* on the card and enter the new ID. The files stay, and the old registration loses access.
- **A lost or leaked key** is replaced on the app's page in AccessLobby. The old key stops at once.
- **Webhooks** for the app's files are set on its card. The [webhook contract](30-webhooks.md) applies.
- **Storage** starts at the server's normal allowance (2 GB on staging). One person can connect 20 apps.

## For the operator

`DONLOFT_APP_DEVELOPERS` says who may connect apps: DonLoft account IDs separated by commas, or `*` for
everyone. Empty means nobody, which is the default. Staging uses `*`, because only invited people get
in. Production starts closed. On the Developers page, someone who may not connect apps sees the ID to
put here.

Staging's password gate uses the same header as an app's token. So the gate lets a request through
when it has a bearer token and asks for `/v1/scopes` or something under it. DonLoft answers it only
with a valid AccessLobby token, and drops cookies from it. Every other address still asks for the password.

The code is in `api/src/apps.ts` and `api/src/routes/apps.ts`. A new route is closed to apps until it
is added to `APP_ROUTES`. Keep it so.
