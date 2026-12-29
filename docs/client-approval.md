# Client approval

**What exists, 28 December 2026 (VERIFIED by the tests below).** A client opens a review link and approves the file, or says what should change. A [link with several files](35-deliveries.md) can ask the same about all of them at once. They need no account.

Server: `api/src/routes/answers.ts`, `api/src/answers.ts`, migrations 0080 and 0081. Pages: `components/LinkAnswer.tsx`. Tests: `api/tests/answers.test.ts`, `api/tests/receipts-sent.test.ts`, `tests/e2e/client-approval.mjs`, `tests/e2e/receipts.mjs`.

## Rules

- The owner turns it on for each review link ("Ask for approval"). Other links and public pages take no answers.
- **An answer is about one version.** The page sends the version it showed. If the link has moved on to a newer one, the answer is refused (409 `version_changed`) and the page shows the new version. The version's SHA-256 is kept with the answer.
- With several files, the page sends every version it showed. If a file was taken out meanwhile, the answer is refused (409 `files_changed`). The answer keeps its own list of files, so it stays true when one is taken out later.
- An answer is never edited. A changed mind is another answer next to the first.
- Asking for changes needs words. A name is always needed.
- **The name is what the visitor typed. DonLoft did not check it.** Pages must never say who a person "is" from an answer, or call it a signature.
- The owner sees the name, the message and the time. Others with the same link see the name and the answer, not the message. Members of a team who cannot edit the file do not see answers; the history says only that a client answered.
- A link whose downloads are used up still opens for an answer. The file itself stays closed.
- Answers stay when the link ends, and keep their version from being [cleaned up](32-keeping-files.md). They go when the file is deleted for good.
- Connected apps get `review.answered` for a review link ([webhooks](30-webhooks.md)). They are not told about answers to several files.
- Every answer is on the [receipt](receipts.md).

## Not there yet

- Home lists an answer under "Waiting for you", for whoever looks after the file, until they take it off or a newer version exists. An answer about several files is there for whoever sent them, and opens the receipt. No email to the owner when an answer arrives.
- No screen turns it on for several files yet; the API can (`answers: true`).
- Several files get one answer together, not one for each.
