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

The [kit](../kit/README.md) (`donloft-app-kit`) is a TypeScript client for Node 22 or later without any
packages. The API tests run it against the real API. It is not on a public package registry. Install the file attached
to a [release](https://github.com/WB-DevWorld/DonLoft/releases) of this repository, or copy
[`kit/src/index.ts`](../kit/src/index.ts) into the app. The older `examples/donloft-app.mjs` still works.

```js
import { readFileSync } from 'node:fs'
import { donloft } from 'donloft-app-kit'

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
  stay can expire. A temporary file stays past its time while it is shared, protected or linked to a record. Each file shows
  its time as `expiresAt`.

For a large file on disk, give `put` the result of `openAsBlob(path)` from `node:fs`. It is then read part by
part. `files.call` reaches every other operation an app may use.

## Keep shops or customers apart

An app that serves several shops, brands or customers gives each one a **space**: storage of its own
inside the app, with its own size limit.

```js
const shop = files.space(shopId, shopName) // made when first used
const photo = await shop.put(`${requestId}-1.jpg`, data, { once: `${requestId}-1`, keepHours: 24 * 180 })
await shop.get(photo.fileId, photo.versionId)
```

- **An ID from one space is "not found" in another**, and in the main storage. So a mistake in the app's code does not show
  one shop's file to another.
- **Take the key from your own settings**, never from what a visitor sent. It is your lasting ID for the shop: up to
  64 lowercase letters, digits, dots, dashes and underscores. A second name for the same key renames the space.
- **Your private key opens all spaces of the app.** Checking who is asking stays your app's work. For full separation,
  connect each customer as an app of its own.
- **In a space** you can store, list, read, remove and restore files, show photo sizes, and read its usage and events.
  Files people give the app, record links, the picker, the media key and sizes you make yourself stay in
  the main storage: a space answers 403 `main_storage_only`.
- **Webhooks** are set for the main storage only. Read a space's changes with `shop.catchUp`.
- Each space starts at the server's normal allowance. One app can have 100. Whoever connected the app sees them on
  the Developers page, under *Shops and customers*, and switching the app off closes them all.
- **Not built:** removing a space. Move its files to Trash one by one until then.

### Photos your customers send

People without a DonLoft account can send photos through your own form: a return, a support request. Your server
checks who they are, limits number and size, and stores the photos in the shop's space. Show staff a small copy with
`shop.mediaLinks(fileId, versionId)`: its addresses end after five minutes, and small copies carry no camera or place
data. **The original does**, so give the original out only when it is needed. HEIC photos are stored, but have no small copy yet.
Let the form work without photos too, for when DonLoft does not answer.

## Ask a person for a file

The app can send a person to DonLoft to choose one file, or upload one, and give it to that app. The app
sees nothing else of theirs, and gets nothing if they go back.

First, whoever connected the app sets its **website** on its card on the Developers page, such as
`https://tools.example.com`. DonLoft sends people back only to addresses there.

```js
// On your server, when your signed-in user presses "Choose from DonLoft":
const pick = await files.askForFile({
  note: 'Receipt for Drill 12',
  days: 30,
  accept: ['image/*', 'application/pdf'],
  record: { type: 'tool', id: '12', label: 'Drill 12', url: 'https://tools.example.com/tools/12' },
  returnUrl: 'https://tools.example.com/donloft-done',
})
// Save pick.id with this user and record, and answer { id: pick.id, url: pick.url }.
```

```js
// In the browser, straight from the click:
import { openPicker, finishPick } from 'donloft-app-kit/browser'
const { pickId, result } = await openPicker(() => post('/ask-donloft'))
// On the page at returnUrl:
finishPick()
```

```js
// On your server again. Never trust the browser's word that a file was given.
const answer = await files.pick(pickId)
if (answer.state === 'given') await files.receive(answer.receivedId)
```

- **Check that the pick belongs to your signed-in user** before you use its answer.
- A pick works for an hour and for one file. It needs only *Read only* access.
- The person chooses how long the app may download the file. `days` is what the app suggests.
- The picker opens in its own window, never inside the app's page.
- The app must be offered to that person: see `DONLOFT_SHARED_APPS` below.

## Link a file to your record

`files.link(record, { fileId })` or `files.link(record, { receivedId })` notes which of your records uses a
file. A pick with a `record` does it by itself. `files.links()` lists them and `files.unlink(id)` removes one.

- For a file a person gave, they see the record on their Apps page, and a warning that names it before
  they move that file to Trash.
- A link gives no access and does not stop anyone from deleting the file. DonLoft's own clean-up leaves alone
  a temporary file with a link, and an earlier version whose `versionId` is in one.
- `state` is `unavailable` when the file is in Trash or gone, or the permission ended.
- DonLoft keeps only what you send: type, ID, label, address and purpose. Leave out anything private.

### Originals of product files

An app that manages products can keep the originals here and note, with links alone, which file shows what. A test
runs this whole example (`the files of one product` in `api/tests/apps.test.ts`). No real app does it yet.

```js
const photo = await files.put(name, data, { once })
await files.link({ type: 'product', id: productId, purpose: 'original.carton' }, photo) // one for each selling unit
// Read or made from it: point at that exact version, which never changes.
await files.link({ type: 'made-from', id: photo.versionId, purpose: 'text' }, words)
await files.link({ type: 'made-from', id: photo.versionId, purpose: 'refined' }, better)
// The same file for several shops, countries and companies is stored once.
await files.link({ type: 'listing', id: `${productId}/${shop}/${company}`, purpose: 'main' }, better)
```

- `files.links({ type: 'made-from', record: photo.versionId })` finds everything made from one original.
- **To do one picture again,** store the new one as a file of its own. The original and the first try stay.
- **The app keeps the meaning:** units, order, approval and which shop shows what. One file can have 200 links.
- **The link names no company to DonLoft.** The app decides who sees what, and it keeps private papers out of a shared set.
- **Not for shop pages.** Shops show the addresses of their own [picture store](34-product-files.md).

## Hear what changed

Webhooks tell the app within seconds. The event list has the same events, for catching up after a webhook
was missed, or instead of webhooks:

```js
await files.catchUp(await loadPosition(), handleEvent, savePosition)
```

Handle each event ID once: the same event can come by both ways. `handoff.created` says that a person gave
the app a file, and `handoff.ended` that they stopped it. See [the event list](30-webhooks.md#the-event-list).

## Files people give to the app

On the Apps page, or with *Give to an app* in a file's menu, a person lets one app download one version of
a file for 1, 7, 30 or 90 days. A `handoff.created` event tells the app. It can also look for itself:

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

## Without the kit

Ask AccessLobby for a token: `POST <sign-in address>/protocol/openid-connect/token` with
`grant_type=client_credentials`, `client_id=machine-<app ID>` and a `private_key_jwt` assertion that
lasts a minute at most. Send the token to DonLoft as `Authorization: Bearer`. It lasts five minutes.
`GET /v1/scopes` returns the app's storage. Its ID goes in every other path.

The operations an app may call list `appToken` in [the API document](06-api.yaml). They cover storage
use, listing, folders, uploads, versions, downloads, photo sizes, renaming, copying, Trash and
restoring, the files people gave the app, asking for a file, links to records, and the event list. Sharing, links, galleries, comments, webhooks and deleting for good are for people.

## When DonLoft refuses

| Status and code | Meaning | What to do |
| --- | --- | --- |
| 401 `app_sign_in_failed` | The token is missing, wrong or too old | Get a new token |
| 403 `app_access_denied` | AccessLobby does not let the app use DonLoft: not approved, stopped, ended, or no access | Look at the app in AccessLobby |
| 403 `app_not_connected` | Approved in AccessLobby, but not connected here | Connect it on the Developers page |
| 403 `app_off` | Switched off in DonLoft | Switch it on there |
| 403 `app_read_only` | AccessLobby gave it *Read only* | Register it again with *Read and change* |
| 403 `app_not_allowed` | Apps cannot do this | See the list above |
| 403 `main_storage_only` | This does not work in a space | Use the main storage |
| 409 `too_many_spaces` | The app has 100 spaces | Ask us before you need more |
| 409 `website_needed` | The app sent an address, but has no website set | Set it on the app's card |
| 400 `not_on_website` | An address is not on the app's website | Use one that is |
| 410 `events_gone` | Events after the saved position are no longer kept | List the files, then start from the end |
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
