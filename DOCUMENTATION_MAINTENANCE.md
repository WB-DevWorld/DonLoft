# Keeping the documents true

These rules are permanent. The owner asked for them on 24 December 2026: documents change together with the code, and everything important can be found from the [index](PROJECT_KNOWLEDGE_INDEX.md). They hold for people and AI agents.

## The five rules

1. **Same pull request.** If your change makes a sentence untrue, correct it there. "Later" means never.
2. **One home for each fact.** Other pages link to it. Before you write a page, look in the index for one to extend.
3. **Everything is in the index.** A document that is not listed there is lost.
4. **Say how you know**, with the labels below, and give the date.
5. **Nothing private.** [This repository is public](SECURITY.md#rules-for-this-repository).

## Labels

| Label | Use it when |
| --- | --- |
| **VERIFIED** | You saw it in the code, a test you ran, or the running service. Say which |
| **HISTORICAL** | It was true or decided then. Give the date |
| **INFERRED** | You conclude it from other facts. You could be wrong |
| **RECOMMENDED** | It is advice. Nobody has decided it |
| **UNKNOWN** | Nobody has the evidence. Write it down: a known gap is useful |

A page can say in its first lines what holds for the whole page. Then only the exceptions need a label. If a document and the code disagree, the code is right about what **is**, and the decision is right about what **should be**.

## What to update when

| You change | Update |
| --- | --- |
| A route, field or status | `docs/06-api.yaml` (tests refuse the change without it) |
| A table or migration | [Database](docs/guide/DATABASE.md) |
| A setting | [Configuration](docs/guide/CONFIGURATION.md) and the `.env.example` files |
| A part, a timed job, an outside service | [Architecture](docs/guide/ARCHITECTURE.md) |
| Who may open a file, or what is stored about people | [Security and privacy](docs/guide/SECURITY_AND_PRIVACY.md), and the privacy notice |
| What works, is simulated or missing | [Implementation status](docs/handoff/IMPLEMENTATION_STATUS.md) |
| Commands, tests, CI | [Development guide](docs/guide/DEVELOPMENT.md) |
| How it is deployed or repaired | The page in `docs/ops/` |
| What people see | The [experience standard](docs/quality/EXPERIENCE-STANDARD.md); a line in the [changelog](CHANGELOG.md) |
| A choice others will ask about | [Technical decisions](docs/knowledge/TECHNICAL_DECISIONS.md), or the [decisions log](docs/handoff/DECISIONS_LOG.md) for product choices. In both cases a row in the [decision register](docs/knowledge/DECISION_REGISTER.md) |
| Whether a requirement is met | Its row in [requirements against reality](docs/knowledge/REQUIREMENT_TRACEABILITY.md) |
| You leave a fault or a gap | [Known issues](docs/knowledge/KNOWN_ISSUES_AND_TECHNICAL_DEBT.md); if people meet it, the [audit](docs/quality/EXPERIENCE-AUDIT.md) |
| You see something that may go wrong | [Risks](docs/knowledge/RISKS.md) |
| You learned something | [Lessons](docs/knowledge/LESSONS_LEARNED.md). From another team: [From other teams](docs/knowledge/FROM_OTHER_TEAMS.md) |
| You add, move or remove a document | The [index](PROJECT_KNOWLEDGE_INDEX.md) |

[Launch status](docs/handoff/STATUS.md) has one keeper until the launch. Do not edit it in other work.

## Writing a lesson

Add it at the end with the next number. Numbers and headings are never changed, because other pages link to them.

```md
### 34. One sentence that says what to do or what is true

- **From:** the task, with its pull request.
- **What happened:** the situation and the difficulty. Facts with links.
- **Cause (VERIFIED or INFERRED):** why. "Unknown" is allowed.
- **Outcome:** what was done, and how it stands now.
- **Do this:** what another team should do.
```

Write one when a fault surprised you, when an assumption was wrong, or when something worked so well that others should copy it. An ordinary change needs none.

**When:** in the pull request that taught it, not at the end of the project. Things that are not technical count as well: a wrong assumption, a decision, a question asked too late, a way of working that helped.

**Not while it is open:** a weakness that can still be used against DonLoft or a neighbour stays out until it is repaired. Tell the owner instead.

**Tell the others:** if it could cost another team money, data or a day, write two sentences and a link on the [teams' noticeboard](https://github.com/WB-DevWorld/POII/issues/446) the same day. If it concerns one team only, use that team's repository.

## Writing a document

- The first lines say what it is for and the date, and whether it describes **what exists** or **a plan**.
- Plain words and short sentences. Name the file or command instead of describing it.
- Do not number new files. The numbers 31 and 32 were used twice.
- History is kept, not corrected: put a line on top that points to the newer page.
- Do not delete a document without the owner's word.

## What a computer checks

`tests/docs.test.ts` runs with `npm test`, in the required check:

| Check | If it fails |
| --- | --- |
| Links between documents, and to headings, exist | The merge stops |
| No private key, common token format or server address in a document | The merge stops |
| Every document is reachable from the index | The merge stops |
| Every setting the API reads is in the configuration page | The merge stops |
| Every table is in the database page | The merge stops |

Links to other websites are not checked. No computer can see whether a sentence is true.

## Regular care

| When | Who | What |
| --- | --- | --- |
| Each pull request | Its author | The table above |
| Every three days | The lessons round (since 23 December 2026) | First what is new in the [other teams' lessons](docs/knowledge/FROM_OTHER_TEAMS.md). Then our new lessons, known issues, a row in the [review log](docs/knowledge/README.md#review-log), what the index lacks |
| Every week | The comparison of the three truths (since 31 December 2026) | [The steps below](#comparing-the-three-truths) |
| Before each release | Whoever releases | Read the index from top to bottom; run the commands in the development guide; look at [risks](docs/knowledge/RISKS.md) and [standards](docs/quality/STANDARDS.md) |
| After an incident | Whoever handled it | The lesson and the incident page |

If nobody does the rounds any more, write that here, with the date. A rule that nobody follows misleads.

## Comparing the three truths

The owner asked on 31 December 2026 that business intention, code and decisions are kept apart and compared regularly, so that no full review is needed again. Once a week:

1. New words of the owner: are they in the [decision register](docs/knowledge/DECISION_REGISTER.md)?
2. New commits since the date on [requirements against reality](docs/knowledge/REQUIREMENT_TRACEABILITY.md): which rows change?
3. Where code and decision differ, write both down. The owner settles it. Never change the requirement to fit the code.
4. Read one or two guides again, those with the oldest date first. Change a date only after a real check.

If the date on those two pages is more than two weeks old, a round was missed: start with step 1.

## The copy outside GitHub

The owner's local project folder holds a dated copy of this knowledge base and the private notes that may not be here. **GitHub is the original.** Copies are added as new files, and nothing in that folder is overwritten.
