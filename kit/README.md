# DonLoft app kit

Store files in DonLoft from your app's server, and let people give your app a file they keep there. No
packages are needed. It works on Node 22 or later. [The guide](../docs/31-apps.md) explains connecting an app and
every part below.

It is not on a public package registry. Install the `.tgz` attached to a
[release](https://github.com/WB-DevWorld/DonLoft/releases), or copy `src/index.ts` and `src/browser.ts`.

| On your server: `donloft-app-kit` | |
| --- | --- |
| `donloft({ url, issuer, appId, privateKey })` | The client. It signs in through AccessLobby and repeats what is safe to repeat |
| `put`, `keep`, `get`, `item`, `list`, `createFolder`, `remove` | Your app's own files |
| `askForFile`, `pick` | Ask a person for a file, and see what became of it |
| `space(key, name)`, `spaces`, `makeSpace` | Separate storage for each shop or customer your app serves |
| `received`, `receive` | Files people gave your app |
| `link`, `unlink`, `links` | Which of your records uses a file |
| `events`, `catchUp` | What changed since a saved position |
| `mediaLinks(fileId, versionId)` | Every size of a version, with five-minute addresses |
| `mediaProfiles`, `declareProfile(name, kind)` | Size recipes; declare your own |
| `addSize(fileId, versionId, profile, name, bytes, size)` | Add a size you made (WebP, JPEG, MP4, M4A) |
| `mediaKey`, `endMediaKey(kid)` | Your key for signing media addresses yourself |
| `call` | Any other operation open to apps |
| `readWebhook(secret, rawBody, headers)` | Check a webhook's signature and read it |

| In the browser: `donloft-app-kit/browser` | |
| --- | --- |
| `openPicker(start)` | Open DonLoft's file picker from a click |
| `finishPick()` | Call on your return page |

| On your server: `donloft-app-kit/media` | |
| --- | --- |
| `mediaSigner(await client.mediaKey()).sign(size.path, { seconds })` | An address for one size, up to an hour, only for files in your workspace |
| `signature(key, path, expires)` | The signature alone |

Errors are `DonLoftError` with `status` and a fixed `code`. Never put the private key in a browser.

To release: raise `version` in `package.json`, merge, then run the *Release app kit* workflow by hand.
