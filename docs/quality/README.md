# How DonLoft checks its own experience

| File | What it is |
| --- | --- |
| [Experience standard](EXPERIENCE-STANDARD.md) | What DonLoft promises people, its words, and what each state must say. Change it before changing the promise |
| [Experience audit](EXPERIENCE-AUDIT.md) | One continuing list of what went wrong for people. Numbers never change and are never reused |
| [Completion review](COMPLETION-REVIEW.md) | What is proven, failed, unknown or not applicable, for 20 principles and 34 requirements |

The method follows the portfolio's shared experience principles. The words, promises and evidence here are DonLoft's own. This is how DonLoft works; it decides nothing for any other product.

## When something people meet changes

1. Read the part of the [standard](EXPERIENCE-STANDARD.md) it touches.
2. Try the whole task, then make it fail: no answer, a lost answer, a refusal, someone else's change.
3. Answer the questions in the [pull request form](../../.github/pull_request_template.md) that apply. "Not checked" is a good answer. An unproven "yes" is not.
4. Put a problem you leave behind in the [audit](EXPERIENCE-AUDIT.md) with the next free number.
5. If proof appeared or stopped being true, change its line in the [review](COMPLETION-REVIEW.md).

A small wording fix needs steps 1 and 3 only.

`tests/quality.test.ts` checks that the review covers everything, that numbers are unique and that named evidence exists. It cannot tell whether a claim is true. That is the reader's job.
