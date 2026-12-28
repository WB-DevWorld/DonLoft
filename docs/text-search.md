# Finding files by the words inside them

Since migration 0087, 28 December 2026. Search finds a file by its name, and now also by the words in it. Names come first; under them stands **Found inside files**, best match first.

Server: `api/src/words.ts` (reads the words), `api/src/text-index.ts` (keeps them), `GET /v1/scopes/{scopeId}/search`. Page: `lib/textSearch.ts`, `components/TextFound.tsx`. Tests: `api/tests/search.test.ts`, `tests/e2e/documents.mjs`.

## What is found

| File | Read by |
| --- | --- |
| Text, Markdown, CSV | The API |
| Word, Excel, PowerPoint since 2007, OpenDocument | The API, with its own small reader and limits. No other program opens them |
| PDF | `pdftotext`, in the [closed service](document-previews.md) when it is on, else in the API's container |
| Word, Excel, PowerPoint before 2007, RTF | The closed service only |

- All words must be in the file. The last one may be unfinished. Quotes keep words together, a minus leaves one out.
- Capital letters and accents make no difference. English endings neither: "invoice" finds "invoices". Words of other languages are found as they are written.
- `INV-2026/14` is also found by `2026`, and `ama@shop.example` by `shop`.
- A file is read moments after its upload, then only its **current version** counts. While files are still being read the page says so and looks again.
- Not read: files over 50 MB, what comes after about 400,000 characters, scans and photos of text, and names and words mixed in one search (one word from the name, another from inside).
- Chinese, Japanese and Thai write without spaces, so only whole passages are found there.
- Files shared from another workspace are found by name only.

## Who finds what

A search never shows a file that the person could not open from the list. It looks in one workspace, and leaves out Trash, [departments](departments.md) the person is not in, and files that wait for or failed the [safety check](33-file-safety.md). Each file's words carry the mark of their workspace, so a search cannot reach another's.

A file with an [identity, money or legal mark](sensitive-files.md) is found by its name only. Otherwise somebody could learn what is in it, word by word, without the opening its owner is told about.

Connected apps cannot search.

## What is kept

The table `content_text` holds the words and where they stand, not the text. That still says a lot about a file, so it goes with the file: at once when the file is deleted for good or blocked, and within ten minutes when a newer version took its place. It is not in database backups; after a restore or a crash the words are read again.

`DONLOFT_TEXT_SEARCH=off` stops the reading and deletes the words within ten minutes. It is on by default because it is light: no container of its own, and one file at a time.

## What was measured

On 28 December 2026, 396 different documents (DonLoft's own and those of the software it uses, half of them turned into Word files) with names that say nothing. The question was three words that stand near each other in a random line of a random document. **The right file was in the first five in 777 of 800 questions (97%)**, and first in 641. Half of the answers took 12 ms, 95% under 24. Ranking by how close the words stand is why: on another 400 questions it found 392, and ranking by how often they occur 382.

The words took 0.6 times the space of the text. Reading 396 files took 3 seconds. In the 391 odd files from Apache Tika's collection words were found in 318; 51 have none we could find, such as scans, and 22 could not be read, most because of a password. How well this works on people's own files is unknown.

## For code that adds a list or a search

Take `inDepartment()`, `safeSql()`, the Trash rule and the mark from the route as they are; a test calls it as an outsider, a stranger and a colleague.
