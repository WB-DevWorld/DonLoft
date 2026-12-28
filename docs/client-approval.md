# Client approval

**What exists, 28 December 2026 (VERIFIED by the tests below).** A client opens a review link and approves the file, or says what should change. They need no account.

Server: `api/src/routes/answers.ts`, `api/src/answers.ts`, migration 0080. Pages: `components/LinkAnswer.tsx`. Tests: `api/tests/answers.test.ts`, `tests/e2e/client-approval.mjs`.

## Rules

- The owner turns it on for each review link ("Ask for approval"). Other links and public pages take no answers.
- **An answer is about one version.** The page sends the version it showed. If the link has moved on to a newer one, the answer is refused (409 `version_changed`) and the page shows the new version. The version's SHA-256 is kept with the answer.
- An answer is never edited. A changed mind is another answer next to the first.
- Asking for changes needs words. A name is always needed.
- **The name is what the visitor typed. DonLoft did not check it.** Pages must never say who a person "is" from an answer, or call it a signature.
- The owner sees the name, the message and the time. Others with the same link see the name and the answer, not the message. Members of a team who cannot edit the file do not see answers; the history says only that a client answered.
- A link whose downloads are used up still opens for an answer. The file itself stays closed.
- Answers stay when the link ends, and keep their version from being [cleaned up](32-keeping-files.md). They go when the file is deleted for good.
- Connected apps get `review.answered` ([webhooks](30-webhooks.md)).

## Not there yet

- Home lists an answer under "Waiting for you", for whoever looks after the file, until they take it off or a newer version exists. No email to the owner when an answer arrives.
- An answer is about one file. Several files in one link need deliveries, which do not exist yet.
