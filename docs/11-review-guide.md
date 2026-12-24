# DonLoft v0.2.0 · Compare the two previews

**14 December 2026 · Frontend review for the owner**

Open DonLoft v0.2 and the [preserved v0.1.1 preview](https://donloft-review.elated-stone-6921.chatgpt.site) in separate tabs. The original release is still at commit `31d3e1030065ed10bc5f1940de67c7feae713aa8`. Each version keeps its own browser data. Upload a disposable file to each version if you want to compare the same content.

## Five-minute walkthrough

**Start as a visitor.** Open **Take a tour** and switch between Private, Shared and Public. Browse **Coast Studio** and preview a file. Use **Save a copy** on Coastline.jpg. Select **Sign in to save**, choose **Personal** and continue with the AccessLobby preview. Look for the copy in **Private**. The sample already has a file of that name, so the saved copy gets a number. No password is needed in the demo.

**Return as the owner.** Open **Home**. Find the last file you worked on. Use a recent-file filter, then open **Private**. Switch from Personal to CETECH and check the name of the workspace before adding a file. Return to Personal. On mobile, use the lower navigation bar to switch areas and the top menu to find Apps and Storage.

**Decide what other people see.** Open the menu on **Brand Guidelines.pdf** in Personal. Publish the current version and create a review link. Open both local previews in the same browser profile. Restore the earlier version and reopen each link. The review follows the latest revision. The publication keeps the original published revision. Go to **Shared → By me → Manage access** to revoke the review link. Check **Public** separately to withdraw the publication.

**Check what an app can use.** Choose **Apps → MindMesh → Brand Guidelines.pdf**. Check the workspace, version and task, then give consent and simulate the handoff. Revoke just the MindMesh access under **Manage access**. The existing person should still have Viewer access. Other sample destinations include ResearchFlow, POII, AIM PIM, Records and Matlao.

**Take a copy with you.** Select **Storage → Export workspace → Download ZIP**. Open `manifest.json` and compare an original in `Files` with the earlier copy in `Versions`. Trash is optional. Incoming shares, invitations, access links and app grants are excluded. The ZIP contains readable files. Keep it somewhere private. The catalogue-only option contains metadata without file contents.

## What to compare

| Task | v0.1.1 | v0.2.0 | Review question |
| --- | --- | --- | --- |
| Arrive for the first time | Opens Private. The introduction is at [Welcome](https://donloft-review.elated-stone-6921.chatgpt.site/#welcome). | Signed-out welcome, tour, help, free options and a working sample collection. | Can a visitor try a file before deciding to enter a workspace? |
| Resume work | Start with the folder and file list. | Home offers quick access, folders and recent files. Private retains the originals. | Is the extra Home view useful when returning? |
| Withdraw access | Use individual file actions. | Review people, links, pinned publications and app access together. | Can you remove one permission without disturbing the others? |
| Use another app | Start from a file. | Start from a file or an app and confirm one revision and task. | Is the scope clear before consent? |
| Leave with your work | Download individual files or a selection. | Export owned files, versions and a checksum manifest for each workspace. | Can you find an earlier version without reopening DonLoft? |

## What passed on 14 December

| Check | Result |
| --- | --- |
| TypeScript and production build | Passed. All 41 automated tests passed, with no skips. |
| Responsive browser checks | Chromium frames at 320, 390, 768 and 1440 CSS pixels. Home had no horizontal page overflow at those four sizes. Both phone widths also passed the landing and Private checks. A long filename remained accessible. |
| Signed-out return | On the phone layout, saving a sample through the preview entry created `Coastline (1).jpg` in Private and left the existing file intact. With local storage blocked, the entry showed a recovery message and retry button. |
| App consent | Selected Brand Guidelines.pdf v2 for MindMesh, confirmed the disabled state before consent, simulated the grant and revoked it. The original Viewer remained. |
| Local transfer | An 899,319-byte text fixture returned byte-for-byte intact. Its SHA-256 was `e0fa756272a565efcf858435a238aeafa8520e97b0810c880def4fd8efecb331`. |
| Portable export | In a fresh Personal sample, the browser downloaded four folders, 24 owned files and 25 revisions totalling 2,581,838 bytes of content. Independent ZIP and SHA-256 checks matched every revision. The manifest omitted the viewer address and app grant. |
| Offline assets | Verified 54 cached resources. A request for the final eight bytes of the sample video returned HTTP 206 and eight bytes. Automated tests covered disconnection and failed cache updates. The final static export excludes the two browser test pages. |

## Review limits

These are private frontend previews. “Public” describes the recipient experience inside DonLoft. It does not publish a file to the internet. The collection is a fixed example. Links created in a workspace only resolve in that browser profile. Sign-out leaves local copies on that device. Clearing site data can remove them. There is no backup service in this build.

Real sign-in, invitations, cloud storage, cross-device sharing, app calls, AI processing and payments remain disconnected. The example quota and USD billing state are for testing. NestJS and PostgreSQL work is pending frontend review. Physical phones, Safari, Firefox, screen readers, installation on a device, remote revocation and restore from cloud storage still require separate validation.

The source package includes the ecosystem decision record in `docs/10-ecosystem-and-journeys.md`, historical QA in `docs/09-review.md` and the engineering handoff in `docs/handoff/`.
