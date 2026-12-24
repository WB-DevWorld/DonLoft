# Apps that keep files in DonLoft

An app can store and fetch its files in DonLoft from its own server. It gets storage of its own and
never sees anyone's personal files. It signs in through AccessLobby, so there is no DonLoft password
or key. This page is for the app's owner and its developer, and records what the code does.

**State on 23 December 2026:** built and tested against a stand-in for AccessLobby. No real app has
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
- **Removing** moves the file to Trash. DonLoft deletes it for good after 30 days. Until then the app
  can restore it.

`put` holds the whole file in memory. For very large files, send the parts yourself with `files.call`
and the [upload operations](06-api.yaml).

## Without the example

Ask AccessLobby for a token: `POST <sign-in address>/protocol/openid-connect/token` with
`grant_type=client_credentials`, `client_id=machine-<app ID>` and a `private_key_jwt` assertion that
lasts a minute at most. Send the token to DonLoft as `Authorization: Bearer`. It lasts five minutes.
`GET /v1/scopes` returns the app's storage. Its ID goes in every other path.

The operations an app may call list `appToken` in [the API document](06-api.yaml). They cover storage
use, listing, folders, uploads, versions, downloads, photo sizes, renaming, copying, Trash and
restoring. Sharing, links, galleries, comments, webhooks and deleting for good are for people.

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
