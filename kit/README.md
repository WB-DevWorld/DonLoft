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
| `received`, `receive` | Files people gave your app |
| `link`, `unlink`, `links` | Which of your records uses a file |
| `events`, `catchUp` | What changed since a saved position |
| `call` | Any other operation open to apps |
| `readWebhook(secret, rawBody, headers)` | Check a webhook's signature and read it |

| In the browser: `donloft-app-kit/browser` | |
| --- | --- |
| `openPicker(start)` | Open DonLoft's file picker from a click |
| `finishPick()` | Call on your return page |

Errors are `DonLoftError` with `status` and a fixed `code`. Never put the private key in a browser.

To release: raise `version` in `package.json`, merge, then run the *Release app kit* workflow by hand.
