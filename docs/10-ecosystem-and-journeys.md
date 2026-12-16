# DonLoft v0.2 · What changes for the person using it

**14 December 2026 · Private frontend review**

The central question for this version is simple. Can someone tell who can open a file, which version they will see and how to withdraw access later? The [v0.1.1 preview](https://donloft-review.elated-stone-6921.chatgpt.site) remains available for comparison.

## Decisions for this preview

| Journey | What to look for |
| --- | --- |
| Arrive signed out | Explore the tour, help and example collection without entering credentials. The public examples come from a fixed sample set. Saving a copy leads to workspace selection and confirmation in **Private**. |
| Return to work | **Home** helps you resume recent work. **Private** holds your originals. Check the active workspace before adding anything. Personal and CETECH have separate files, usage and activity. |
| Give someone access | A temporary review link follows edits. **Public** pins one chosen revision. A recipient can open a valid local link without entering the owner's workspace. These links only work in the browser profile that created them. |
| Take access back | Find the file under **Shared → By me → Manage access**. Revoke the review link and try it again. A separate publication stays available until withdrawn. Copies already downloaded remain with their recipients. |
| Take files elsewhere | **Storage** offers a ZIP and manifest for owned files and versions. Incoming files, invitations and link tokens stay out. **Plan & billing** shows the preview terms in USD. Commercial quotas and prices remain undecided. |

The entry and return rules live in `FrontDoor` and `lib/journeys.ts`. The workspace, file actions and storage views use `Workspace`, `Actions` and `StoragePlan`. The browser holds the preview data. Signing out leaves local copies on the device. Use disposable files.

## What the registry establishes

The [current registry guide](https://chatgpt.com/library?file_id=libfile_fde3_f-9319572886708191895de17f2422ec7e_3735f07140e48191874e48091cc13b43&account_id=personal) identifies [EEMR 1.2, checkpoint 18, PASS-158](https://chatgpt.com/library?file_id=libfile_fde3_f-8cde3dc4120c8191a0680325c702f770_3735f07140e48191874e48091cc13b43&account_id=personal) as the working record. Its integration entries describe proposed exchanges.

- **EEMR-000117 and CAP-0006** assign file custody and grants to DonLoft. Each consuming app decides whether the business action is permitted. **REL-00016/17** describe Records attachments. ResearchFlow is another potential consumer.
- **REL-00209/210** describe AccessLobby identity and organization context. DonLoft decides what the person may do with a file. The return data contract remains open.
- **REL-00363/364** describe sending one authorized revision to MindMesh for draft tags or a summary. An older result must never replace newer work. The preview simulates the choice and consent without sending data or spending credits.

## What still needs proof

[Chameleon adoption, DEC-00038 and EEMR-000372](https://chatgpt.com/library?file_id=libfile_fde3_f-25ee2d0db5448191abe3a81476f50a8e_3735f07140e48191874e48091cc13b43&account_id=personal), approved 30 November and reaffirmed 2 December, preserves each product's identity. The [execution playbook](https://chatgpt.com/library?file_id=libfile_fde3_f-2983fe03d89c81919df4edd2bafc423b_3735f07140e48191874e48091cc13b43&account_id=personal) asks whether a returning owner can discover how to withdraw yesterday's share without prompting. The [discovery guide](https://chatgpt.com/library?file_id=libfile_fde3_f-5765bfecde708191a1a34a2325258cba_3735f07140e48191874e48091cc13b43&account_id=personal) keeps private titles, thumbnails and paths out of public previews.

Connected work awaits owner review. Before promising remote access, verify an invited person's signed-out return, wrong-account refusal and revocation across two independent accounts. Confirm that the recipient cannot manage the owner's grant. Verify remote storage and recovery separately from a successful local save.
