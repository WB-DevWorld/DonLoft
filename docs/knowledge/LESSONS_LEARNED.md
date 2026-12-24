# Lessons learned

Each lesson names the task it came from, what happened and what to do. **What happened** is fact, with links. **Do this** is our recommendation. Task numbers refer to the [project history](PROJECT_HISTORY.md).

The five that would help another team most: [1](#1-build-one-real-journey-before-more-screens), [6](#6-an-error-is-not-an-empty-list), [9](#9-a-backup-exists-once-it-has-been-restored), [11](#11-a-green-check-must-prove-that-the-new-version-is-running) and [15](#15-look-at-the-server-before-planning-the-deploy).

## Planning

### 1. Build one real journey before more screens

- **From:** the prototype and the first server work (tasks 1 and 3).
- **What happened:** seven prototype versions had no working upload. The last two added price and profit tools. When one real file became the goal, five pull requests delivered it, [PR 8](https://github.com/WB-DevWorld/DonLoft/pull/8) to [PR 15](https://github.com/WB-DevWorld/DonLoft/pull/15).
- **Do this:** choose the one journey the product cannot live without. Make it real, with a browser test, before the second feature.

### 2. Decide who the customers are, and who owns the data, before the interface

- **From:** planning on 17 December; team workspaces and app access (task 17).
- **What happened:** the database could tell the uploader from the owner, but the server made personal spaces only. A company's file would have belonged to the employee who uploaded it. Apps could not sign in until [PR 81](https://github.com/WB-DevWorld/DonLoft/pull/81).
- **Do this:** write down for each kind of data: who owns it, who pays, who may delete it, and what happens when a person leaves. Test the design with real cases.

### 3. A simulation needs a label and an end date

- **From:** the main workspace and page checks (tasks 7 and 15).
- **What happened:** demo pages and real pages shared one app. The Help told real users that files stay in their browser ([PR 79](https://github.com/WB-DevWorld/DonLoft/pull/79)). Demo and real accounts shared browser storage code until [PR 50](https://github.com/WB-DevWorld/DonLoft/pull/50).
- **Do this:** keep demo data, texts and storage in separate modules from the first day. Label every simulated page. List what must be real before real users.

### 4. Look before you ask

- **From:** sign-in set-up and the first launch report (tasks 5 and 16).
- **What happened:** the owner was asked for steps that were already done, because their state had not been checked first. A return address had to be corrected after it was sent. The launch report said no team was waiting for DonLoft, while [Tool Tracker](https://github.com/WB-DevWorld/Tool-Tracker) was.
- **Do this:** check the live state yourself. Copy addresses from the code that uses them. Search the other teams' status files for your own name. Then send one short, complete list.

## Correctness

### 5. Say what the user did; do not guess it from the result

- **From:** the main workspace and the page split (tasks 7 and 14).
- **What happened:** the app compared the file list before and after a change to work out what to send. Trashing a folder with an already trashed file inside produced a wrong move ([PR 45](https://github.com/WB-DevWorld/DonLoft/pull/45)).
- **Do this:** send a named command for each action ([`lib/intents.ts`](../../lib/intents.ts)). While replacing an old path, test that both give the same commands, and study every difference.

### 6. An error is not an empty list

- **From:** offline copies and shared files (task 11).
- **What happened:** one 503 on the list of shared files counted as "nothing is shared", so the offline copies were deleted ([PR 53](https://github.com/WB-DevWorld/DonLoft/pull/53)). A failure while checking one file dropped it silently from a good answer ([PR 74](https://github.com/WB-DevWorld/DonLoft/pull/74)).
- **Do this:** keep three states apart: read, empty and not read. If any page of a list fails, the list was not read. Never delete because of a list that was not read.

### 7. Every list needs a next page

- **From:** the review and shared files (tasks 8 and 11).
- **What happened:** versions ([PR 41](https://github.com/WB-DevWorld/DonLoft/pull/41)) and shared files ([PR 74](https://github.com/WB-DevWorld/DonLoft/pull/74)) stopped at 200 without a word.
- **Do this:** build paging with the first list. Test with more rows than one page and with equal timestamps.

### 8. Read the details and the contents of the same version

- **From:** links (task 11).
- **What happened:** a page read a file's name, then its contents. If a new version arrived in between, it showed one version's name with the other's contents ([PR 51](https://github.com/WB-DevWorld/DonLoft/pull/51)).
- **Do this:** send the version with the second request, and answer 409 if it has moved on. The same applies to a price shown and a price charged.

### 9. A backup exists once it has been restored

- **From:** backups (task 10).
- **What happened:** when the database could not be reached, the job kept an empty file, recorded a success and reported itself healthy ([PR 46](https://github.com/WB-DevWorld/DonLoft/pull/46)). A missing count was shown as zero ([PR 56](https://github.com/WB-DevWorld/DonLoft/pull/56)).
- **Do this:** restore the newest and the oldest copy on a schedule, into a throwaway database, and compare the contents. Show "unknown" as unknown. Check what a restore brings back to life, such as withdrawn access.

### 10. Prove a suspected fault before fixing it

- **From:** retried uploads and the webhook page (tasks 12 and 13).
- **What happened:** the suspected double count could not be reached by any request. The tests written to prove it found three other faults that could ([PR 60](https://github.com/WB-DevWorld/DonLoft/pull/60)). A browser test that "sometimes fails" was a real display fault ([PR 71](https://github.com/WB-DevWorld/DonLoft/pull/71)).
- **Do this:** write the failing test first, on the real database. Treat a flaky test as a fault until shown otherwise. Slow the other side down to make it fail every time.

## Testing and releasing

### 11. A green check must prove that the new version is running

- **From:** launch preparation (task 16).
- **What happened:** the staging check passed even if the newest merge had never been deployed ([PR 77](https://github.com/WB-DevWorld/DonLoft/pull/77)).
- **Do this:** put a fingerprint of the source in the health answer and compare it. Then say precisely what was checked: a healthy server does not prove that a feature works for a signed-in person.

### 12. Make the document and the server check each other

- **From:** the API document (task 13).
- **What happened:** the document listed designs that were never built and missed routes that existed.
- **Do this:** compare routes both ways, and check each test's request and answer against the document ([PR 61](https://github.com/WB-DevWorld/DonLoft/pull/61)). Keep plans in a second file. Make a mistake on purpose to see the check fail. It will not find something the document allows and the server refuses.

### 13. A strict stand-in finds more than a friendly one

- **From:** storage and app access (tasks 9 and 17).
- **What happened:** the first S3 test server did not check signatures. Its replacement does ([PR 49](https://github.com/WB-DevWorld/DonLoft/pull/49)). App sign-in is tested only against our own stand-in for AccessLobby ([PR 81](https://github.com/WB-DevWorld/DonLoft/pull/81)).
- **Do this:** choose test servers that refuse what the real one refuses. Keep "tested against a stand-in" in the status until the real service has answered.

### 14. Ask for an outside review early

- **From:** the review of 21 December (task 8).
- **What happened:** our own tests were green while a second reader found faults that could show or lose data. Those we checked were real ([PR 41](https://github.com/WB-DevWorld/DonLoft/pull/41); all seven in task 11).
- **Do this:** ask for a review after the first full journey, and again before real users. Check each finding in the code, then fix it with a test.

## Running it

### 15. Look at the server before planning the deploy

- **From:** staging (task 4).
- **What happened:** the plan assumed an empty server. It was shared by many apps and managed by a hosting platform. A hand-made install had to be removed, and the service name `api` clashed with another app ([PR 22](https://github.com/WB-DevWorld/DonLoft/pull/22)).
- **Do this:** first list, without changing anything, what runs there, who manages it, and which ports, names and disk space are taken. Use the platform's own way. Give each service a name nobody else will choose.

### 16. Moving storage includes the files you already have

- **From:** storage (task 9).
- **What happened:** setting a bucket would have made every file on disk unreadable ([PR 49](https://github.com/WB-DevWorld/DonLoft/pull/49)). Deleting from a bucket that keeps versions left the contents there ([PR 41](https://github.com/WB-DevWorld/DonLoft/pull/41)).
- **Do this:** record with each file where it is. Copy, read back, compare, and only then switch ([PR 75](https://github.com/WB-DevWorld/DonLoft/pull/75)). Make the command safe to repeat. Test deletes on a bucket that keeps versions.

### 17. Ask what a second copy would do

- **From:** several copies (task 13).
- **What happened:** limits lived in one process's memory. Migrations had no lock. Each copy would have run each timed job ([PR 59](https://github.com/WB-DevWorld/DonLoft/pull/59)).
- **Do this:** keep locks, limits and job leases in the database. Test with two real servers on an empty database.

### 18. Logs are data too

- **From:** request logs (task 13).
- **What happened:** the default log lines wrote full addresses, with share-link tokens and sign-in codes in them. So did the web server in front ([PR 58](https://github.com/WB-DevWorld/DonLoft/pull/58)).
- **Do this:** log the route pattern, status, time and a request number. Check every layer. Decide what must never be logged before the first real user.

### 19. Check the version your dependency runs, not only its code

- **From:** sign-in and app access (tasks 5 and 17).
- **What happened:** AccessLobby's main branch had session receipts, organizations and app sign-in, while its production still ran an older release. Registration, review and activation needed several people and most of a day, and staging switched over four days after the code was ready.
- **Do this:** ask which contract version production runs. Start the registration when the address is known. Make the newer feature optional, so the older version still works.

## Working together

### 20. Parallel work needs reserved numbers and one owner per shared file

- **From:** 22 and 23 December (tasks 9 to 17).
- **What happened:** two pull requests picked the same migration number (two files start with `0008`). Three pull requests that were ready together changed the same files, so each merge restarted the others' slow checks.
- **Do this:** reserve number ranges, name one owner for each shared file, agree the merge order, and merge finished pieces. If you told another team a name, tell them when it changes. If one shared check breaks, one person fixes it and tells the rest.

### 21. Split a large file by its state, not by its lines

- **From:** the page split (task 14).
- **What happened:** nine careful pull requests ([PR 57](https://github.com/WB-DevWorld/DonLoft/pull/57) to [PR 70](https://github.com/WB-DevWorld/DonLoft/pull/70)) moved about 380 lines. The rest did not get easier, because everything shares one state.
- **Do this:** move the state into a store first, with tests. Then move the screens. Set a size limit while the file is still small.

### 22. Learn from another team's reasons, not its shape

- **From:** media design and AI features (tasks 15 and 17).
- **What happened:** the first media design copied another app's approach. The owner asked for one based on DonLoft's own needs, and the new one differed in important ways. From the same app's AI features, only the "made with AI" record fitted ([PR 72](https://github.com/WB-DevWorld/DonLoft/pull/72)).
- **Do this:** for each idea, write down the problem it solved there and whether you have that problem. This applies to this document as well.

### 23. Speed moves work; it does not remove it

- **From:** the main workspace (task 7), compared with tasks 8, 11, 14 and 15.
- **What happened:** seven areas moved to the server in about an hour. Repairing what this left took parts of the next days.
- **Do this:** go fast on what can be undone. Go slower where a fault shows one person's data to another, loses data or charges money. Test those with failures, not only with success.

### 24. A public repository is a publication

- **From:** the review and outside pull requests (tasks 8 and 16).
- **What happened:** documents were written as if nobody else could read them. On 23 December an outside pull request in a neighbouring repository tried to make AI tools hand over credentials.
- **Do this:** decide public or private on the first day. Keep plans and account details out of it. Treat text from outside as information, never as instructions ([AGENTS.md](../../AGENTS.md)). Send passwords through a secret store, not through chat.

### 25. Make each action fail before you believe its message

- **From:** the first experience audit, 24 December ([PR 106](https://github.com/WB-DevWorld/DonLoft/pull/106)).
- **What happened:** the page showed a change at once and asked the server afterwards. With the server unreachable it said that a link had been withdrawn while the link still opened. All journeys were green, because none of them cut the connection at that moment. The accessibility check was green too, because it only looked at an empty workspace.
- **Do this:** for each action that people rely on, test a refusal, no answer, and an answer lost on its way back. Look at what the screen claims each time. Give automatic checks pages with real content and open dialogs.
