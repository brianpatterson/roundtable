# 0104. Give Auto-fix up to three passes on minor findings in a row

- **Status:** Accepted
- **Date:** 2026-12-02

## Context

On the owner's pull requests, a ready review with minor findings posts a short new comment,
`<!-- factory-review-minor -->`, because Auto-fix wakes only on new comments, and the reviewer edits
its main review in place ([ADR-0101](0101-review-findings-get-fixed.md),
[ADR-0046](0046-review-posts-new-comment-on-changes.md)). ADR-0101 allowed it once in a row: when
the review it replaced was already ready with minor findings, it posted nothing, the same limit as
the factory's Minor pass.

On #445, a docs pull request, the first ready review's three minor findings were fixed. The
re-review found three new ones, edited the review in place and posted nothing, so the session
watching the pull request never woke. The owner saw the findings only by reading the page, which is
the chasing ADR-0101 set out to end. A reviewer reading a fresh diff nearly always finds something
minor, so a second pass is common, not rare. Some limit is still needed: each pass is a commit and a
review, and an endless fix-and-review loop costs both.

## Options considered

1. **Keep once in a row.** Cheapest, but the second round of findings is left for the owner to
   notice or for the follow-up ticket, though the session that could fix it is watching.
2. **A fresh comment on every ready review with minor findings, without a limit.** Simple, but the
   loop never ends while the reviewer keeps finding small things.
3. **A fresh comment on each one, numbered, up to three in a row.** The comment says "Auto-fix pass
   N of 3". After the third, the next review posts nothing and what's left is filed at merge as
   now.

## Decision

Option 3. This amends ADR-0101's "once in a row" for the owner's pull requests only; factory pull
requests keep Rework's one Minor pass. The count runs while each review replaces one that was ready
with minor findings, and starts again at 1 after any other review (a first review, changes needed,
ready with none). Each such review records its pass on a hidden last line of the main review,
`<!-- factory-review-pass N -->`, including past the cap, where it stops at 4: the minor comment is
deleted on every re-review, so it can't carry the count, and a capped run would otherwise start
again at the next push. A re-run on the same commit keeps its pass. A review from before that line
reads the pass from the minor comment ("Auto-fix pass N of"), 1 when that is unnumbered or gone.
The cap is `max_minor_passes` in `post-review.sh`.

## Consequences

- A watching session fixes up to three rounds of minor findings on its own, and the owner sees from
  each comment how many passes are left.
- Each extra pass costs a commit, a CI run and a review on the owner's pull request.
- The follow-up ticket at merge still catches whatever the third pass leaves.
- If pull requests often reach the cap, the reviewer is likely raising new minor findings on each
  read of the same code; the remedy is its instructions, not a higher cap.
