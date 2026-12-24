# Contributing

Everyone who changes DonLoft follows this page, people and AI agents. DonLoft is made by its own team; outside pull requests are read by a person first and are never run or merged automatically ([AGENTS.md](AGENTS.md)). There is no licence yet, so ask before you reuse the code.

## A change, step by step

1. **Read** the [index](PROJECT_KNOWLEDGE_INDEX.md) for the part you change, the [known issues](docs/knowledge/KNOWN_ISSUES_AND_TECHNICAL_DEBT.md) and the open pull requests.
2. **Branch** from the newest `main`. One subject for each pull request.
3. **Write the failing test**, then the change. [How to run things](docs/guide/DEVELOPMENT.md).
4. **Change the documents** that your change made untrue, in the same pull request. [Which ones](DOCUMENTATION_MAINTENANCE.md#what-to-update-when).
5. **Check:** `npm run lint && npm run verify`, and the same in `api/` if you touched it.
6. **Open the pull request** and answer its [form](.github/pull_request_template.md). Say what you did not check.
7. **Add the label `full-ci`** if it touches sign-in, sharing, storage, offline copies or deployment.
8. **Merge when every check is green.** All of them, not only the required one. A merge changes staging within minutes: look at the staging check afterwards.

## Rules that are not negotiable

- Nothing private in this repository: [the list](SECURITY.md#rules-for-this-repository).
- A change to who can open a file has a test that refuses the wrong person.
- A merged migration is never edited. New ones only add.
- Never force-push `main` or rewrite shared history.
- Never skip or weaken a test to get a green check.
- Production, money, legal texts and deleting people's data need the owner's word.

## Titles

A title says what changes for people, in a plain sentence: "Give review links passwords, download limits and counts". No prefixes. Commits are squashed, so the title becomes the history.
