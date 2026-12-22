# First proposed integration · Matlao

**16 December 2026 · Architecture and acceptance plan only.** The browser demonstrates simulated use records, processing and withdrawal. No media has been transferred to Matlao. Backend approval, pilot approval and live traffic changes are separate decisions.

## Who decides

Matlao controls ownership of posts, audience, membership, blocks, moderation, narration restrictions, captions and whether to publish. DonLoft controls custody, immutable revisions, permitted actions, processing, placement, delivery, withdrawal and export. AccessLobby identifies the actor and active organization. Each decision must remain valid for the specific use. A public use of an image gives no access to the owner's library.

## Contract to exercise

1. **Register a sample use.** In one test workspace, reserve an upload, interrupt it, resume by part and verify length and SHA-256. Wait for verification before granting access. An uploaded video may still be processing. Use `readProcessing` and `listRenditions` to distinguish a pending poster from an eligible one.
2. **Bind a specific post.** Have Matlao authorize a test post. With the user's consent, call `createHandoff` with the registered application ID, opaque external use ID, pinned version ID, purpose, action and expiry. Return a scoped access ID. A second post needs its own grant. A retry of the same command must produce one effect. Never infer publication from a handoff.
3. **Publish deliberately.** After a separate Matlao eligibility check, publish an approved image rendition under a versioned, branded address. Keep the publication ID associated with that grant. Exclude drafts, originals, restricted media and narration from shared caches. Never use a private source as a fallback. Price, stock, captions and entitlements must refresh independently of media URLs.
4. **Withdraw one use.** Call `revokeAccess`. Block new authorizations, invalidate the related publication, emit a revisioned event and poll `readWithdrawal`. Remove stale URLs, thumbnails and projections. Track failed targets and retry. A delayed ready event cannot reverse withdrawal. Keep other valid uses available. Do not promise to recall copies saved by recipients.
5. **Recover and exit.** Restore into an isolated environment. Verify bytes, catalogue, grants, per-use references and withdrawal history. Compare the exported manifest against authorized content and flag unsupported mappings. Do not resurrect a withdrawn use during recovery.

The [planned interface](06-api-planned.yaml) covers the DonLoft side. The Matlao event authentication contract, mapping from grants to publication IDs and public delivery route still need bilateral definition and testing. The preview developer examples are illustrative.

## Acceptance and rollback

| Check | Required evidence before expansion |
| --- | --- |
| Two accounts, two devices, two uses | A second account cannot read a private photo or narration. Revoking post A leaves authorized post B intact. A blocked viewer never receives a restricted variant. |
| Duplicate and out-of-order events | Replay one upload completion, then withdrawal revision 10 followed by ready revision 9. One activation and charge, no reappearance. |
| Existing storage | Inventory direct dependencies in the API, workers, imports, cleanup and recovery. Map existing private B2 objects in place and reconcile every selected owner, version and checksum before any handover. A queued deletion remains bound to its original placement generation. |
| Proposed public pilot | After approval, compare current delivery with a small R2 trial limited to eligible images and posters. Test cold and warm loads on phones in Accra and Lagos. Track first-image p95, requests, bytes per session, failures, cache misses, withdrawal delay and cost. Agree success limits before routing traffic. Evaluate video separately. |
| Reversal | Keep one active writer per asset. Reconcile writes and tombstones since cutover before reverting. If the previous writer cannot see newer data, pause affected writes. Stop on any privacy discrepancy, missing owner, stale publication or byte mismatch. |

No provider or pricing commitment is implied. Confirm current terms and repository state before any pilot. The [16 December media plan](https://chatgpt.com/library?file_id=libfile_fde3_f-976494e4f8548191948e2c2ce6e08e3c_3735f07140e48191874e48091cc13b43&account_id=personal), [M-118 proposal](https://chatgpt.com/library?file_id=libfile_fde3_f-43408d6d27808191be931a00e081c343_3735f07140e48191874e48091cc13b43&account_id=personal) and [registry notes](10-ecosystem-and-journeys.md) explain the starting assumptions. Private documents require access.
