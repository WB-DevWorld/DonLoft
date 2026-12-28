// Questions and answers in the Help center.
export const demoFaqs = [
  [
    'How can I request files without sharing a folder?',
    'Open Requests, create a request with a deadline and open its upload page. A contributor can submit files without browsing your folder. This demonstration works in the same browser only.',
  ],
  [
    'Which version will a reviewer see?',
    'A new review link pins one version by default. Pick Follow edits for the newest version or Follow published versions to show only deliberate releases. Turn on comments for a fixed link to discuss that version. An expired or withdrawn link stops opening.',
  ],
  [
    'Where can I see which apps use my file?',
    'Choose Inspect file in the file menu. Under Usage you can compare each app, purpose, version and destination. Manage access removes a single use.',
  ],
  [
    'How can I make a public gallery?',
    'Open Collections, name a collection, choose files and review it before publishing. Only the versions you publish appear on the local gallery page.',
  ],
  [
    'Does restoring an old version cost extra space?',
    'Restoring a version reuses the retained content of that file. A separate copy counts towards your workspace allowance.',
  ],

  [
    'Where do my files go?',
    'Files added to this preview stay in the current browser profile. They have no cloud backup. Use sample files and export anything you want to keep before clearing site data.',
  ],
  [
    'How do I take back a link?',
    'Open Shared, choose By me and use Manage access on the file. Select Withdraw link. For a published version, open Public and choose Manage publication, then Unpublish. Previously downloaded copies remain with the recipient.',
  ],
  [
    'Why can’t I open a link?',
    'This preview opens local links only in the browser profile that made them. A withdrawn or expired link also stops working. Ask the owner for a new link or try the example collection.',
  ],
  [
    'Can I undo a change?',
    'Open Versions from the file menu, preview an earlier version and restore it. It becomes a new version. Recover deleted files from Trash. Old shares are kept off after a restore.',
  ],
  [
    'Can I work without a connection?',
    'Visit Settings to check that the offline files are ready. Use Make available offline to pin a file. Reopen Offline in the same browser. Your device can still remove browser data.',
  ],
  [
    'How can I take my files with me?',
    'Open Storage and export a ZIP of your own files, versions and a manifest. Save it outside this browser. Files shared with you belong to their owners.',
  ],
  [
    'What happens if an upload stops?',
    'In Transfers, resume a paused upload. It also waits by itself when the connection is lost. After a reload, choose the original file again and only the rest is sent. If storage is full, export your files and free space before retrying.',
  ],
  [
    'How do I report something harmful?',
    'This preview stays in your browser, so there is nothing to report here. On DonLoft itself, every page opened from a link has a Report button.',
  ],
]
// Connected DonLoft: the same questions, answered for files kept on the server.
export const serverAnswers: Record<string, string> = {
  'How can I request files without sharing a folder?':
    'Open Requests, create a request with a closing date and send its link. Anyone with the link can add photos, video, documents and ZIP files, as large as your plan allows. They cannot see your folder or what others sent.',
  'How can I make a public gallery?':
    'Open Collections, name a collection, choose files and review it before publishing. Anyone with the link can see it, without an account. Only the versions you publish appear. Under Title and description you can add text for the page, let search engines show it, or show it on other websites. Those last two are off until you turn them on.',
  'Where do my files go?':
    'Your files are kept on DonLoft’s servers, in your account. Only you can open them until you share them. Sign in on another device to reach them there.',
  'Why can’t I open a link?':
    'The link may have expired, reached its download limit, or been withdrawn by its owner. If it asks for a password, use the one the owner gave you. Ask the person who sent it for a new one.',
  'How do I take back a link?':
    'Open Manage access on the file and select Withdraw next to the link. The file’s other links keep working. You can also set a password or a download limit on a link there. For a public page, choose Unpublish. Copies people already downloaded stay with them.',
  'Can I undo a change?':
    'Open Versions from the file menu, preview an earlier version and restore it. It becomes a new version. Files you delete stay in Trash for 30 days, unless Storage shows another time, and you can restore them until then. A restored file is private until you share it again.',
  'Can I work without a connection?':
    'Choose Make available offline in the menu of one of your own files while you are connected. The file then opens from Offline on that device. Changes need a connection. Signing out removes the copies.',
  'How can I take my files with me?':
    'Open Storage and choose Export workspace for a ZIP of your files, their versions and a list of what is inside. Files shared with you belong to their owners and stay out.',
  'What happens if an upload stops?':
    'Open Transfers and retry it. If you closed or reloaded the page, choose the same file again. If your storage is full, empty Trash or delete files first.',
  'How do I report something harmful?':
    'Choose Report on the page the link opened. For a file someone shared with you, use Report to DonLoft in its menu. A person at DonLoft looks at it. The owner is not told who reported it.',
}
const serverOnly = [
  [
    'How do I send several files at once?',
    'Select the files, or open the menu of a folder, and choose Send. Anyone with the link can open and download them without an account, one by one or all as a ZIP. They get the files as they were when you made the link. It ends after 1, 7 or 30 days, or when you withdraw it.',
  ],
]
/** The questions and answers for this kind of build. */
export const faqsFor = (connected: boolean) =>
  connected ? [...serverOnly, ...demoFaqs.map(([q, a]) => [q, serverAnswers[q] ?? a])] : demoFaqs
