# DonLoft v0.3.0 · Review guide and test results

**16 December 2026 · Private frontend review**

Start with **Sign in → Personal → Continue with AccessLobby**. The preview uses a sample profile and needs no credentials. Switch between Personal and CETECH to see separate files. On a phone use the navigation menu to open Media, Collections, Requests and the consoles.

Use disposable files. Uploads and their catalogue live in the current browser profile on this origin. Signing out hides the owner screens and keeps local data. Other people who can use this profile can reopen the sample account. On a shared device, export what you need, close other preview tabs and choose **Settings → Reset local preview**. Confirming deletes changes from both local workspaces. Browser cleanup can also erase data.

## Compare the three experiences

| Version | What to compare |
| --- | --- |
| [v0.1.1](https://donloft-review.elated-stone-6921.chatgpt.site) | Opens in Private. Count the steps to find, preview and organize a file. |
| [v0.2](https://donloft-v02.elated-stone-6921.chatgpt.site) | Try public entry, Home and an application handoff. Temporary review links follow edits. |
| v0.3 | Try the interactive homepage, follow a file across several destinations and change just one permission. New review links start pinned. |

Each release runs independently. The comparison package includes three static UIs and a local launcher. Your existing browser data stays on its original site. There is no automatic migration between versions.

## A 10-minute walkthrough

| Start | Try this | Look for |
| --- | --- | --- |
| Welcome | Switch between Private, Shared and Public in the sample. Open a file, try the tour and browse the public collection. | Clear separation between samples and your saved files. Plans and detailed billing are separate. |
| Home | Customize the start page and visible sections. Save a search, switch workspace, then return. | Home preferences belong to the browser. Saved searches belong to the selected workspace. |
| Media | Inspect Coastline.jpg. In Processing, create a smaller WebP. | A locally generated copy with dimensions and byte counts. The original stays intact. |
| Usage | Allow Matlao to use the same photo in two named drafts, e.g. Accra post and Lagos post. Withdraw just Accra. | Lagos remains active. The file stays in Private. Check Shared → With apps and the remaining use. |
| Manage access | Create a link using **Only this version**. Add a later revision. Compare with **Follow edits** and **Follow published versions**. | A pinned review keeps its name and bytes. Following a publication requires an approved version. Withdrawing the publication ends that review. |
| Collections | Add two files, publish a gallery, open its local link and edit the draft. Withdraw the gallery. | The published edition stays unchanged until explicit publication. The withdrawn link stops working. Private keeps both originals. |
| Requests | Create a request and open its upload page in the same browser profile. Send a sample and close the request. | The contributor cannot browse the destination or see other submissions. The owner gets a new private folder. A closed link stops accepting files. |
| Storage | Export the workspace. Inspect the catalogue and the SHA-256 values in each part. | File versions and paths travel together. Access details are optional. The archive can contain personal information. Keep it private. |
| Developers | Send a ready event, withdraw and replay the earlier ready event. | The older event is stale and cannot restore withdrawn content. |
| Team and Operations | Simulate a restricted team role, then verify a second delivery copy before switching routes. Try a failure and rollback. | The simulations show who could act and what happens when a route fails. They change no memberships, providers or customer data. |

**Sharing boundary.** Use the same browser profile and origin to test recipient, request and gallery links. All publication, permission, role, fulfilment and delivery decisions are local demonstrations. No third party receives a message, file, invitation or post. Withdrawing a link cannot erase a copy already downloaded.

**Export boundary.** The local ZIP builder plans parts around a 200 MiB limit. Check every part. The optional policy report omits active tokens, credentials, other people's files, private notes, collection membership and records held by peer apps. It cannot grant access at a destination. Verify the destination before deleting originals. The preview has no live S3 migration.

## Evidence from this release

| Check | Result |
| --- | --- |
| Frontend | TypeScript and the production Next.js static build passed. All 73 automated tests passed with zero skips. The dependency audit reported zero advisories for this lockfile at review time. |
| Offline and export | 85 precached resources, including seven guides. Verified the cache digest, manifest icons, guide links and absence of temporary browser check pages from the release. A cached video request returned the final eight bytes with HTTP 206. |
| File fidelity | In Chrome, dropped a disposable 899,319-byte text file into Private and checked the blob supplied to the download. Its SHA-256 matched the input. The test checks bytes supplied to the browser, not a remote transfer or disk backup. |
| Media and app consent | Chrome produced a 557 × 463 WebP for Coastline.jpg without upscaling. Approved two uses of this file for Matlao, revoked one and observed that the other remained available. |
| Recipient views | Created, opened and withdrew a two-item gallery. Opened and closed a request. The same recipient URLs subsequently showed unavailable. Automated tests cover submission bytes, rejected requests and rollback. |
| Workspace and onboarding | Opened the developer guide through the Platform menu and continued to its console. Replayed a stale event. A named search survived reload and returned Coastline.jpg. Checked the shared-device warning and sign-out. |
| Layout | Desktop Chrome and phone frames of 320 and 390 pixels. Checked Home, the public page, Private, Media, Collections and Requests in representative layouts and Requests at tablet width. No page-wide horizontal overflow on the sampled routes. |
| Proposed API | Parsed 41 distinct operations across 33 paths, 33 schemas and 272 internal references. This is structural verification of a draft specification. |

Run `npm ci` and `npm run verify` on Node 24 to repeat the local automated checks. For optional layout checks, run `node tests/prepare-browser.mjs` on the completed build and serve the output locally. Open the responsive page. Run `node tests/prepare-browser.mjs --clean` followed by `node tests/export.mjs` before packaging.

## Decisions for review

1. **Exposure.** Confirm whether pinning one revision should remain the default. A handoff and a publication are separate actions. Trash and restore must never silently reactivate earlier grants.
2. **Workspace and quota.** This preview counts retained bytes once within a file and counts a new file copy separately. Confirm organization ownership, guest rights, retention and who pays for generated copies before introducing charges.
3. **Pilot.** Matlao is the proposed first integration. Test a private original, two authorized uses, delayed events, withdrawal, recovery and exit before sending live traffic. See the [pilot plan](13-matlao-pilot.md).

Physical phones, Safari, Firefox, assistive technology, installation and extended offline use still need device tests. The browser model cannot establish production isolation, multi-device synchronization, cross-tab transaction safety, provider failover, revocation deadlines or disaster recovery. Real AccessLobby, peer applications, billing, object stores, NestJS and PostgreSQL remain pending review. The [API](06-api.yaml), [database design](07-data.md) and [handoff](handoff/README.md) are planning documents.
