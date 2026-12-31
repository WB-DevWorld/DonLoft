# Start here, every session

You are working on DonLoft: private file storage, sharing and publishing for people, teams and other apps. This page tells you what to read **before significant work**. It holds no details itself, so that it stays true.

@AGENTS.md

## Three sources of truth

| Truth | Answers | Kept in |
| --- | --- | --- |
| **Business** | What is DonLoft supposed to do, for whom? | [Product report](docs/01-product.md), [boundary](docs/03-ecosystem.md), [experience standard](docs/quality/EXPERIENCE-STANDARD.md). Companies, shops, prices and plans are private and are not in this repository |
| **Technical** | What does it really do today? | The code and its tests, the pages in `docs/guide/`, [implementation status](docs/handoff/IMPLEMENTATION_STATUS.md), [launch status](docs/handoff/STATUS.md) |
| **Decisions** | Why is it so, and who said so? | [Decision register](docs/knowledge/DECISION_REGISTER.md) |

They are compared with each other in [requirements against reality](docs/knowledge/REQUIREMENT_TRACEABILITY.md). **The newest code never replaces what the owner decided.** When they differ, write the difference down there and tell the owner. Do not change the requirement to fit the code.

## Which source wins

1. What the owner approved, the newest first
2. The current documents, entered through the [knowledge index](PROJECT_KNOWLEDGE_INDEX.md)
3. What was seen in the code, a test or the running service
4. History: old plans, talks and reviews
5. Proposals nobody has decided
6. Your own new advice

For what **is**, believe the code. For what **should be**, believe the decision.

## Before significant work

1. Read the [index](PROJECT_KNOWLEDGE_INDEX.md), then the pages on the part you will touch.
2. If this session has a private project memory or a private knowledge base of the owner, read its start page too. Never copy from it into this repository.
3. Look for the subject in the [decision register](docs/knowledge/DECISION_REGISTER.md) before you propose a change. If you go against a decision, say which one and why, and ask first.
4. Find the requirement you serve in [requirements against reality](docs/knowledge/REQUIREMENT_TRACEABILITY.md).
5. Keep what belongs to other apps out of DonLoft ([boundary](AGENTS.md#what-belongs-to-donloft-and-what-does-not)).

## Before you finish

1. Correct every document your change made untrue, in the same pull request ([which one](DOCUMENTATION_MAINTENANCE.md#what-to-update-when)).
2. A decision was made: add a row to the register. A suggestion is not a decision.
3. A requirement changed state: change its row, with the evidence.
4. Something stayed unclear: write it down as UNKNOWN. Never fill a gap with a guess.
5. "Built", "tested", "on staging", "switched on" and "used by a person" are different. Say which.
