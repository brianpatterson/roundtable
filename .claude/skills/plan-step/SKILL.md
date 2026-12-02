---
name: plan-step
description: Take a roadmap step from design to a batch the factory can build - size it, grill it, land the docs, draft the spec and tickets, file them, or hand it back to build by hand - and apply the batch's retrospective when it opens.
disable-model-invocation: true
---

# Plan a roadmap step

Takes one step of `docs/roadmap.md` (or a feature the owner names) to a filed **batch**: a spec
issue whose tickets the factory builds once the owner labels them `ready`. From there the factory
runs on its own: dispatcher, build, review, deploy, and, when the last ticket closes, the batch
retrospective and architecture review. A step the factory can't build well (step 1a) ends instead
at a hand build: grilled, with its decisions landed in the owner's hand-built pull requests.

The owner gates four moments: the size (step 1a), the design (step 2), the docs PR's merge
(step 3, a spec only), and the drafts (step 4). At each, stop and wait for their word. Labeling
`ready` (step 6) is theirs too.

The retrospective opens a `retro` issue when a batch's last ticket closes, usually long after this
session. Given a retro issue (`/plan-step 265`), go straight to step 7.

## 0. Apply an open retro first

`gh issue list --label retro --state open`. A retro's fixes change the factory that will build the
next batch, so they land first: tell the owner which retro is open and run step 7 on it before
grounding, unless they say to leave it.

## 1. Ground

Read the roadmap step, the glossary of its context (`GLOSSARY.md` for the product,
`docs/factory/GLOSSARY.md` for the factory; `docs/agents/domain.md`), the ADRs it builds on, and
the code it will touch. Facts are
your job: look them up (a subagent for a wide search), never ask the owner for one. Done when you
can name every module, endpoint, table and route the step touches, and every glossary term it
uses or adds.

## 1a. Size it

A spec earns its cost when the factory can build most of the batch on its own. From what Ground
found, recommend **building by hand** when any of these hold:

- Most of the change is in `.github/`, `.claude/` or `CLAUDE.md`, which the factory can't write.
- A test that ties two sides together (`test-conductor-wiring.sh`, `markers.test.ts`) would make
  the factory's tickets and the owner's hand-built pieces alternate within one batch.
- It changes the factory's own build or merge path.
- Every ticket would touch an owner path (the rule in `docs/adr/0074-batch-merges.md`), so the
  owner reviews each pull request line by line anyway.
- It's small: about two tickets at most, or under a day's work.

Tell the owner which hold and the facts behind each; the choice is theirs. A hand build skips
steps 4–6. It still grills (step 2) and lands every decision in the docs (step 3), but in the
hand-built pull requests rather than a docs PR of their own, and its roadmap entry says "Built by
hand rather than as a factory Spec (<date>): <reason>".

Done when the owner has chosen a spec or a hand build.

## 2. Grill

Invoke the `grilling` and `domain-modeling` skills (from the `mattpocock-skills` plugin, not this
repo; if they aren't installed, stop and say so) and run them on the step: rounds of numbered
questions, each with your recommendation, until the frontier is empty. The context's glossary
stands in for `CONTEXT.md` (`docs/agents/domain.md`); update it the moment a term settles, keeping
_(planned)_ on it. Watch for a step that promises something a later step builds (the Agenda's prep progress
before Prep existed): settle where it moves.

Done when the owner confirms you share the design, including how it splits into tickets and which
decisions get an ADR (the domain-modeling skill's three tests).

## 3. Land the docs

Every decision goes to `main` before any ticket names it: the factory builds from `main` and reads
the ADRs there.

1. Branch from the remote's `main`, leaving the owner's working tree as it is:
   `git fetch origin && git switch -c docs/<step>-design origin/main`. Carry the glossary edits
   over by committing them on the branch; with uncommitted edits elsewhere in the tree, ask first.
2. Take each ADR number right before writing it: the next free one on `origin/main`, past any
   open PR's (`gh pr list` with their files). Other PRs land ADRs while you grill. Use
   `docs/adr/template.md` and add the row to `docs/adr/README.md`.
3. Update `docs/roadmap.md` where the design moved scope between steps.
4. Review the design as if it were built, before the reviewer does: the test in "Pull requests
   that design work" in `.github/factory/reviewer.md` (ADR-0101), against its checklist and
   OWASP list. For each endpoint, table, flow and secret the design names, ask whether a ticket
   built exactly that would get a blocking finding. Fix the design where it would, and bring the
   owner any fix that changes a decision they confirmed in step 2. The reviewer blocks the docs PR
   on these anyway; finding them here saves a round.
5. `pnpm check:adrs` and Prettier on the changed files, then commit, push and open the PR with
   the repo's template.

Done when the owner says it's merged and `gh pr view` shows `MERGED`.

After a hand build, write the same docs (glossary, ADRs, roadmap), with the same as-built
review, but commit them in the first hand-built pull request instead of opening this one, add the
roadmap's "Built by hand" entry, and stop: steps 4–6 don't apply. Done when that pull request is open with the docs in it.

## 4. Draft the batch

Write the drafts to a scratch directory outside the repo (the session's scratchpad), in the format
`scripts/file-batch.sh` reads (its header has it): `spec.md`, then `01-<slug>.md`, `02-<slug>.md`
in build order. Each draft starts with `# Title`.

- **Spec:** problem, user story, the design with links to the ADRs, what's out of this batch, and
  the tickets as `{{01}}`, `{{02}}`.
- **Tickets:** the headings of `.github/ISSUE_TEMPLATE/feature.yml`, and the rules of "Writing a
  ticket" in `docs/agents/issue-tracker.md`: one Given/When/Then per behavior, Shared rules naming
  the single home of every rule two tickets share. One ticket per slice that ships and deploys
  on its own (the API before the page that calls it).
- **Blocked by:** in each ticket, a `## Blocked by` section listing `{{NN}}` for earlier tickets
  and `#n` for filed issues. The script turns exactly these into the dispatcher's edges, so list
  every blocker issue-tracker.md asks for (a change needed in production first, the same files).
- **Packages:** for every import a ticket implies, check the importing workspace's
  `package.json` declares it. The factory never adds a package (ADR-0050); a missing one stops
  the build with `needs-info`. Name it to the owner now, so they add it before filing.
- **Consumers:** for each ticket with a `Blocked by`, walk its acceptance criteria and list every
  fact or item each one needs from earlier work: a field of the state, an entry in a list, an
  option, an endpoint's response. Check that a blocker's acceptance criteria produce each one,
  and add what's missing to the blocker (the consumer's exact shape, as "Writing a ticket" in
  `docs/agents/issue-tracker.md` asks). Show the owner the pairs you checked. Skipping this cost
  the Conductor batch its most expensive build and left a rule that can't fire (retro #300).
  A matching name isn't enough: when a consumer's criterion quotes example output from a shared
  function (a display name, a format), compare it with the example in the producer's Shared
  rules. If they differ, change the producer to give the consumer's shape, or name a second
  shared function in the producer for it, and show the owner both examples side by side.
  `versionName` gave "Resume v3 – label" where its consumer expected "Resume v3 · Persona",
  which cost a Rework round (retro #394).
  When a web ticket calls an earlier ticket's endpoint, that API ticket's criteria name the
  typed-client call and its `client.test.ts` case, and its Modules touched lists both files
  (the rule in `docs/agents/issue-tracker.md`, retro #422).

- **As built:** run step 3's as-built review on each ticket's acceptance criteria and Shared
  rules. A ticket that would build a blocking finding gets the criterion that rules it out
  (behind the `Authorization` middleware, a cross-user test, a post-deploy migration). The
  implementer builds what the ticket says and disputes a later finding that contradicts it.

Run `scripts/file-batch.sh --dry-run <dir>`. Show the owner its output and the draft paths, with a
short summary of each ticket's acceptance criteria. Done when they approve the drafts.

## 5. File

`scripts/file-batch.sh <dir>`. It files the spec (no label) and tickets (`enhancement`), links
each ticket as a sub-issue, records every edge, and reads them all back. On a failure it names
what it filed: finish those links by hand with the commands in `docs/agents/issue-tracker.md`, or
close them. Report the spec and ticket numbers with their links.

## 6. Label, on the owner's word

When the owner says to, `gh issue edit <n> --add-label ready` on each ticket, never the spec, and
check the labels with `gh issue view`. The dispatcher builds them in edge order from there.

## 7. Apply a retro

Most findings change `.github/`, `.claude/` or `CLAUDE.md`, which the factory's sandbox can't
write, so a human-run session applies them.

1. Read the retro (`gh issue view <n> --json body`). List its findings with their severity and ask
   the owner which to accept ("accept all" is common). Stop for their word.
2. Work in a worktree, never the owner's checkout:
   `git worktree add <scratchpad>/retro-<batch> -b chore/retro-of-<spec> origin/main`, then
   `pnpm install` there.
3. Close the step's docs (`docs/adr/0098-close-a-steps-docs-with-its-retro.md`),
   in their own commit, whether or not the retro has a `docs` finding: mark the spec's roadmap
   step ✅ in `docs/roadmap.md` ("built <date>, [#<spec>](…)", plus ", merged as Batch
   [#<pr>](…)" for a Batch), and its parent step too once all of its parts are. For a Batch, check
   its pull request (`gh pr view <pr> --json state`): while it's still open, the retro's pull
   request must merge after it, or `main` calls the step built before its code is there. Say so
   at the top of the retro's pull request description.
4. Apply each accepted finding as its own commit, its message naming the retro and the finding's
   number. Meet the finding's acceptance criteria as written. A finding that adds a check or test
   proves it: run it without the fix (it fails) and with it (it passes). Small fixes outside the
   findings go in their own commit, listed under **Incidental changes**.
5. Run `pnpm check` and every `.github/factory/test-*.sh`, then push and open one PR with the
   repo's template: each finding's change, how it was proved, and `Closes #<retro>`.
6. Comment on the retro with the findings the owner declined and why, so the next retrospective
   knows. Remove the worktree once the PR merges.

Done when the PR is open, its CI is green, and declined findings have their comment.
