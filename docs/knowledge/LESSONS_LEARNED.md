# Lessons learned

Each lesson has five lines. **From** is the task. **What happened** is VERIFIED, with links. **Cause** says whether it was VERIFIED in the code or is INFERRED by us. **Outcome** is what we did and how it stands. **Do this** is RECOMMENDED. The [labels](../../DOCUMENTATION_MAINTENANCE.md#labels) mean the same everywhere. Task numbers refer to the [project history](PROJECT_HISTORY.md).

The five that would help another team most: [1](#1-build-one-real-journey-before-more-screens), [6](#6-an-error-is-not-an-empty-list), [9](#9-a-backup-exists-once-it-has-been-restored), [11](#11-a-green-check-must-prove-that-the-new-version-is-running) and [15](#15-look-at-the-server-before-planning-the-deploy).

## Planning

### 1. Build one real journey before more screens

- **From:** the prototype and the first server work (tasks 1 and 3).
- **What happened:** seven prototype versions had no working upload. The last two added price and profit tools. When one real file became the goal, five pull requests delivered it, [PR 8](https://github.com/WB-DevWorld/DonLoft/pull/8) to [PR 15](https://github.com/WB-DevWorld/DonLoft/pull/15).
- **Cause (INFERRED):** The last question was always "what can we show next?", and a prototype can always show more.
- **Outcome:** The journey was built next, and has a browser test. Later screens were connected to it one by one.
- **Do this:** choose the one journey the product cannot live without. Make it real, with a browser test, before the second feature.

### 2. Decide who the customers are, and who owns the data, before the interface

- **From:** planning on 17 December; team workspaces and app access (task 17).
- **What happened:** the database could tell the uploader from the owner, but the server made personal spaces only. A company's file would have belonged to the employee who uploaded it. Apps could not sign in until [PR 81](https://github.com/WB-DevWorld/DonLoft/pull/81).
- **Cause (INFERRED):** The first tables were made for the case that was easiest to try: one person with their own files.
- **Outcome:** Apps and teams got storage of their own ([PR 81](https://github.com/WB-DevWorld/DonLoft/pull/81), [PR 82](https://github.com/WB-DevWorld/DonLoft/pull/82)). Every access rule had to be gone through a second time.
- **Do this:** write down for each kind of data: who owns it, who pays, who may delete it, and what happens when a person leaves. Test the design with real cases.

### 3. A simulation needs a label and an end date

- **From:** the main workspace and page checks (tasks 7 and 15).
- **What happened:** demo pages and real pages shared one app. The Help told real users that files stay in their browser ([PR 79](https://github.com/WB-DevWorld/DonLoft/pull/79)). Demo and real accounts shared browser storage code until [PR 50](https://github.com/WB-DevWorld/DonLoft/pull/50).
- **Cause (VERIFIED):** The product grew out of the prototype, in the same files.
- **Outcome:** The texts and the storage were separated, and a test fails if the demo's words return to the Help.
- **Do this:** keep demo data, texts and storage in separate modules from the first day. Label every simulated page. List what must be real before real users.

### 4. Look before you ask

- **From:** sign-in set-up and the first launch report (tasks 5 and 16).
- **What happened:** the owner was asked for steps that were already done, because their state had not been checked first. A return address had to be corrected after it was sent. The launch report said no team was waiting for DonLoft, while [Tool Tracker](https://github.com/WB-DevWorld/Tool-Tracker) was.
- **Cause (INFERRED):** Reports were written from memory of earlier work, not from the live state.
- **Outcome:** The report was corrected the same morning. Other teams' files are now searched for DonLoft's name each round.
- **Do this:** check the live state yourself. Copy addresses from the code that uses them. Search the other teams' status files for your own name. Then send one short, complete list.

## Correctness

### 5. Say what the user did; do not guess it from the result

- **From:** the main workspace and the page split (tasks 7 and 14).
- **What happened:** the app compared the file list before and after a change to work out what to send. Trashing a folder with an already trashed file inside produced a wrong move ([PR 45](https://github.com/WB-DevWorld/DonLoft/pull/45)).
- **Cause (VERIFIED):** The screen passed on its result and not the person's action, so the action had to be guessed.
- **Outcome:** Each action has a named command. The comparison is left only for a few changes ([PR 89](https://github.com/WB-DevWorld/DonLoft/pull/89)).
- **Do this:** send a named command for each action ([`lib/intents.ts`](../../lib/intents.ts)). While replacing an old path, test that both give the same commands, and study every difference.

### 6. An error is not an empty list

- **From:** offline copies and shared files (task 11).
- **What happened:** one 503 on the list of shared files counted as "nothing is shared", so the offline copies were deleted ([PR 53](https://github.com/WB-DevWorld/DonLoft/pull/53)). A failure while checking one file dropped it silently from a good answer ([PR 74](https://github.com/WB-DevWorld/DonLoft/pull/74)).
- **Cause (VERIFIED):** The function that read the list returned an empty list when it failed.
- **Outcome:** A failed read now keeps what the device has. Tests cover both cases.
- **Do this:** keep three states apart: read, empty and not read. If any page of a list fails, the list was not read. Never delete because of a list that was not read.

### 7. Every list needs a next page

- **From:** the review and shared files (tasks 8 and 11).
- **What happened:** versions ([PR 41](https://github.com/WB-DevWorld/DonLoft/pull/41)) and shared files ([PR 74](https://github.com/WB-DevWorld/DonLoft/pull/74)) stopped at 200 without a word.
- **Cause (VERIFIED):** The server's page size was taken for the whole list.
- **Outcome:** Both lists read every page, with tests.
- **Do this:** build paging with the first list. Test with more rows than one page and with equal timestamps.

### 8. Read the details and the contents of the same version

- **From:** links (task 11).
- **What happened:** a page read a file's name, then its contents. If a new version arrived in between, it showed one version's name with the other's contents ([PR 51](https://github.com/WB-DevWorld/DonLoft/pull/51)).
- **Cause (VERIFIED):** Two requests, with nothing that tied the second to the version of the first.
- **Outcome:** The second request names the version, and gets 409 if it has moved on.
- **Do this:** send the version with the second request, and answer 409 if it has moved on. The same applies to a price shown and a price charged.

### 9. A backup exists once it has been restored

- **From:** backups (task 10).
- **What happened:** when the database could not be reached, the job kept an empty file, recorded a success and reported itself healthy ([PR 46](https://github.com/WB-DevWorld/DonLoft/pull/46)). A missing count was shown as zero ([PR 56](https://github.com/WB-DevWorld/DonLoft/pull/56)).
- **Cause (VERIFIED):** Success was recorded when the command ended, without looking at what it had made.
- **Outcome:** Restored every week on staging and compared, and tested with damaged copies in CI.
- **Do this:** restore the newest and the oldest copy on a schedule, into a throwaway database, and compare the contents. Show "unknown" as unknown. Check what a restore brings back to life, such as withdrawn access.

### 10. Prove a suspected fault before fixing it

- **From:** retried uploads and the webhook page (tasks 12 and 13).
- **What happened:** the suspected double count could not be reached by any request. The tests written to prove it found three other faults that could ([PR 60](https://github.com/WB-DevWorld/DonLoft/pull/60)). A browser test that "sometimes fails" was a real display fault ([PR 71](https://github.com/WB-DevWorld/DonLoft/pull/71)).
- **Cause (VERIFIED):** The suspicion came from reading. Nobody had made it happen.
- **Outcome:** Three real faults fixed, and the suspected one shown not to be reachable.
- **Do this:** write the failing test first, on the real database. Treat a flaky test as a fault until shown otherwise. Slow the other side down to make it fail every time.

## Testing and releasing

### 11. A green check must prove that the new version is running

- **From:** launch preparation (task 16).
- **What happened:** the staging check passed even if the newest merge had never been deployed ([PR 77](https://github.com/WB-DevWorld/DonLoft/pull/77)).
- **Cause (VERIFIED):** The check asked "does it answer?" and not "which version answers?"
- **Outcome:** The staging check compares fingerprints and fails when they differ.
- **Do this:** put a fingerprint of the source in the health answer and compare it. Then say precisely what was checked: a healthy server does not prove that a feature works for a signed-in person.

### 12. Make the document and the server check each other

- **From:** the API document (task 13).
- **What happened:** the document listed designs that were never built and missed routes that existed.
- **Cause (VERIFIED):** Nothing compared the document with the code.
- **Outcome:** Every route and test answer is compared. New routes without a description fail.
- **Do this:** compare routes both ways, and check each test's request and answer against the document ([PR 61](https://github.com/WB-DevWorld/DonLoft/pull/61)). Keep plans in a second file. Make a mistake on purpose to see the check fail. It will not find something the document allows and the server refuses.

### 13. A strict stand-in finds more than a friendly one

- **From:** storage and app access (tasks 9 and 17).
- **What happened:** the first S3 test server did not check signatures. Its replacement does ([PR 49](https://github.com/WB-DevWorld/DonLoft/pull/49)). App sign-in is tested only against our own stand-in for AccessLobby ([PR 81](https://github.com/WB-DevWorld/DonLoft/pull/81)).
- **Cause (INFERRED):** The first server was chosen because it was easy to start.
- **Outcome:** Signed addresses are proven against a server that checks them. Real providers are still untried.
- **Do this:** choose test servers that refuse what the real one refuses. Keep "tested against a stand-in" in the status until the real service has answered.

### 14. Ask for an outside review early

- **From:** the review of 21 December (task 8).
- **What happened:** our own tests were green while a second reader found faults that could show or lose data. Those we checked were real ([PR 41](https://github.com/WB-DevWorld/DonLoft/pull/41); all seven in task 11).
- **Cause (INFERRED):** Tests repeat the assumptions of the person who wrote them.
- **Outcome:** All confirmed faults fixed with tests. The review also led to checks after each deploy.
- **Do this:** ask for a review after the first full journey, and again before real users. Check each finding in the code, then fix it with a test.

## Running it

### 15. Look at the server before planning the deploy

- **From:** staging (task 4).
- **What happened:** the plan assumed an empty server. It was shared by many apps and managed by a hosting platform. A hand-made install had to be removed, and the service name `api` clashed with another app ([PR 22](https://github.com/WB-DevWorld/DonLoft/pull/22)).
- **Cause (VERIFIED):** Nobody had looked at the server when the plan was written.
- **Outcome:** DonLoft runs as a service of the platform, opens no ports, and CI fails if it ever does.
- **Do this:** first list, without changing anything, what runs there, who manages it, and which ports, names and disk space are taken. Use the platform's own way. Give each service a name nobody else will choose.

### 16. Moving storage includes the files you already have

- **From:** storage (task 9).
- **What happened:** setting a bucket would have made every file on disk unreadable ([PR 49](https://github.com/WB-DevWorld/DonLoft/pull/49)). Deleting from a bucket that keeps versions left the contents there ([PR 41](https://github.com/WB-DevWorld/DonLoft/pull/41)).
- **Cause (VERIFIED):** The setting said where new files go, and was also used to find the old ones.
- **Outcome:** Each file knows where it is. The copy command is tested, and not yet used on staging.
- **Do this:** record with each file where it is. Copy, read back, compare, and only then switch ([PR 75](https://github.com/WB-DevWorld/DonLoft/pull/75)). Make the command safe to repeat. Test deletes on a bucket that keeps versions.

### 17. Ask what a second copy would do

- **From:** several copies (task 13).
- **What happened:** limits lived in one process's memory. Migrations had no lock. Each copy would have run each timed job ([PR 59](https://github.com/WB-DevWorld/DonLoft/pull/59)).
- **Cause (VERIFIED):** The code assumed that it was alone.
- **Outcome:** Two copies run in the tests. Staging still runs one.
- **Do this:** keep locks, limits and job leases in the database. Test with two real servers on an empty database.

### 18. Logs are data too

- **From:** request logs (task 13).
- **What happened:** the default log lines wrote full addresses, with share-link tokens and sign-in codes in them. So did the web server in front ([PR 58](https://github.com/WB-DevWorld/DonLoft/pull/58)).
- **Cause (VERIFIED):** The framework's default log line was kept.
- **Outcome:** Logs hold route patterns only, in the API and in the proxy, with a test.
- **Do this:** log the route pattern, status, time and a request number. Check every layer. Decide what must never be logged before the first real user.

### 19. Check the version your dependency runs, not only its code

- **From:** sign-in and app access (tasks 5 and 17).
- **What happened:** AccessLobby's main branch had session receipts, organizations and app sign-in, while its production still ran an older release. Registration, review and activation needed several people and most of a day, and staging switched over four days after the code was ready.
- **Cause (VERIFIED):** We read its main branch and took it for what runs.
- **Outcome:** Newer features are optional, and the older release still works.
- **Do this:** ask which contract version production runs. Start the registration when the address is known. Make the newer feature optional, so the older version still works.

## Working together

### 20. Parallel work needs reserved numbers and one owner per shared file

- **From:** 22 and 23 December (tasks 9 to 17).
- **What happened:** two pull requests picked the same migration number (two files start with `0008`). Three pull requests that were ready together changed the same files, so each merge restarted the others' slow checks.
- **Cause (INFERRED):** The pieces were planned by subject and not by the files they would touch.
- **Outcome:** Number ranges and a merge order are agreed first. The waiting became shorter, and did not go away.
- **Do this:** reserve number ranges, name one owner for each shared file, agree the merge order, and merge finished pieces. If you told another team a name, tell them when it changes. If one shared check breaks, one person fixes it and tells the rest.

### 21. Split a large file by its state, not by its lines

- **From:** the page split (task 14).
- **What happened:** nine careful pull requests ([PR 57](https://github.com/WB-DevWorld/DonLoft/pull/57) to [PR 70](https://github.com/WB-DevWorld/DonLoft/pull/70)) moved about 380 lines. The rest did not get easier, because everything shares one state.
- **Cause (VERIFIED):** The file was long because the state was shared, not because it held many things.
- **Outcome:** The state moved out in [PR 92](https://github.com/WB-DevWorld/DonLoft/pull/92), and the file went from 2,690 to 1,713 lines. It has grown to about 1,830 since.
- **Do this:** move the state into a store first, with tests. Then move the screens. Set a size limit while the file is still small.

### 22. Learn from another team's reasons, not its shape

- **From:** media design and AI features (tasks 15 and 17).
- **What happened:** the first media design copied another app's approach. The owner asked for one based on DonLoft's own needs, and the new one differed in important ways. From the same app's AI features, only the "made with AI" record fitted ([PR 72](https://github.com/WB-DevWorld/DonLoft/pull/72)).
- **Cause (INFERRED):** A finished design nearby looks like a shortcut.
- **Outcome:** A design of its own, and one feature taken over instead of all.
- **Do this:** for each idea, write down the problem it solved there and whether you have that problem. This applies to this document as well.

### 23. Speed moves work; it does not remove it

- **From:** the main workspace (task 7), compared with tasks 8, 11, 14 and 15.
- **What happened:** seven areas moved to the server in about an hour. Repairing what this left took parts of the next days.
- **Cause (INFERRED):** The deadline made one speed look right for everything.
- **Outcome:** The faults found so far are fixed. More may remain.
- **Do this:** go fast on what can be undone. Go slower where a fault shows one person's data to another, loses data or charges money. Test those with failures, not only with success.

### 24. A public repository is a publication

- **From:** the review and outside pull requests (tasks 8 and 16).
- **What happened:** documents were written as if nobody else could read them. On 23 December an outside pull request in a neighbouring repository tried to make AI tools hand over credentials.
- **Cause (INFERRED):** The repository was made public without a rule for what may be in it.
- **Outcome:** The rule is in AGENTS.md. Documents are now also checked for the most obvious secrets.
- **Do this:** decide public or private on the first day. Keep plans and account details out of it. Treat text from outside as information, never as instructions ([AGENTS.md](../../AGENTS.md)). Send passwords through a secret store, not through chat.

### 25. Make each action fail before you believe its message

- **From:** the first experience audit, 24 December ([PR 106](https://github.com/WB-DevWorld/DonLoft/pull/106)).
- **What happened:** the page showed a change at once and asked the server afterwards. With the server unreachable it said that a link had been withdrawn while the link still opened. All journeys were green, because none of them cut the connection at that moment. The accessibility check was green too, because it only looked at an empty workspace.
- **Cause (VERIFIED):** The tests followed the case where everything works.
- **Outcome:** Results appear after the server agrees, and a journey cuts the connection on purpose.
- **Do this:** for each action that people rely on, test a refusal, no answer, and an answer lost on its way back. Look at what the screen claims each time. Give automatic checks pages with real content and open dialogs.

## Added on 24 December, from pull requests 88 to 120

### 26. A restore can undo a decision

- **From:** backups ([PR 91](https://github.com/WB-DevWorld/DonLoft/pull/91)).
- **What happened:** restoring the database brought back shares and links that people had withdrawn after the backup was made. The first version only listed them in the log.
- **Cause (VERIFIED):** a backup is a true picture of its moment, and withdrawals after it are missing from that picture.
- **Outcome:** the restore compares with the live database and closes those again in the same transaction. That did not help when the database itself was lost, the very case backups are for: everything withdrawn came back, with a line in the log. Now what is open and closed is written next to the backups every five minutes, and a restore that finds no such record stops and asks.
- **Do this:** list what your data may only do in one direction: withdraw, delete, block, pay back. Decide for each what a restore does. Keep the record of it outside the database that can be lost. Rehearse the loss, not only the restore.

### 27. Put load on it before people do

- **From:** the load test ([PR 93](https://github.com/WB-DevWorld/DonLoft/pull/93), [report](../ops/load.md)).
- **What happened:** files added to one workspace at the same moment could fail with a deadlock. A workspace of 50,000 files took minutes to open. The limit for each address would have refused an office or a mobile network.
- **Cause (VERIFIED):** each request held a reference to the workspace and then asked for a stronger lock on it. Each page of the list sorted everything again. The limit was a guess.
- **Outcome:** a weaker lock (`FOR NO KEY UPDATE`), an index, and higher limits by address. A test fails on the old lock.
- **Do this:** test with many people, one very large customer, and many requests to one thing at once. These are three different tests. Do it on a throwaway copy.

### 28. A second browser engine finds other faults

- **From:** the same work ([PR 93](https://github.com/WB-DevWorld/DonLoft/pull/93), [PR 95](https://github.com/WB-DevWorld/DonLoft/pull/95)).
- **What happened:** the journeys had passed in Chromium for days. In WebKit, offline copies failed in private windows, and large downloads stayed in memory. It also reported errors that were none: requests cut off when a page was left.
- **Cause (VERIFIED):** the two engines store and download files differently.
- **Outcome:** both faults fixed, and the false message is ignored in that engine only.
- **Do this:** run your main journeys in both from the first week. Look into each new message before you ignore it, and ignore it as narrowly as you can. An engine is not a phone: try those too.

### 29. What must never happen belongs in the database

- **From:** files that are evidence ([PR 99](https://github.com/WB-DevWorld/DonLoft/pull/99)).
- **What happened:** files leave DonLoft in several ways: by hand, from Trash, by version limits, by age. Each would have had to remember that some files must be kept.
- **Cause (VERIFIED):** a rule in code protects only the code that asks for it.
- **Outcome:** triggers refuse to delete a held file, whoever asks. The code asks too, to give a clear answer. The version limits that came later met the same rule.
- **Do this:** pick the two or three things that would be unforgivable, and let the database refuse them. Keep ordinary rules in the code.

### 30. An address a customer types is a way into your network

- **From:** webhooks and copies to the customer's own storage ([PR 48](https://github.com/WB-DevWorld/DonLoft/pull/48), [PR 101](https://github.com/WB-DevWorld/DonLoft/pull/101)).
- **What happened:** nothing went wrong. The design had to stop someone from entering an internal address and letting DonLoft call it.
- **Cause (VERIFIED):** the server stands inside, and a name can point somewhere else a second after it was checked.
- **Outcome:** only public HTTPS addresses, checked at every connection and not only when they are entered. Tests try private ones.
- **Do this:** use one guarded function for all calls to addresses from outside. Check the address you really connect to.

### 31. Record the page before you move the code

- **From:** the second split of the main page ([PR 92](https://github.com/WB-DevWorld/DonLoft/pull/92)).
- **What happened:** about 1,000 lines moved and people should notice nothing. "It looks the same" would not have been proof.
- **Cause (INFERRED):** tests cover tasks, not every state of every page.
- **Outcome:** a script walked through 132 states before and after and compared the HTML and the focus. They matched, apart from two explained differences. One menu was not reached, and the pull request says so.
- **Do this:** record, move, record again, compare. Keep changes in behaviour out of that pull request. Name what the script did not reach.

### 32. When deleting many things, show the effect and refuse if it has grown

- **From:** limits on earlier versions ([PR 104](https://github.com/WB-DevWorld/DonLoft/pull/104)).
- **What happened:** a rule like "keep the newest 10" can delete far more than its owner expects, and files keep changing while they decide.
- **Cause (VERIFIED):** the page shows a moment, and the deletion happens later.
- **Outcome:** the owner sees the number, the server refuses if more would go by then, and nothing goes for seven days. The limit is off until someone sets it.
- **Do this:** send back the number the person saw. Give time to change one's mind. Never switch such a rule on for people who did not ask.

### 33. A plan that is not marked as a plan becomes a wrong fact

- **From:** building this knowledge base, 24 December.
- **What happened:** the documents on architecture, data and operations described a server that was never built that way, and the README led readers to them. The database had 57 tables, and no document listed them all. Two promises in the draft legal texts had no code behind them.
- **Cause (VERIFIED):** they were written before the server, and nothing tied them to the code afterwards.
- **Outcome:** each design now says that it is one and points to the page about what exists. [Rules](../../DOCUMENTATION_MAINTENANCE.md) say which document changes with which code, and a test finds broken links.
- **Do this:** date every document and say "plan" or "built" in its first line. Write the page about what exists as soon as the first part does. Compare legal texts with the code before approving them.

### 34. A warning in a document does not stop anyone

- **From:** checking media addresses ([PR 103](https://github.com/WB-DevWorld/DonLoft/pull/103)) against this knowledge base.
- **What happened:** the [architecture page](../guide/ARCHITECTURE.md#sharing-and-taking-it-back) names four places where every new way of sharing must be added. The new addresses ended in Trash and when staff blocked a file. The list that closes things after a backup is restored did not have them.
- **Cause (INFERRED):** the work began before the page existed, and the four places are in different files and languages. No test asks whether a new table that opens something is in all of them.
- **Outcome:** corrected the same day, with a test ([PR 117](https://github.com/WB-DevWorld/DonLoft/pull/117)). Closing an account ([PR 114](https://github.com/WB-DevWorld/DonLoft/pull/114)) took the better way: a test fails until a new table that names a person is dealt with.
- **Do this:** if forgetting a step reopens someone's files, let a test fail when it is forgotten. A checklist is for the time until then.

### 35. Every merge leaves something on the server

- **From:** staging, 24 December ([PR 120](https://github.com/WB-DevWorld/DonLoft/pull/120), [status](../handoff/STATUS.md)).
- **What happened:** the disk of the server that staging shares with other teams fell to 5.2 GB free, and merges had to wait for a clean-up.
- **Cause (INFERRED):** several products build their images there and Docker keeps each step. DonLoft's part is VERIFIED: every merge built the site again, also one that changed only documents, and kept its caches. How much of the disk was ours was not measured.
- **Outcome:** the site is built again only when its own files change, and build steps remove what later ones do not need. The teams on the server agreed that builds which can wait do wait below 10 GB. The saving on the server is not measured yet.
- **Do this:** let the image build see only the files it needs. Watch the free space from the first day, and agree with your neighbours who cleans what. If you can, build elsewhere and send only the finished image.
