# DonLoft v0.3.1 · File version comparison

**16 December 2026 · Private browser preview**

Open the [comparison example](https://donloft-v031.elated-stone-6921.chatgpt.site/#compare) and continue with the Personal sample. Or open **Private → Coastal campaign.pdf → Compare versions**. A file's menu and Version history also open comparison. If only one version exists, choose **Version history → Upload new version** and provide the same file type. Use disposable files.

## Five-minute review

1. **Compare a PDF.** The Personal sample starts with the two newest revisions of Coastal campaign.pdf. Select v1 on the left and v3 on the right. Try page 2, zoom and pan, switch sides, then use Split. Drag the divider or focus it and use the arrow keys. Portrait phones start stacked. Switch to Side by side at any time.
2. **Check wording.** Compare v2 and v3 of Location notes.txt. Look for the change from three to four stills, the travel sequence and the new review day. Turn on Changes only. Compare Campaign budget.csv to check equal-length files with different values.
3. **Share one revision.** Choose v2 under Use. Choose Share and set the expiry. Open the local review link. It stays on the selected revision. Creating a different review link replaces the previous link after confirmation. Sharing here creates a fixed link. File-wide grants and following future edits remain in Manage access.
4. **Publish another revision.** Select v1, then Publish. The local public page shows only v1. Updating an existing publication keeps its URL. Reviewers who follow that publication see the change too.
5. **Restore without losing history.** Select v1, choose Restore and check the proposed new version number. Confirm to append a new revision. The earlier pinned review stays on v2 and the public page stays on v1. Compare v1 with its restored copy to see Identical content. People following edits see the restored revision.

## What works locally

- Pair selection, swap, independent downloads with version suffixes, linked page and zoom controls for PDFs, synchronized panning and a split divider for images and PDFs.
- Aligned line changes for text and CSV, plus whole-file byte comparison. Same-length bytes are checked in chunks. A truncated text preview never establishes file equality.
- Independent browser playback controls for supported audio and video. Other binary formats can be compared by metadata and bytes and downloaded for review in the appropriate app.
- Before an action applies, DonLoft checks workspace, file identity, revision membership and the file state on which confirmation was based. Comparison is unavailable to recipients, incoming shares, public previews, folders and Trash.

## Limits

The interface processes local PDF bytes using PDF.js and renders pages to canvas. The per-version PDF preview limit is 32 MiB. Password protection, uncommon encodings and unsupported document features can require a download. Interactive PDF features, scripts and annotations are excluded from comparison. Text differences cover the first 1,000 lines or 131,072 UTF-16 code units per version. The display marks partial comparisons. CSV changes compare source lines. No semantic comparison of office documents or automatic merge is provided.

Identity, sharing and publication use the sample account and current browser profile. No third party receives data. Browser data can survive sign-out and may disappear if the device clears site storage. Earlier releases have separate storage and are unchanged. Real authentication, remote storage, NestJS and PostgreSQL remain pending owner review.

## Verification

Run `npm ci` and `npm run verify` with Node 24. The project builds its local PDF worker from the pinned dependency. The export check compares the bundled worker with the installed file, verifies sample sizes and offline resources, and rejects temporary test pages.

The production build and all 86 tests passed with zero skips. The export check verified 102 cached resources. The dependency audit reported zero advisories for the release lockfile.

The Chrome walkthrough covered PDF navigation, the split slider, fixed review and publication of different versions, restore, byte equality, link isolation, text changes, same-length CSV changes and responsive layouts. The 320, 390 and 768 pixel checks used browser frames. Physical devices and assistive technologies remain unverified.

[Prior v0.3 release](https://donloft-v03.elated-stone-6921.chatgpt.site) · [Earlier review](12-review.md) · [Handoff](handoff/README.md)
