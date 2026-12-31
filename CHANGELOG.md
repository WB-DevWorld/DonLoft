# Changelog

What changed for people, newest first. DonLoft has **no public release**: everything below is on `main` and on staging, and the versions up to 0.3.3 were previews. Later work is grouped by day because no version number was raised for it ([why that should change](docs/quality/STANDARDS.md#what-to-do-in-order)). For how and why, see the [history](docs/knowledge/PROJECT_HISTORY.md). Add your change here in the same pull request if people or other apps will notice it.

## Not released

### 31 December 2026

**Added**
- The logo of a client page is chosen by its picture instead of its file name, and can be uploaded in the same form
- An app's file list on the Apps page takes an upload on the spot, and shows small pictures

**Changed**
- Before a picture goes to Trash, is marked as sensitive or goes into a new department, DonLoft says when it is the logo of a client page. The page's own card says when clients see no logo
- Buttons that were grey without a reason can be pressed and say what is missing, or have the reason beside them

**Fixed**
- A client page could not be changed while its logo was blocked or still being checked
- A picture the browser cannot draw left an empty square. It shows the sign of its kind

### 29 December 2026

**Added**
- The Send panel can ask for approval of several files at once. It leads to the receipt of each link, says what was answered, and puts a new link on a client's page

**Fixed**
- A file uploaded in the first moments after DonLoft opened could be missing from the list until the next look
- On the pages for operators, "12,50" was read as 1250 and "2,5" GB as 25. A comma now counts only between groups of three digits, and anything else is refused

### 28 December 2026

**Added**
- Search finds files by the words inside them: text, Word, Excel, PowerPoint and PDF ([guide](docs/text-search.md))
- Lists show the first page of PDFs and a picture of videos. With the new document service on, also of Word, Excel and PowerPoint files, which then open on their first page. The service is off until an operator switches it on ([guide](docs/document-previews.md))
- Home starts with "Waiting for you": new files, comments without an answer, what clients approved or want changed (also for several files in one link), requests for access and people who want to join your team, from all your workspaces
- Files and folders shared with you are on Home
- With object storage, files deleted for good stay locked away at the storage provider for 30 days, so a serious mistake or an attack can be undone. Nobody can open them meanwhile. Off until DonLoft has its storage
- One script makes the storage for production ([guide](docs/ops/production-storage.md))
- Operators see in five weekly totals how many people send, and how much is opened and answered, without names of files or people. Links with several files and clients' answers count too
- A review link can ask for approval: whoever opens it approves the exact version they see, or says what should change, without an account ([guide](docs/client-approval.md))
- Plans, How it works, the Help center and the other pages of the website have addresses of their own, such as `/plans/`, with a title, a description and a picture for shared links. Search engines get a list of them in `sitemap.xml`; staging stays closed to search engines
- A private page for each client, under your own name and logo: the files you sent them and the files you ask for, at one address and without an account ([guide](docs/client-pages.md))
- A receipt for everything sent through a link: when it was sent, opened, downloaded, answered and ended, and the exact files, to print or save as a PDF. It never says who opened it ([guide](docs/receipts.md))
- Send up to 200 files, or a folder, in one link that anyone can open without an account, on a phone too, file by file or all as one ZIP ([guide](docs/35-deliveries.md))
- Home shows somebody new the first thing to do: choose a file, make a link, and see what the other side sees
- On Android, with DonLoft installed on the home screen, photos and files can be sent to it from the phone's share menu. DonLoft asks before it saves them, and can go straight on to a link to them
- With **Use less data**, a file over 2 MB shows its size and a small picture before it opens, and on Android uploads over 10 MB wait for Wi-Fi. One press goes ahead anyway

**Changed**
- One **Send** button with three ways: send a link, invite a person, or publish. Everything that was shared stays under Manage access, in the menu of every file
- An invitation for "anyone with the link" is now called "the first person who opens the link", which is what it always was
- An open page shows what other people did without being loaded again
- The menu has five places: Home, Files, Sent, Requests and Team. Every other page is a tab at the top of Files or Sent, or under More
- A file's menu starts with what people do most: Send, Download, Manage access, Rename, Move and Trash. The rest is under More
- The dot on the bell lights only for what somebody else did
- The browser's Back button closes an open window, preview or menu and stays on the page
- Somebody who opens an invitation reads that they were invited before they sign in
- DonLoft stays up while its database restarts. For those seconds it asks you to try again, and then goes on by itself
- A broken page link or unusable text is refused with a reason, instead of "something went wrong"
- Limits on too many requests count visitors who go past Cloudflare by their real address
- A file request takes large files, up to the size the owner's plan allows instead of 25 MB, and more kinds: phone photos, video, Word, Excel, PowerPoint, design files and ZIP. The page shows how far each file is, waits when the connection is lost, and carries on where it stopped, even after it was closed
- Your own uploads wait when the connection is lost and carry on where they stopped. After the page was closed, choose the same file again and only the rest is sent. The 200 MB limit in Transfers is gone: your plan's limit counts
- Files with programs or macros inside are refused in file requests ([what is checked](docs/33-file-safety.md))
- DonLoft opens faster on a slow phone connection: about 2.5 seconds instead of 6.5 for a signed-in person. A large workspace shows its first files while the rest load
- A site connected to a DonLoft server no longer speaks of samples, simulations or a local workspace. Its guides, release notes and description say what it really does

**Fixed**
- A database restore that fails no longer writes people's data into the log
- "Save a copy" in the example collection saves the file to your workspace
- The "Use less data" setting is readable again
- The sign-in page no longer appears for a moment when a signed-in person opens a page of DonLoft

### 26 December 2026

**Added**
- When a stored file is found damaged and another copy is good, people get the good one. The damaged copy stays until an operator deletes it on the Operations page
- Mark a file or folder as an identity, money or legal document: no links or public pages, access for named people that ends within 30 days, and a list of who opened it
- Departments: folders in a team that only the members you choose can open
- When somebody deletes their AccessLobby account, their DonLoft account can close too, after the same 30 days, and people who left a team lose their review links there without coming back first. Off until DonLoft has its key in AccessLobby
- An app that serves several shops or customers can keep each one's files in separate storage ([guide](docs/31-apps.md#keep-shops-or-customers-apart))

**Changed**
- Somebody who signs in without a name is shown without one; their email address is never used as the name others see
- A new person has 45 minutes, not 10, to confirm their email address and come back signed in

### 24 December 2026

**Added**
- Short videos get a poster and two small clips, sound gets a small voice copy, and PDFs a picture of their first page; usage shows what was made ([119](https://github.com/WB-DevWorld/DonLoft/pull/119))
- Picture sizes have their own addresses: short-lived ones for apps and websites, lasting ones for published photos. Apps can add sizes they made ([103](https://github.com/WB-DevWorld/DonLoft/pull/103))
- Public pages have a title, description and picture text, an owner's choice about search engines and other websites, and view counts. Links and pages have a daily limit, which operators can change ([109](https://github.com/WB-DevWorld/DonLoft/pull/109), [115](https://github.com/WB-DevWorld/DonLoft/pull/115))
- Close your DonLoft account in Settings, with 30 days to change your mind and your files to take along first ([114](https://github.com/WB-DevWorld/DonLoft/pull/114))
- DonLoft reads a sample of the stored files again every day and tells operators about damage
- An email when your account starts closing and when it has closed, once email is switched on
- Share a folder, or always the latest version of a file, to view, download or edit; ask for access; hand over a team member's files when they leave ([107](https://github.com/WB-DevWorld/DonLoft/pull/107))
- Operators can keep files in several storages by rule, move them, and keep second copies ([110](https://github.com/WB-DevWorld/DonLoft/pull/110))
- Files are checked before anyone can open them: real type, disguised programs, archive bombs, and viruses once the scanner is switched on ([108](https://github.com/WB-DevWorld/DonLoft/pull/108))
- An app kit, a file picker, record links and a list of events for other apps ([102](https://github.com/WB-DevWorld/DonLoft/pull/102))
- Limits on earlier versions, days in Trash for each plan, temporary files for apps ([104](https://github.com/WB-DevWorld/DonLoft/pull/104))
- Copy a workspace to your own storage ([101](https://github.com/WB-DevWorld/DonLoft/pull/101))
- Several review links for a file, with passwords, download limits and counts ([100](https://github.com/WB-DevWorld/DonLoft/pull/100))
- Report harmful content; staff can block, suspend and look things up ([98](https://github.com/WB-DevWorld/DonLoft/pull/98), [105](https://github.com/WB-DevWorld/DonLoft/pull/105))
- Files that must be kept as evidence ([99](https://github.com/WB-DevWorld/DonLoft/pull/99))
- Give a file to a connected app ([90](https://github.com/WB-DevWorld/DonLoft/pull/90))
- Team workspaces ([82](https://github.com/WB-DevWorld/DonLoft/pull/82)); real usage, plans, costs and profit ([80](https://github.com/WB-DevWorld/DonLoft/pull/80)); email, off until a provider is set ([83](https://github.com/WB-DevWorld/DonLoft/pull/83))
- "Use less data" in Settings ([106](https://github.com/WB-DevWorld/DonLoft/pull/106))
- This knowledge base

**Changed**
- Lists show a small picture of every photo the server can read, also above 8 MB, and no longer download the whole photo for it
- After a file moves to another storage, its old copy stays 97 days instead of 15, so that an older backup can still find it
- A share or a withdrawal is reported only after the server agrees ([106](https://github.com/WB-DevWorld/DonLoft/pull/106))
- Moving a file to Trash ends its sharing for good; a restored file is private ([83](https://github.com/WB-DevWorld/DonLoft/pull/83))
- Shared files stay out of search engines ([97](https://github.com/WB-DevWorld/DonLoft/pull/97))
- Higher request limits for each address ([93](https://github.com/WB-DevWorld/DonLoft/pull/93))

**Fixed**
- The sign-in button could stay grey without a reason; it now always works, and the page says what is wrong. After a refusal you can use another account ([120](https://github.com/WB-DevWorld/DonLoft/pull/120))
- A file added right after making a folder could land outside it ([107](https://github.com/WB-DevWorld/DonLoft/pull/107))
- Adding several files at once could fail; very large workspaces opened slowly; offline copies in Safari's private windows ([93](https://github.com/WB-DevWorld/DonLoft/pull/93))
- "Make private" left an unused invitation open ([89](https://github.com/WB-DevWorld/DonLoft/pull/89))
- After the loss of the whole database, a restored backup opened again what people had withdrawn and staff had blocked ([125](https://github.com/WB-DevWorld/DonLoft/pull/125))
- Restoring a backup brought back access that had been withdrawn ([91](https://github.com/WB-DevWorld/DonLoft/pull/91))

### 23 December 2026

- Apps can store their files, signed in with AccessLobby ([81](https://github.com/WB-DevWorld/DonLoft/pull/81))
- "Made with AI", credit, licence, description and transcript for a version ([72](https://github.com/WB-DevWorld/DonLoft/pull/72))
- Every shared file is listed, not only 200 ([74](https://github.com/WB-DevWorld/DonLoft/pull/74)); sign-ins end when AccessLobby ends them, and say why one failed ([76](https://github.com/WB-DevWorld/DonLoft/pull/76))
- Files on disk can be moved to a bucket ([75](https://github.com/WB-DevWorld/DonLoft/pull/75)); backups off the server and a rehearsed production kit ([78](https://github.com/WB-DevWorld/DonLoft/pull/78))
- Pages say only what is true on a real server ([79](https://github.com/WB-DevWorld/DonLoft/pull/79))

### 21 and 22 December 2026

- Signed webhooks and their settings page ([48](https://github.com/WB-DevWorld/DonLoft/pull/48), [54](https://github.com/WB-DevWorld/DonLoft/pull/54)); uploads straight to storage, off until set ([49](https://github.com/WB-DevWorld/DonLoft/pull/49))
- Exports hold every version and Trash ([55](https://github.com/WB-DevWorld/DonLoft/pull/55)); a retried upload never counts twice ([60](https://github.com/WB-DevWorld/DonLoft/pull/60)); several copies of the API ([59](https://github.com/WB-DevWorld/DonLoft/pull/59)); logs and metrics ([58](https://github.com/WB-DevWorld/DonLoft/pull/58))
- **Security:** a failed sign-in could show the previous account's file list on that device; deleted files left versions in storage; a content security policy ([41](https://github.com/WB-DevWorld/DonLoft/pull/41))
- Offline copies stay true to their file and account ([53](https://github.com/WB-DevWorld/DonLoft/pull/53)); a link never mixes two versions ([51](https://github.com/WB-DevWorld/DonLoft/pull/51)); backups are restored each week ([46](https://github.com/WB-DevWorld/DonLoft/pull/46))

### 17 December 2026: API 0.4.0

- The server: folders, uploads, versions, Trash, sharing, AccessLobby sign-in, review links, public pages, collections, file requests, comments, activity, photo sizes, limits, nightly backups. The web app runs on it ([8](https://github.com/WB-DevWorld/DonLoft/pull/8) to [40](https://github.com/WB-DevWorld/DonLoft/pull/40))
- Staging

## Previews, 14 to 16 December 2026

0.1.0 to 0.3.3 ran only in the browser. What each added is in [VERSIONS.md](VERSIONS.md).
