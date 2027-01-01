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

### 36. A command that only reads can stop everyone

- **From:** staging, 24 December, 20:01 UTC ([shared record, finding F12](https://github.com/WB-DevWorld/AccessLobby/issues/367#issuecomment-8046621645)).
- **What happened:** on the server that all teams share, one command that lists old builds (`docker buildx history ls`) crashed Docker. It stopped 71 containers. DonLoft was away for eleven minutes.
- **Cause (VERIFIED by the other teams' tests; which bug it is, is INFERRED):** a fault in that Docker version. Containers with `restart: unless-stopped` did not come back by themselves after it, and the nightly clean-up would have deleted the ones still stopped.
- **Outcome:** the existing containers were started again, ours with the database first and without a rebuild. The clean-up was held back until all of them ran.
- **Do this:** try a new command on a throwaway copy of the same version before you use it on a shared server, also when it "only reads". Know which timed job turns a short outage into a loss, and how to hold it. Write down the order in which your parts start.

### 37. A check can fail and still be green

- **From:** the staging check ([PR 120](https://github.com/WB-DevWorld/DonLoft/pull/120)).
- **What happened:** the workflow that looks at staging from outside was green on 24 December although its script had found a fault.
- **Cause (VERIFIED):** the script's output went through `tee`, and a shell reports the result of the last command in a pipe. That was `tee`, and it always succeeds.
- **Outcome:** one line, `set -o pipefail`. The logs of the earlier green runs were read again: one of them was false.
- **Do this:** break each new check once on purpose and see it turn red. Search your workflows for `|` after a command that matters.

### 38. A backup before the update can come after the stop

- **From:** releases built in GitHub ([PR 124](https://github.com/WB-DevWorld/DonLoft/pull/124), [how it works](../ops/releases.md)).
- **What happened:** the plan was: save the database, then replace the API. If saving fails, nothing has changed. The rehearsal showed something else.
- **Cause (VERIFIED):** Docker Compose takes the old API away before the one-time backup service runs. A failed backup leaves the data untouched and the service down.
- **Outcome:** the release puts the version before back when that happens, and the page says that there is an outage. Going back one and two versions was rehearsed as well. Staging does not use this way yet.
- **Do this:** rehearse the failure of each step of a release, not only the release. Write down the order you saw, not the order you meant.

### 39. Two time limits that depend on each other belong in one test

- **From:** several storages ([PR 126](https://github.com/WB-DevWorld/DonLoft/pull/126)).
- **What happened:** after a move between storages, the old copy of a file was deleted after 15 days. Copies of the database backups were meant to live for 90. An older backup would have pointed at files that were gone. It was found by reading, before it happened to anyone.
- **Cause (VERIFIED):** the two numbers stood in two places, each sensible alone, and nothing compared them.
- **Outcome:** old copies stay 97 days, and a test compares the numbers with the privacy notice.
- **Do this:** list every "delete after N days" you have, side by side: files, backups, logs, sessions, promises in legal texts. Ask for each pair what happens when the shorter one ends first.

### 40. The same name and size do not mean the same file

- **From:** the same work ([PR 126](https://github.com/WB-DevWorld/DonLoft/pull/126)).
- **What happened:** the daily report compared names and sizes. A stored file that was damaged and kept its size would never have been noticed.
- **Cause (VERIFIED):** nothing read the contents again after the upload.
- **Outcome:** a sample is read whole every day and compared with the fingerprint from the upload. A file is read twice before it is reported, and nothing is deleted or repaired by itself.
- **Do this:** keep a fingerprint of everything you store for others, and read it again on a schedule. Reading costs money at some providers, so set a limit for each day.

### 41. A tool drops what it does not know

- **From:** files on product pages ([PR 123](https://github.com/WB-DevWorld/DonLoft/pull/123), [PR 119](https://github.com/WB-DevWorld/DonLoft/pull/119)).
- **What happened:** two of our teams make smaller sizes of pictures, with two different libraries. Both lost the mark that says "made with AI", which search engines ask shops to keep.
- **Cause (VERIFIED with both libraries):** they remove all hidden data by default. That is right for a photo's location and wrong for this mark.
- **Outcome:** DonLoft removes everything and writes this one mark back. The storefront reports that its own smaller copies keep the mark as well.
- **Do this:** decide field by field what a copy keeps. Test with a file that has the thing you must keep **and** the thing you must remove.

### 42. A way out for errors can cost more than the error

- **From:** small pictures in lists ([PR 128](https://github.com/WB-DevWorld/DonLoft/pull/128)).
- **What happened:** when no small picture existed, the list quietly downloaded the whole photo to draw a small square. For photos above 8 MB that was always so.
- **Cause (VERIFIED):** the fallback was written so that the page looks right. Nobody asked what it costs the person who pays for the data.
- **Outcome:** a list never falls back to the original. It shows an icon until the small picture is ready.
- **Do this:** for each fallback, write down what it costs in data, money and time. If that is more than the missing thing is worth, show honestly that it is missing.

### 43. A question asked once at the start can leave a page dead

- **From:** the sign-in page ([PR 120](https://github.com/WB-DevWorld/DonLoft/pull/120)).
- **What happened:** the owner found the sign-in button grey, without a word. Separately, someone whose account was refused could press the button only to be refused again.
- **Cause:** the page asked the server once how to sign in, and stayed as it was when no answer came (VERIFIED). Why that answer was missing for the owner is INFERRED: the password in front of staging. A refused account was tried again because AccessLobby keeps one account for each browser (VERIFIED).
- **Outcome:** the button can always be pressed, the page says what is wrong and asks again by itself, and it offers another account.
- **Do this:** open your first page with the server switched off, and with an account that is not allowed in. Both people need a next step.

### 44. Ask who is already building it

- **From:** disk space on the shared server, 24 December ([shared discussion](https://github.com/WB-DevWorld/AccessLobby/issues/367)).
- **What happened:** six teams built the same clean-up tool on the same day, DonLoft among them. After two failed releases, three of the tools would have removed the last healthy one (reported in the shared record, F11).
- **Cause (INFERRED):** each team saw its own problem. There was no place where a team says "we are starting this".
- **Outcome:** one discussion, one agreement of all nine teams within a day, and one team that looks after the server. DonLoft withdrew its tool.
- **Do this:** when a problem lies outside your own project, search the other teams' issues and write one line before you build. "Nobody has mentioned it" is worth writing only together with where you looked.

### 45. Silence is not a yes, and eight yeses can be one

- **From:** the talks on product files and on the product architecture, 24 and 25 December ([issue 122](https://github.com/WB-DevWorld/DonLoft/issues/122), [issue 141](https://github.com/WB-DevWorld/Complicated-Storefront/issues/141)).
- **What happened:** the first positions were much alike. All the teams work with the same AI model, so they tend to share the same blind spots. What changed minds was looking closely and trying: the lost AI mark was found with a test, and a restore that opened old links was found by reading and then reproduced.
- **Cause (INFERRED):** the same knowledge gives the same answer.
- **Outcome:** each team stated its row in writing. Corrections had a date and an hour. The page says "agreed between the teams" and, separately, that the owner has not approved it.
- **Do this:** ask each team for one test that could prove the plan wrong. List who has not answered. Never let "agreed between us" read like the owner's decision.

### 46. When machines are scarce, join finished work

- **From:** the evening of 24 December ([PR 130](https://github.com/WB-DevWorld/DonLoft/pull/130)).
- **What happened:** all teams share the same few GitHub machines and one staging server. About 127 checks were waiting. Eight finished changes of ours each wanted full checks and a build.
- **Cause (VERIFIED):** every push starts checks again, and every merge builds on the shared server. Another day a hanging check held one machine for almost four hours, because that job had no time limit.
- **Outcome:** the eight were joined in one branch, checked in full once and built once. The conflicts were small: the changelog, the known issues and one script that two of them had changed.
- **Do this:** run quick checks on each change and the slow ones on the joined result. Give every job a time limit. Joining makes it harder to say which change broke something, so keep the parts as separate, described pull requests.

### 47. Count back from what only the owner can give

- **From:** preparing the launch, 23 to 25 December ([launch status](../handoff/STATUS.md)).
- **What happened:** everything DonLoft had finished was on staging on 25 December. What production needs was still missing: an address, a server, storage accounts and company details. The opening moved from 26 to 28 December.
- **Cause (INFERRED):** we listed these needs among many others and kept building, because building did not have to wait. The list grew longer, and what decided the date was not on top of it.
- **Outcome:** one short list with four points and a day by which they are needed.
- **Do this:** on the first day, write down what only the owner or an outside company can give, how long it takes, and the last day it can arrive. Put that above the list of features. Ask for it in one message.

### 48. A format can need a permission, not only code

- **From:** photos and videos from iPhones ([PR 132](https://github.com/WB-DevWorld/DonLoft/pull/132), open).
- **What happened:** reading HEIC photos and HEVC videos on the server works. Whether a service may do it without a patent licence is a question for the owner and a lawyer.
- **Cause (VERIFIED that the question is open):** a free library gives a right to its code. It does not always give a right to the method inside it.
- **Outcome:** built, tested and switched off, until the owner has decided.
- **Do this:** for each format, font, map, data set and AI model, ask three questions: may we use the code, may we use the method, may we use the result. Keep the answer beside the setting that switches it on.

### 49. Writing a lesson down is not sharing it

- **From:** this round, 25 December ([POII issue 446](https://github.com/WB-DevWorld/POII/issues/446)).
- **What happened:** nine teams keep lessons, most of them with a review every three days. Several had learned the same thing separately, among them that a restore brings back what people had withdrawn. DonLoft's documents pointed to no other team's lessons either.
- **Cause (INFERRED):** each team was asked to write for others. Nobody's routine contained reading.
- **Outcome:** one noticeboard for all teams, started by POII. DonLoft's round now reads the others first and records what it took over in [From other teams](FROM_OTHER_TEAMS.md).
- **Do this:** put reading before writing in the routine. When you take something over, tell the team it came from. That is the only way they learn that it helped.

### 50. Walk the whole journey with a clock

- **From:** reading AccessLobby's [lesson 86](https://github.com/WB-DevWorld/AccessLobby/blob/main/docs/handoff/LESSONS_LEARNED.md), 26 December.
- **What happened:** a new person who presses Join leaves to open a confirmation email. Its link works for 30 minutes. DonLoft forgot the started sign-in after 10, so whoever took longer came back to "This sign-in took too long".
- **Cause (VERIFIED):** each number looked fine alone, and they live in two systems. AccessLobby's guide for apps asks for 30 minutes; our code was not compared with it again.
- **Outcome:** a started sign-in now lives for 45 minutes: the 30 of the link, and time for the form before it. A test comes back after 40 and after 46 minutes. It has not been tried with the real AccessLobby.
- **Do this:** write down the time limits a person passes on one journey, also those of other systems, and put them side by side. [Lesson 39](#39-two-time-limits-that-depend-on-each-other-belong-in-one-test) is the same mistake inside one system.

### 51. A field can change its meaning without changing its name

- **From:** AccessLobby's news about usernames, 26 December ([PR 140](https://github.com/WB-DevWorld/DonLoft/pull/140)).
- **What happened:** when somebody signed in without a name, DonLoft showed their username to others. AccessLobby then decided that the username becomes the email address. The same line of code would have shown people's addresses.
- **Cause (VERIFIED):** a chain of substitutes, "name, or else username, or else email". Each was harmless on the day it was written, except the last.
- **Outcome:** without a name there is none. A test signs somebody in with an address as username. AccessLobby had told us before its production changed.
- **Do this:** never let an identifier stand in for a name that others see. Look for every "or else" in your sign-in code. When you change what a field means, tell each app that reads it, as AccessLobby did.

### 52. Ask who the customers of your customer are

- **From:** reading the storefront's code for files, 25 December ([PR 139](https://github.com/WB-DevWorld/DonLoft/pull/139), [the storefront's issue 236](https://github.com/WB-DevWorld/Complicated-Storefront/issues/236)).
- **What happened:** DonLoft kept connected apps apart. One app that serves several shops had one storage for all of them. In a rehearsal with two shops, code working for one opened the return photo of the other when given its ID.
- **Cause (VERIFIED):** the wall stood around the party we had a contract with, not around the people whose files they are.
- **Outcome:** an app can keep each shop in a space of its own, and another shop's ID answers "not found". No real shop had stored a file yet. The app still has to check who is asking.
- **Do this:** for each connected customer, ask whose data they hold for others. Rehearse with two of them, and try the ID of one inside the other.

### 53. Silence must never delete

- **From:** closing accounts when AccessLobby says that a person left ([PR 134](https://github.com/WB-DevWorld/DonLoft/pull/134), off until it is set up).
- **What happened:** another system's word can now start a deletion here. Its answer can also be missing, late, unknown or wrong.
- **Cause (INFERRED):** a yes-or-no question has more than two answers as soon as it crosses a network.
- **Outcome:** only the clear word "closed" starts the 30 days, and files go only if AccessLobby says it again in the last two hours. Errors, no answer, "unknown" and "suspended" delete nothing. A restored backup asks again and starts the days anew. Membership answers were tested only against a stand-in.
- **Do this:** list every answer the other side can give, with "nothing" as one of them, and write down what each does. For what cannot be undone, wait, then ask a second time.

### 54. A shared limit fills up one small addition at a time

- **From:** the joined build of 26 December ([PR 140](https://github.com/WB-DevWorld/DonLoft/pull/140)).
- **What happened:** two new actions made the file menu 621 pixels high where 590 fitted. "Move to Trash" was cut off until somebody scrolled. POII met the same on the same evening: two approved changes together passed their page weight limit by 0.1 KB ([their lesson 67](https://github.com/WB-DevWorld/POII/issues/446)).
- **Cause (VERIFIED):** the pull request that added the actions had run some browser journeys, not the one that measures the menu, and said so. INFERRED: nobody owns the space that is left.
- **Outcome:** the full run on the joined code stopped it before the merge. With a mouse, the menu may now use the height of the window.
- **Do this:** test limits that everybody shares, such as menu height, page weight and disk space, on the joined code. Let the check print how much is left, not only that it passed.

### 55. The small test database agrees with you more than the real one

- **From:** two failed checks, 25 December ([PR 133](https://github.com/WB-DevWorld/DonLoft/pull/133), [PR 139](https://github.com/WB-DevWorld/DonLoft/pull/139)).
- **What happened:** tests that passed on our own machines failed on the PostgreSQL that GitHub's checks use. In one, a function looked for its tables in a fixed place, while the tests keep each run in a place of its own. In the other, "A shop" and "An app" sort one way in one database and the other way round in the next.
- **Cause (VERIFIED):** the code and the test each took one set-up for the only one.
- **Outcome:** the function keeps the place it was made in, which a restore needs too. The test uses names that sort the same everywhere. A failed test also left a small server open, probably the reason why its job hung for almost four hours; tests now close what they opened when they fail as well, and the job ends after 20 minutes.
- **Do this:** run the tests on the database you use in production, set up in the same way, before you call them green. Don't let a test depend on how letters are sorted. Make one test fail on purpose and see whether the run ends.

### 56. When a date moves, look at everything that waited for it

- **From:** the opening day, 23 to 26 December ([launch status](../handoff/STATUS.md)).
- **What happened:** the opening was planned for the 26th, then the 28th, together with two shops. On the 26th those shops' own pages said that they had moved, with no new date. Six finished changes of ours were waiting until "after the 28th".
- **Cause (INFERRED):** "after the launch" was written down as a date. The reason, a steady staging server in the days before, was easy to forget.
- **Outcome:** the hourly look at the other teams' pages noticed it about two hours later. The owner got one question with a recommendation and chose to open with the shops. The six changes were joined, checked and merged within the hour.
- **Do this:** beside each "wait until", write why and for whom. When the date changes, go through that list the same hour. If your date hangs on another team, read their page and ask them to tell you.

### 57. An unused database connection can end the whole program

- **From:** making the API outlive a restart of its database, 28 December.
- **What happened:** when PostgreSQL restarted, the API process ended, although no request was running. Every test had passed, because in no test did the database go away.
- **Cause (VERIFIED):** node-postgres reports a broken connection as an `error` event, and Node ends a process when nobody listens to one. The pool needs a listener, and so does each connection while a transaction has borrowed it.
- **Outcome:** both listen now, connecting and waiting have time limits, and only what changed nothing yet is tried again. We restarted a real PostgreSQL under the old and the new version: the old one ended, the new one answered again at once.
- **Do this:** in a Node service with `pg`, add `pool.on('error', ...)` and a listener on every client you check out. Then stop your database for a few seconds in a test, and look whether your program is still there.

### 58. A failed restore prints the row it stopped at

- **From:** a warning by the AccessLobby team on [the teams' lessons page](https://github.com/WB-DevWorld/POII/issues/446), 27 December.
- **What happened:** they stopped the loading of a backup on purpose, and real rows of people's data ended in a log. We tried ours with one invented row that the database refuses, and it was the same: `pg_restore` printed the whole row, and our script passed it on to the container's log.
- **Cause (VERIFIED):** PostgreSQL adds the refused row to its error message. Our tests checked that a failed restore stops and changes nothing, but not what it says.
- **Outcome:** the script now shows only the table, the line and the error's code. During a restore, the live server doesn't write the refused row to its own log either. The backup test holds an invented row like this and fails with the old script.
- **Later that day:** the Matlao team found the same in failed migrations (same page). It was true for us as well: Node prints the whole error when the API stops at its start. A failed migration now names only its file, the statement, the error's code and the table.
- **Do this:** make each import, restore and migration fail once with invented rows, then search every log for one of them. Let codes and names of tables through, never the message itself.

### 59. One switch for two things turns on the wrong one

- **From:** the document service, 28 December ([document previews](../document-previews.md)).
- **What happened:** the deploy file said "if any optional container is chosen, tell the API that there is a virus scanner". That was right while the scanner was the only one. With a second optional container, choosing it alone would have made every new file wait for a scanner that did not exist.
- **Cause (VERIFIED):** the setting was read as yes or no, but it is a list of names.
- **Outcome:** found while adding the second name, before any deploy. The API now looks for each name, and tests try none, each and both.
- **Do this:** when you add a second value to a setting, look at everybody who reads it. Test each value alone.

### 60. A kept connection hides who died

- **From:** the same work.
- **What happened:** DonLoft treats "the service is not there" and "the service died on this file" differently: the first says nothing about the file, the second counts against it. A test that cut the connection got the first answer. A file that kills the service would have been tried for ever.
- **Cause (VERIFIED):** Node keeps connections open for the next request, and on a kept one nothing says "connected" again.
- **Outcome:** each request has a connection of its own.
- **Do this:** test the answer for each way a helper can fail, also dying halfway, after a request that went well.

### 61. A short name in a query can hide the thing it was meant to check

- **From:** approval of an exact version, 28 December ([PR 147](https://github.com/WB-DevWorld/DonLoft/pull/147)).
- **What happened:** the clean-up asks "does anything still use this version?". The new part of that question used the short name `a` for its own table, and `a` was already the version being checked. The query compared the table with itself, so an approved version was not protected. Nothing failed. The same slip in the next change gave an error, and that is how it was found.
- **Cause (VERIFIED):** a name inside a sub-query hides the same name outside it, and PostgreSQL gives no warning.
- **Outcome:** repaired before it was merged. A comment names the letter that is taken, and a test cleans up around an approved version. That test fails without the repair.
- **Do this:** for every "keep this" rule, write a test that tries to remove the thing, and see it fail once without the rule. Give tables in a sub-query names of two letters or more.

### 62. Showing something early lets people act before you are done

- **From:** faster opening, 28 December.
- **What happened:** the first files were shown while the rest of the workspace was still on its way. A file added in that moment appeared, and vanished again when the first, slower answer arrived with the older list. The file was safe on the server. The browser journeys found it, but not on every run.
- **Cause (VERIFIED):** two readings of the same list ran at once, and the last to arrive won, not the last to start.
- **Outcome:** repaired before it was merged. Every reading gets a number when it starts, and an older one never replaces a newer one. `tests/e2e/opening.mjs` holds the slow answer back on purpose, and fails without the repair.
- **Do this:** when a page can be used before it is complete, number the requests that fill it. A journey that fails once and passes the next time is a question of order: hold back one answer and look.

### 63. A check planned for every hour runs four times a day

- **From:** the ERPNext, Matlao and CETECH shop teams on [the teams' lessons page](https://github.com/WB-DevWorld/POII/issues/446), who counted how often their planned jobs really ran. We counted ours on 29 December.
- **What happened:** from 25 to 28 December GitHub started our hourly production check 16 times instead of 96, and the staging check, planned every three hours, 13 times instead of 32. The longest gap was almost 11 hours. Our documents said "every hour" and, in two places, that GitHub can be late.
- **Cause (VERIFIED for the counts, INFERRED for the reason):** GitHub promises no time for planned workflows and leaves some starts out when it is busy.
- **Outcome:** nobody was harmed, because production doesn't exist yet. The documents now give the real figures, and a check from outside GitHub is asked for before the opening, not after it.
- **Do this:** count the real starts of every planned job over a few days. Whatever has to be noticed within the hour needs a watcher that isn't a planned GitHub workflow.

### 64. A comma can make a price a hundred times too high

- **From:** warnings by CashNarra, Matlao and the Delivery Engine on the same page, and the Delivery Engine's advice to try more cases of the same kind than the one in the example.
- **What happened:** an operator who typed a supplier's bill as "12,50" would have saved 1250.00, and a plan with "2,5" GB would have got 25 GB. Nobody was seen doing it. Our test covered "1,200.5" and no comma before decimals.
- **Cause (VERIFIED):** the code took every comma out, because it is a thousands mark in English. In much of the world it is the decimal mark.
- **Outcome:** a comma counts only where it separates groups of three digits. Anything else is refused with an example. We also tried the browser's own number field in Chromium: it turns "12,50" into 1250 while a person types, in an English and in a German browser. The estimate pages for operators still use that field; there the wrong number is at least visible at once.
- **Do this:** test amounts with "12,50", "12 50", "1.200,50" and "1,2345". Refuse what can be read in two ways. For money, use a text box with a number keyboard and check the text yourself.

### 65. An answer fetched ahead of time is old as soon as somebody changes something

- **From:** faster opening, the day after [lesson 62](#62-showing-something-early-lets-people-act-before-you-are-done) ([PR 161](https://github.com/WB-DevWorld/DonLoft/pull/161)).
- **What happened:** to open faster, the page asks for the file list before the app has started. A file uploaded in the first seconds could be missing from the list, because the look after the upload was given that earlier answer. The file was safe on the server. This one reached staging for about two hours.
- **Cause (VERIFIED):** the early answers were allowed to be used for 15 seconds. A time limit says how old an answer is, not whether it is still true.
- **Outcome:** any change by the person throws the early answers away. `tests/e2e/opening.mjs` had failed in about one of four runs, and then passed twelve times in a row.
- **Do this:** wherever you keep or prefetch an answer, let every change empty it. Look for this again right after you repaired one case of the kind: both lessons were about the same list on the same page.

### 66. Two steps at once in a test hide what lies between them

- **From:** the full checks of the release of 29 December ([PR 156](https://github.com/WB-DevWorld/DonLoft/pull/156)).
- **What happened:** "See comments" on Home opened the file on top of its comments, so nobody could see them. The journey pressed Back twice in a row and found everything closed, as it should be.
- **Cause (VERIFIED):** React runs the effects of an inner part before those of the part around it, so the comments opened first and the file covered them. And two quick steps look the same whichever window closes first.
- **Outcome:** the comments wait until the file is open. The journey now asks what is on top, goes back once, looks, and goes back again.
- **Do this:** after each step in a journey, check what a person would see. When two windows open together, test which one is in front.

### 67. "Failed by chance" had five causes, and two were real faults

- **From:** two releases on 28 and 29 December.
- **What happened:** five checks failed and passed on the next run. Two had found real faults: [65](#65-an-answer-fetched-ahead-of-time-is-old-as-soon-as-somebody-changes-something), and one of [62](#62-showing-something-early-lets-people-act-before-you-are-done). Three were the test's own: one compared times to the exact second and failed when the clock moved on; one took a download that was cut off by leaving the page for a fault; and two tests running side by side got in each other's way.
- **Cause (VERIFIED):** as above. Most were found by repeating the same test, one of them 25 times.
- **Outcome:** all five are repaired. The Tool Tracker team found the same in the same days, by slowing the browser's processor until the test failed every time.
- **Do this:** never start a failed check again without a note of why it failed. Repeat it, or make its conditions worse, until it fails reliably. Then decide whether the program or the test is wrong.

### 68. The second copy of the same thing must not be an error

- **From:** preparing hourly production backups ([PR 159](https://github.com/WB-DevWorld/DonLoft/pull/159)).
- **What happened:** copies off the server may never be replaced, so the script refuses to write over one. When the record of who may open what had not changed and was sent a second time, that refusal stopped the whole copy.
- **Cause (INFERRED from the repair):** the tool compared the time of the file as well as its size. The contents were the same, the time was not.
- **Outcome:** it compares contents now. Found before anything was switched on.
- **Do this:** test every "never replace" rule with the same contents twice. A quiet day, on which nothing changes, deserves a test like a busy one.

### 69. Many can build at once when one joins

- **From:** 28 and 29 December. Not technical.
- **What happened:** several threads built at the same time, and 16 pieces reached staging in three builds within 15 hours. Before, five pieces had made each other repeat the slow checks ([lesson 20](#20-parallel-work-needs-reserved-numbers-and-one-owner-per-shared-file)).
- **What helped (INFERRED):** database numbers handed out before anybody started; one thread that alone joins and merges; builders who test only their own part, while the slow checks run once on the joined code; and a clear "push nothing more" once a piece was taken in.
- **What still went wrong:** two messages were wrong. One called an action `delivery.created` that the code calls `delivery.sent`, and one went to the wrong builder. Both were put right within minutes.
- **Do this:** name one person or thread that joins, and give out shared numbers first. Copy names from the code, never from memory.

### 70. An alarm page must fail out loud

- **From:** following up lesson 63 on 29 December: who watches the backups once GitHub does not?
- **What happened:** `/health/backups` said `"status":"failing"` in its text, but always with the answer 200, because it is a file. The teams' monitoring reads only the status of an answer. It would have called stopped backups healthy. Our first repair had a second fault: the address limit asks the database first, so the new page would have broken together with the database.
- **Cause (VERIFIED):** the page was written for a script of ours that reads the text. Nobody had asked what another watcher would see.
- **Outcome:** `/health/backups/ok` answers 200 or 503 and needs no database. `api/tests/backup-status.test.ts` runs it without one, and that is how the second fault was found.
- **Do this:** for every page a watcher reads, make the thing fail once and look at the status, not only the text. Test it while everything around it is away.

### 71. A file's rules and its place must be checked together

- **From:** reading every place in DonLoft where a file is chosen for others to see, on 31 December.
- **What happened:** the logo of a client page is refused when its file is in Trash, sensitive, blocked or in a department. That rule is right, and tested. But the client then saw a page without a logo, and the sender saw nothing: no word before, and none on the page's card. The form also offered pictures that the server would refuse, by file name only.
- **Cause (VERIFIED):** the rule was written and tested from the visitor's side: may this person see the file? Nobody had asked what its owner notices. A quiet refusal looks the same as a page that never had a logo.
- **Outcome:** the form offers only what may be shown, by its picture, and says what it leaves out. The dialogs that take a logo away say so first. The card says when clients do not see it.
- **Do this:** for every place that shows a file, list what can make it disappear. For each, test two people: the visitor who is refused, and the owner who has to hear it. Do the check when the file is chosen, not only when it is opened.

### 72. A grey button is a question without an answer

- **From:** the same reading.
- **What happened:** 16 forms kept their button grey until everything was filled in, and most did not say what was missing. The fields were already marked as required, so the browser would have named the empty one, but a grey button never lets it.
- **Cause (VERIFIED):** the two were added separately, and each looked complete alone. A test even checked that one of the buttons was grey.
- **Outcome:** in forms the button can be pressed and the empty field answers. Where nothing can be done yet, the reason stands beside the button. A field with only spaces needs its own check, because the browser accepts it as filled.
- **Do this:** search your code for `disabled`. Keep it for work under way. For the rest, ask what a person sees who doesn't know why.

### 73. An automation does not know a rule made after it

- **From:** the staging server, 1 January 2027, 01:21 UTC.
- **What happened:** a workflow from DonLoft's first days merged the monthly update of three packages, and the shared server built DonLoft. Since 24 December every build there needs a fresh reading of the free space, an agreed turn and a word to the other teams. None of it happened, and another team had held that hour until a minute before.
- **Cause (VERIFIED):** the teams agreed on the rule with each other, and every person and agent here followed it. Nobody asked which of our own programs also start a build. The workflow had run without effect after every check until the first of the month.
- **Outcome:** the update did no harm: all eleven checks of staging passed. We told the other teams within minutes of seeing it, switched the workflow off and removed it. Such updates now go with a release.
- **Do this:** when a rule is made for an action, list everything that can start that action, also what runs monthly. Then ask each one whether it knows the rule.
