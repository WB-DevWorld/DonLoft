# Competitive research and interaction priorities

**14 December 2026 · Desktop and mobile workflows**

The strongest opportunity is to help a person understand the consequences of each action on a file. A team member who chooses **Share**, **Publish**, **Make available offline** or **Use in another app** should be able to predict who gains access, which version they get and how to undo the action.

This is a comparison of vendor documentation, help illustrations and published product capabilities. No competitor account was purchased or tested. Permissions, subscriptions, client versions and administrator policies can affect availability. The design conclusions below are recommendations for DonLoft.

## 1. What the six products teach us

| Product | Desktop or browser evidence | Mobile evidence | Design decision and trade-off |
| --- | --- | --- | --- |
| Google Drive | [Search](https://support.google.com/drive/answer/2375114?co=GENIE.Platform%3DDesktop&hl=en) combines text with type, person and modified-date filters. Sorting can change from relevance to a column. | [Android](https://support.google.com/drive/answer/2375012/?co=GENIE.Platform%3DAndroid&hl=en) makes offline access an item action and gives saved items their own destination. | Put search within immediate reach. Start with a few useful filters and a clear reset. On phones, move secondary controls behind an accessible filter or sort button. Preserve the active filter visibly so missing files are explainable. |
| Microsoft OneDrive | [Files On-Demand](https://support.microsoft.com/en-us/onedrive/save-disk-space-with-onedrive-files-on-demand-for-windows) distinguishes cloud-only items, local copies and files a user explicitly keeps on a device. Removing local bytes differs from deleting a file. | [Android](https://support.microsoft.com/en-gb/onedrive/read-files-or-folders-offline-in-onedrive-for-android) uses a file action, an icon and a dedicated offline list. Folder availability can depend on entitlement. | Pair status icons with plain-language descriptions. One star cannot also communicate offline pinning. A browser may lose data when its storage is cleared, so never equate a pin with a backup. |
| Dropbox | [Version history](https://help.dropbox.com/en-en/delete-restore/recover-older-versions) lets people inspect a prior revision and roll back. The available history depends on plan. | [Mobile offline controls](https://help.dropbox.com/sync/access-files-offline) include per-item availability and a view of disk usage. Offline changes reach other devices after reconnection. | Place recovery next to the file. Let the person inspect a revision first, show what will become current and retain the intervening work. Make device storage distinct from cloud quota. |
| Nextcloud | [Versions](https://docs.nextcloud.com/server/stable/user_manual/en/files/version_control.html) appear in the details sidebar. Named versions are exempt from ordinary automatic expiry. [File Drop](https://nextcloud.com/files/) lets others submit files to a folder. | [Mobile clients](https://nextcloud.com/files/) support selected sync and automatic upload of photos or videos. These rely on native client capabilities. | Keep details and history in context. Evaluate a narrow upload-only workflow for suppliers. Delay unattended photo imports until consent, storage limits, battery behavior and background execution are proven. |
| ownCloud | [Web](https://doc.owncloud.com/webui/owncloud_web/web_for_users.html) distinguishes personal space, team spaces and individual shares. Actions depend on permissions. Invitations and link access have separate controls. | [Android 4.8](https://doc.owncloud.com/android/4.8/files.html) shows active and recent uploads, retry behavior and permission-related errors. | Show the acting workspace before a transfer. Retrying an expired login and choosing an allowed destination solve different failures. Give a precise next action for each. |
| Apple iCloud Drive | [iCloud.com](https://support.apple.com/en-mo/guide/icloud/mm59dd13d0be/icloud) distinguishes owner actions such as removing participants from the recipient's ability to leave. | [Files on iPhone](https://support.apple.com/guide/iphone/share-files-and-folders-in-icloud-drive-iph17f9f92a6/ios) lets people specify invitees or link access and whether others can make changes. | Name the audience on the final action. A visitor leaving a shared item must be able to tell that the owner's source remains. Treat deliberate public distribution as a separate choice. |

## 2. How the findings affect the experience

| Task | Wide screen | Phone and compact tablet | Failure case to test |
| --- | --- | --- | --- |
| Begin work | Open the library with search, active context and a primary add action | Make frequent destinations and adding a file reachable without opening nested navigation | Onboarding implies a cloud account when data is local |
| Browse and select | Supply grid and list views, visible selection state, keyboard-safe menus and a clear action count | Use a single-column list where necessary. Offer selection and actions without requiring hover or dragging | A long extension or similar suffix is the only difference between files |
| Upload and download | Pair file input with drag-and-drop where supported. Keep progress visible outside the current folder | Support a system picker, clear byte sizes and an explicit way back to the transfer | One failed item hides successful siblings or a retry creates a duplicate |
| Search | Combine names, type and an evident sort order | Keep sort and reset controls independently tappable. Show the resulting order | The user changes workspace but sees the previous account's data |
| Preview and recover | Keep file identity, version and actions together. Show safe fallbacks for unknown formats | Use the full available width, preserve zoom and provide an obvious way back | A restore silently replaces an externally approved output |
| Share or publish | Display current grants, link state and public releases separately | Summarize audience and revision before confirmation. Keep revocation discoverable | Revocation removes a badge yet the old link still serves bytes |
| Review activity and usage | Explain what's using space and which action changed it | Prioritize high-impact actions and clearly state whether bytes sit on the device | Deleting the source is mistaken for freeing a local cache |
| Empty, loading or failed state | Preserve the selected context while loading. Offer one relevant recovery action | Place the critical explanation and action above secondary metadata | An empty search is confused with an empty account or access loss |

**Accessibility checks.** Use the [W3C reflow guidance](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html) to check ordinary content at a 320 CSS pixel equivalent. Pay particular attention to the sort control, file menus and multi-select toolbar. [WCAG 2.2 target size](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) sets a 24 by 24 CSS pixel minimum with exceptions. Prefer larger touch targets for frequent actions. Test keyboard order, visible focus, focus return from dialogs, screen-reader labels and non-color status cues separately. Passing a dimension check alone cannot establish accessibility.

## 3. Emerging patterns and boundaries

[Google's Drive search with Gemini](https://support.google.com/drive/answer/16685111) describes a transition from retrieval into a workspace carrying context and source files. The transferable idea is continuity. A person should be able to select a document, inspect the actual revision and choose a follow-up action without uploading it again.

For DonLoft, keep ordinary filename and metadata search independent of an AI service. Offer a **specific action** on a selected revision. Explain the receiving app, purpose, any charge, output location and ability to withdraw access. A restricted folder must not be included because its parent appeared in a result. A failed model call should leave the original intact.

The alternative of indexing all content immediately could speed some questions but raises disclosure, deletion, cost and indexing-consistency problems. Begin with explicit selection and test whether users ask for broader search. Where an approved connection supports ongoing capture, show its scope, date range and pause control.

## 4. Prioritized opportunities

| Order | Opportunity | Why now | Evidence to collect |
| --- | --- | --- | --- |
| 1 | Unified visibility of who can use a file | Mistaken sharing can have lasting effects. The idea works across consumers and peers. | Can a reviewer distinguish a named recipient, an unlisted link and a public release? |
| 2 | Phone-first recovery | Costly retries and uncertain local availability can make mobile work unreliable. | Interrupt, reopen, recover and compare bytes on representative Accra and Lagos connections. Record retry bytes and completion time. |
| 3 | Version-aware reuse | A corrected private source should not silently change a research citation or published catalogue. | Replace a source and compare the linked and published versions before and after explicit update. |
| 4 | App handoff with a receipt | A useful reason to stay within the ecosystem is avoiding repeat uploads while retaining control. | Ask a user to identify the recipient, version, purpose and outcome. Verify denied requests leave no authorized copy. |
| 5 | Supplier submission without browsing | Repeated procurement requests may benefit from narrowly scoped file intake. | Validate with Suproma. Test size limits, abuse, quarantine and inability to list other submissions before releasing. |
| 6 | Advanced sync, collaboration and semantic discovery | These capabilities depend on server-side state and sustained operating costs. | Start only after measuring demand, permissions drift, conflicts, recovery effort and a viable cost envelope. |

These priorities apply to the product direction. They do not imply that all connected behaviors exist in the frontend review.
