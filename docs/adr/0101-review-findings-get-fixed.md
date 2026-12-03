# 0101. Get minor review findings fixed without the owner chasing them, and review designs as if built

- **Status:** Accepted, amended by [ADR-0104](0104-auto-fix-up-to-three-minor-passes.md) (up to three Auto-fix passes in a row) and [ADR-0106](0106-file-only-minor-findings-worth-a-ticket.md) (only minor findings worth a ticket are filed)
- **Date:** 2026-12-02

## Context

The reviewer ([ADR-0026](0026-software-factory-reviewer.md)) marks each finding **blocking** or
**minor**. Blocking findings get fixed: Rework on the factory's pull requests
([ADR-0037](0037-software-factory-rework.md)), and Auto-fix on the owner's, which wakes on the short
"changes needed" comment ([ADR-0046](0046-review-posts-new-comment-on-changes.md)). Minor findings
mostly don't, though the owner wants them fixed too:

- On a factory pull request, Rework's one Minor pass takes the first minor-only review
  ([ADR-0053](0053-review-verdict-from-blocking-findings.md)). Later minor findings are left for
  the owner, who has to come back and find them.
- On the owner's own pull requests nothing fixes them. A "ready" review edits its comment in place
  and posts nothing new, so Auto-fix never hears of it.
- "Minor" covers both a real change worth making and a matter of taste, so fixing every minor
  finding automatically would also act on remarks nobody needs.

Separately, design pull requests (a spec, ADRs, tickets, from `/plan-step`) get OWASP and other
findings marked minor, because no code in them has the flaw yet. But the implementer builds what
the spec says and disputes a later finding that contradicts its ticket (`implementer.md`), so a
flaw that passes the design review is built, and either caught late, when it costs a rework, a
migration or an advisory, or not caught at all, because the code does what the ADR says.

## Options considered

For minor findings that are left over:

1. **More Minor passes on factory pull requests** (until the count stops falling). Each pass costs
   a review and CI and delays the merge, and ADR-0053's worry still holds: a reviewer can nearly
   always find something minor to say. It does nothing for the owner's pull requests.
2. **A new comment on the owner's ready reviews with minor findings**, so Auto-fix fixes them.
   Cheap, but it covers only the owner's pull requests, and only while a session watches them.
3. **File what's still open at merge as a follow-up ticket.** Nothing is lost and there is no
   loop: the fix is its own ticket with its own review, after the merge. Approving it
   automatically, as nightly mutation tickets are ([ADR-0051](0051-nightly-mutation-tickets.md)),
   would turn the reviewer's text (a model's words about the pull request's code) into work the
   implementer builds with no human reading it, and would need the dispatcher and the Conductor
   changed.
4. **Split minor into minor and nit**, so only findings worth a change are chased.

For design pull requests:

5. **Leave it to the code review.** It catches the flaw after the design is accepted and the
   ticket says to build it.
6. **Judge a design finding by what its code's review would say.** "If a ticket built exactly
   this, would that review mark it blocking?" If so, it's blocking now.

## Decision

Options 2, 3 (without the automatic approval), 4 and 6 together.

- **Severities** (`reviewer.md`): **blocking** must be fixed before the merge; **minor** should be
  fixed but needn't hold up the merge, and is now always followed up; **nit** is optional, and
  nothing fixes or files it. `post-review.sh` counts `**minor**` findings only, so a nit starts no
  Minor pass, no comment and no ticket. The implementer leaves nits unless the owner asks.
- **Design pull requests** (`reviewer.md`): a finding that would be blocking in the code built from
  the design is blocking in the design. "No code creates it yet" is never a reason for minor. A
  design that only leaves room for a mistake is minor, and wording is a nit. `/plan-step` runs
  the same test on its own design before opening the docs PR, and on each ticket's acceptance
  criteria before filing, pointing at `reviewer.md` so the rule has one home.
- **The owner's pull requests** (`post-review.sh`, amends ADR-0046): a ready review with minor
  findings on a pull request not labeled `factory` also posts a short new comment, marked
  `<!-- factory-review-minor -->`, which Auto-fix sees. Once in a row: when the review it replaces
  was already ready with minor findings, Auto-fix has had its pass and posts nothing, the same limit
  as the Minor pass. A blocker in between starts the count again. Factory pull requests keep the
  Minor pass instead.
- **At merge** (`review-follow-up.yml`, `file-review-follow-up.sh`, amends ADR-0053): when a
  pull request from this repository merges, and its factory review is of the head commit and lists
  minor findings, they are filed as one issue, "Review follow-ups from #N", in the feature ticket's
  headings, labeled `review-follow-up`. It is not labeled `ready`: the owner reads it and labels it,
  or closes it as not planned. Blocking findings the owner merged over aren't filed (that was the
  owner's call), and nor are Follow-ups, which the review already gives the owner as separate
  tickets to file. No agent runs; the workflow opens the issue with `GITHUB_TOKEN`.

## Consequences

- Minor findings no longer depend on the owner checking each pull request. The most they cost the
  owner is one click on a follow-up ticket, read before anything is built from it.
- Design flaws hold up the docs pull request, where fixing them costs a sentence, and Auto-fix
  takes the "changes needed" comment on the owner's docs pull requests like any other.
- Expect more blocking findings on design pull requests at first, and more nits and fewer minor
  findings elsewhere. If the reviewer starts calling everything a nit to keep reviews quiet, or
  minor to fill tickets, the remedy is its instructions, as ADR-0053 says of blocking.
- The comment for Auto-fix is on the owner's pull requests only and depends on a session watching
  them. Without one, what's left still reaches a follow-up ticket at merge.
- A follow-up ticket's own pull request can leave minor findings of its own, which file another.
  The owner gates each one with the `ready` label, so a chain can't run on its own; if chains turn
  out common, stop filing from a pull request that closes a `review-follow-up` issue.
- A review of an earlier commit files nothing, since a later push may have fixed its findings. A
  pull request merged before its last review finished loses its follow-ups that way.
- A ticket into a `batch/<spec>` branch gets its follow-up filed when it merges into the Batch, so
  the follow-up is built against `main` after the Batch pull request lands, or alongside it.
- The finding format is now part of three contracts (`post-review.sh`, the Conductor's
  `MINOR_FINDING`, `file-review-follow-up.sh`): a finding starts with `**blocking**`, `**minor**`
  or `**nit**`. `test-post-review.sh` and `test-file-review-follow-up.sh` pin it.
