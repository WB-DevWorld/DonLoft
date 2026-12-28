# Experience, interaction and design system

**Review build 0.2.0 · 14 December 2026**

The [preserved 0.1.1 preview](https://donloft-review.elated-stone-6921.chatgpt.site) opens directly in Private. In 0.2.0, the root opens the website for signed-out visitors and Home for a returning sample user. Compare both in the [review guide](11-review-guide.md).

The central question is whether a person can identify the original, the revision a reviewer sees and the revision a public page keeps. Sharing, publication and peer access remain local simulations.

## Navigation

| Destination | Route | Scope and behavior |
| --- | --- | --- |
| Website | `/#welcome`, `/#tour`, `/#collection` | Explore the product, preview six Coast Studio examples or save a copy into the chosen workspace. |
| Public guidance | `/#plans`, `/#integrations`, `/#help-center`, `/#privacy` | Compare personal and team use, explore potential peers, search answers and understand access. |
| Entry | `/#signin`, `/#start` | Choose Personal or CETECH for the sample AccessLobby profile. No credentials are collected. |
| Home | `/#home` | Resume work from Quick access, folders and recent files. Filter by media type or inspect access. |
| Private | `/#private` | Manage originals within the chosen workspace. Shared or published originals remain here. |
| Folder | `/#private/{id}` | Breadcrumbs follow the parent relationship. A move changes the parent. |
| Shared | `/#shared` | All, With me, By me and With apps. Received examples cannot grant access, send to a peer or replace the original. |
| Public | `/#public` | Lists local publications. Read the pinned version here. Use the menu to change or withdraw the release. |
| Review recipient | `/#review/{token}` | Latest revision until expiry or revocation. Same-origin, same-browser simulation. |
| Published recipient | `/#public/{token}` | Fixed version until updated or unpublished. Same simulation. |
| Recent, Starred, Offline | `/#recent`, `/#starred`, `/#offline` | Modified files, explicit favorites and on-device pins. These are independent. |
| Trash | `/#trash` | Restore without granting prior audiences access, or remove after confirmation. No automatic retention clock in this build. |
| Apps, Activity, Storage | `/#apps`, `/#activity`, `/#storage` | Simulate a version-specific handoff, see local events, inspect storage usage and export a catalogue or ZIP. |
| Plan & billing | `/#billing` | Signed-in preview terms in USD, workspace and upload limits. No checkout or billing service. |

The account menu offers **DonLoft website** to return to the public pages while signed in. **Sign out** ends the simulated session and retains local files. A valid local recipient link opens its read-only file without entering the owner's workspace.

## Keyboard and small screens

Use Ctrl or Cmd + K to start a search. In a popup, use arrows or Tab to go through the choices. Home and End select the first and last controls. Escape closes the top menu and returns focus to its trigger, leaving search and selection intact. In a preview, Escape dismisses the open panel before closing the viewer. The narrow navigation drawer keeps the work area inactive until dismissed.

## Journeys

1. **Bring work in.** Use Home, Private or a folder. Use Upload, choose files or a folder, or drop individual files into the browser. Review the destination and progress in Transfers. Failed reads ask for the original. A lost connection makes an upload wait and then carry on. Pausing keeps the parts that arrived. After a reload the user reselects the file and only the missing parts are sent; an unfinished upload is kept for 24 hours. A directory with no files has no entry in the file picker.
2. **Find and organize.** Select search or press Ctrl/⌘ + K. Results use the active workspace and include nested files, tags, folder names, app names and people with access. Use filters for date, type and view. Clear returns to the prior location. Change the sort column or direction. Use List to compare names. Three dots exposes Select, Move, Copy, Rename and Details & tags where available. Shift-click extends selection. Copies start with the current revision and independent access.
3. **Inspect and repair.** Open a file. Navigate between images, play the sample video and audio, examine a CSV, or read both pages of a sample PDF. In Versions select a previous revision. Restore adds a new current revision. The old revision remains. Upload new version requires the same reported MIME type. Untrusted PDFs and unsupported formats have a local download fallback.
4. **Control audience.** Add a sample Viewer or Editor, change the role, and remove them. Create a 1, 7 or 30 day review link. Open it in another tab in this browser. Revoke the link. A publication instead points to a pinned revision. Revoking access cannot withdraw a copy already downloaded. Never use preview tokens as production authorization.
5. **Reuse with intent.** Choose a file from Apps or open Use in app from a file menu. Confirm the destination, current revision and purpose. Revoke the simulated handoff under Shared → With apps → Manage access. Activity records the choice. There is no remote account, AI call, charge or file transfer. Cancel makes no change.
6. **Recover.** Move a file or folder to Trash. Restore it from its menu. A deleted parent cannot silently revive independent permissions. Removing the last reference schedules local byte cleanup. Cross-store writes are best effort in this prototype. Download essential content before clearing site data.
7. **Change context.** Switch workspaces with an active search to check that results clear. Upload tickets keep their initiating context. Both workspaces share the browser origin. They are examples for product review and provide no tenant security.
8. **Small screens.** The bottom bar opens Home, Private, Add, Shared and Public. Use the drawer to change workspace, search for the full query toolbar and the avatar for Settings and Transfers. View and sort remain visible. Three dots provides selection independently of hover. Long names wrap and the extension has its own line-break opportunity. The review build has no background upload guarantee.
9. **Take a copy.** Storage → Export workspace includes owned files and versions, with Trash optional. Each ZIP part has a manifest and checksums for its included bytes. Catalogue-only JSON excludes file contents. Neither export transfers permissions or includes incoming files.

## Visual language

The public site pairs a sky illustration with the blue folded mark. The workspace uses that mark beside practical navigation. Reserve saturated blue for actions, current location and focus. Keep neutral surfaces behind the user's own media. Thumbnail art is part of the downloadable example content. The photo portraits are illustrative sample identities.

| Token or pattern | Implementation |
| --- | --- |
| Light scheme | Ink #18202F, body #434D5F, secondary #657184, border #E4E8EE, workspace #FFFFFF, sidebar #F8F9FC, accent #205FF1 |
| Dark scheme | Ink #E6EDF8, body #C4CFDF, secondary #A0AEC4, border #333D50, workspace #1A2435, sidebar #141E2D. The preview stage stays dark. |
| Type | Self-hosted Inter Variable. Base 16 px. Desktop title 32 px and phone title about 27 px. Medium weights identify actions, semibold identifies sections and names. |
| Geometry | 4 px spacing rhythm with optical corrections. 8–12 px control corners, 14 px cards, 19 px dialog. Thin separators for structure. Elevation for menus, dialogs and the transfer queue. |
| Navigation | 234 px persistent sidebar at normal desktop width. At 920 px it becomes a drawer. At 700 px search takes its own mode. Files use 2–5 columns. |
| Input and feedback | Native select, labeled file pickers, text validation, drawer appropriate to device, native modal focus containment. Blue focus, icons with visible names or accessible labels, explicit destructive action color and confirmation. |
| State | Public entry, workspace empty states, readable transfer errors, device availability and activity log. No fake progress, synthetic cloud counters or charge estimates. |
| Components | Visual.tsx supplies Logo, Tile, Thumb, TypeIcon, FolderArt, Choice and Modal. Actions.tsx owns file workflows. Transfers handles local I/O. Preview handles safe viewing and revisions. FrontDoor, Workspace and StoragePlan cover entry, Home, Apps and export. Pages covers Settings and Activity. |

## Review questions

- Can a first-time user explain where files are stored and whether the link works on a second device?
- Can they identify which revision will appear to an audience after a replacement?
- Is a folder clear enough to find again after a move on a small screen?
- Does Home make it faster to resume an edit than opening directly in Private?
- Can a keyboard and screen reader user complete the same tasks without help? Formal assistive technology testing is pending.
