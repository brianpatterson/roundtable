---
name: plan-step
description: Take a roadmap step from design to a batch the factory can build - size it, grill it, land the docs, draft the spec and tickets, file them, or hand it back to build by hand - and apply the batch's retrospective when it opens.
disable-model-invocation: true
---

# Plan a roadmap step

Takes one step of `docs/roadmap.md` (or a feature the owner names) to a filed **batch**: a spec
issue whose tickets the factory builds once the owner labels them `ready`. From there the factory
runs on its own: dispatcher, build, review, deploy, and, when the last ticket closes, the batch
retrospective and architecture review. A step the factory can't build well (section 1a) ends instead
at a hand build: grilled, with its decisions landed in the owner's hand-built pull requests.

The owner gates four moments: the size (section 1a), the design (section 2), the docs PR's merge
(section 3, a spec only), and the drafts (section 4). At each, stop and wait for their word. Labeling
`ready` (section 6) is theirs too.

The retrospective opens a `retro` issue when a batch's last ticket closes, usually long after this
session. Given a retro issue (`/plan-step 265`), go straight to section 7.

## 0. Apply an open retro first

`gh issue list --label retro --state open`. A retro's fixes change the factory that will build the
next batch, so they land first: tell the owner which retro is open and run section 7 on it before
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
sections 4–6 (Draft the batch, File, Label). It still grills (section 2) and lands every decision
in the docs (section 3), but in the hand-built pull requests rather than a docs PR of their own,
each built as section 3a says,
and its roadmap entry says "Built by hand rather than as a factory Spec (<date>): <reason>".

Done when the owner has chosen a spec or a hand build.

## 2. Grill

Invoke the `grilling` and `domain-modeling` skills (from the `mattpocock-skills` plugin, not this
repo; if they aren't installed, stop and say so) and run them on the step: rounds of numbered
questions, each with your recommendation, until the frontier is empty. The context's glossary
stands in for `CONTEXT.md` (`docs/agents/domain.md`); update it the moment a term settles, keeping
_(planned)_ on it. Watch for a step that promises something a later step builds (the Agenda's prep progress
before Prep existed): settle where it moves.

Build for the scale in `docs/architecture.md` §2, not for one Roundtable doesn't have. When the
owner decides to skip something until it's needed (pagination, a cache, a queue), draft its row for
§8, "Known limits and what changes at scale": a trigger someone can measure, and the change. Section 3
commits it, and the reviewer then doesn't raise it (ADR-0105). A row without a measurable trigger
defers forever, so ask for one.

Ask the questions a low-context implementer would get wrong, because they're what the reviewer
grades minor and the factory builds wrong anyway:

- Does every term mean one thing in every step? A name that changes meaning between releases
  (`theme` holding a Mode in one step and a Theme in the next, #445) is read by an implementer
  that sees only one of them.
- Does every rule two tickets share have exactly one home?
- Is every value that crosses a ticket boundary given its exact shape?
- For each library or protocol the step adopts, what does it keep in memory per user, connection
  or session, who decides when one is made, and what bounds it? Answer from its source, not its
  docs (a subagent reads it). A limit counts what the library decides, never a guess at it from
  request headers. #736 met Effect's `McpServer` sessions only in review, one round at a time.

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
4. Add section 2's §8 rows to `docs/architecture.md`, and commit the docs so far: the next two
   agents read the branch.
5. **Read it cold** (ADR-0105). You know what each sentence meant, so you can't see where a
   reader without this session would guess. Spawn a fresh subagent (not a fork) and give it only
   the branch, the roadmap step's name, and this task, never the grilling, your summary, or what
   you think is unclear: an agent handed your reading tends to confirm it.

   > You're the factory's implementer: read `.github/factory/implementer.md` for your role and its
   > "First: is the ticket ready?" test. You'll build roadmap step `<step>` of `docs/roadmap.md`
   > from what this branch says (`git diff origin/main...HEAD` is the new design; read the docs in
   > full, and the code they touch). Don't build anything. For each piece of the step, say which
   > modules, files, endpoints, tables, routes and tests you'd write, and every piece of state
   > held in memory with what bounds it. Then list every place you had
   > to guess, chose between two readings, found two docs that disagree, or met a term the
   > glossary doesn't define, each with the file and line, the readings, and which you'd pick.

   Every guess is an ambiguity: fix it in the docs so the guess becomes the only reading. Where
   the fix changes a decision the owner confirmed in section 2, bring it to them first. Show the
   owner the guesses and what you changed.
6. **Review it before the reviewer does.** Spawn a fresh subagent, a new one each round so it
   isn't anchored on the last:

   > Follow `.github/factory/reviewer.md`, read from `origin/main`, as your instructions, on this
   > branch's change instead of a pull request. The change is `git diff origin/main...HEAD`, its
   > files are in the working tree, and its description is: `<the PR's What and why>`. There's no
   > `./pr/`, `./rework/`, screenshot folder or CI run; skip those parts. The pull request will be
   > the owner's, so §8 rows this branch adds count as "The scale to review at" says for one the
   > owner opened. Return the review's Markdown.

   Its "Pull requests that design work" rule (ADR-0101) reviews the design as if built. Bring the
   owner each blocking and minor finding with your recommendation: **fix** it, **defer** it (a §8
   row, for what only matters at scale), or **decline** it (the review is wrong; say why). Apply
   their choices, then review again, for up to three rounds, until it raises nothing blocking or
   minor. What's left after the third goes in the PR description under **Known findings**, with
   why. The reviewer blocks the docs PR on these anyway; finding them here saves a round.
7. `pnpm check:adrs` and Prettier on the changed files, then commit, push and open the PR with
   the repo's template.

Done when the owner says it's merged and `gh pr view` shows `MERGED`.

After a hand build, write the same docs (glossary, ADRs, roadmap, §8 rows), with the same cold
read and review, but commit them in the first hand-built pull request instead of opening this
one, add the roadmap's "Built by hand" entry, and go to section 3a: sections 4–6 (Draft the
batch, File, Label) don't apply. Done when that pull request is open with the docs in it.

## 3a. Build by hand

Each hand-built pull request gets what the factory's build would, before it's pushed:

1. **Review it.** Section 3.6's loop on the branch: the reviewer's instructions in a fresh
   subagent each round, up to three, with the owner choosing fix, defer or decline.
2. **Mutate what it adds.** `pnpm --filter @roundtable/api test:mutation --mutate <files> --force`
   on the API files it adds or rewrites (the web's the same with `@roundtable/web`). Kill each
   survivor with a test, or name it equivalent in the description (ADR-0068), so the nightly run
   doesn't file a Mutation ticket for it.
3. **Its checks by hand.** Its description's **Check by hand** list is the owner's to run on
   production. Its roadmap item gets its ✅ with the date of that check, "(#<pr>, deployed and
   checked <date>)", and the step's own ✅ once every item has one.

The description lists the review rounds and the Stryker result. Its review's **Follow-ups** are
filed for the owner when it merges, as any pull request's are.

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

- **As built:** spawn one fresh reviewer subagent on all the drafts, with item 6 of section 3's
  prompt changed to: the change is the ticket drafts in `<dir>`, not a diff; the design they build
  is merged on `origin/main`; review them as "Pull requests that design work" says, asking of each
  acceptance criterion and Shared rule whether the code it describes would get a blocking finding.
  A ticket that would gets the criterion that rules it out (behind the `Authorization` middleware, a cross-user test,
  a post-deploy migration). The implementer builds what the ticket says and disputes a later
  finding that contradicts it.
- **Cold read:** read each draft cold, as section 3 read the design: one fresh subagent per ticket,
  given only this task, never what the ticket means:

  > You're the factory's implementer: read `.github/factory/implementer.md` for your role and its
  > "First: is the ticket ready?" test. Your ticket is `<dir>/<NN-slug>.md`; `{{NN}}` in it names
  > another draft in `<dir>`, which you may read. The design it builds on is merged: read the docs
  > on `origin/main` and the code they touch. Don't build anything. Say which modules, files,
  > endpoints, tables, routes and tests you'd write. Then list every place you had to guess, chose
  > between two readings, or found the ticket and the docs disagree, each with the line, the
  > readings, and which you'd pick.

  A ticket is all the implementer gets, so a guess here is a guess in the build: fix the draft.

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

A ticket the owner builds by hand instead (one in an owner path, say) still belongs to the Batch:
tell them its branch is `claude/issue-<n>-<slug>`, its pull request goes into `batch/<spec>`, and
the ticket stays open after the merge for the batch merger to record and close
([ADR-0088](../../../docs/adr/0088-batch-merger-gates-as-built.md)).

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
   [#<pr>](…)" for a Batch), and its parent step too once all of its parts are, and apply the
   `docs` finding in the same commit.
   - **A Batch** (`gh pr list --head batch/<spec> --state all --json number,state`) whose pull
     request is still open: the step isn't built on `main` until it merges, so its docs go on the
     Batch branch, never in the retro's pull request to `main`
     ([ADR-0111](../../../docs/adr/0111-the-batch-pull-request-closes-its-steps-docs.md)). Commit
     them in a second worktree,
     `git worktree add <scratchpad>/close-<spec> -b docs/close-step-<spec> origin/batch/<spec>`,
     push, and open a pull request into `batch/<spec>` that names the retro (`Part of #<retro>`,
     not `Closes`). The owner merges it before the Batch pull request, which then marks the step
     built in the same merge that brings its code.
   - **No Batch**, or its pull request already merged: the commit goes in the retro's pull
     request to `main`.
4. Apply each accepted finding as its own commit, its message naming the retro and the finding's
   number. Meet the finding's acceptance criteria as written. A finding that adds a check or test
   proves it: run it without the fix (it fails) and with it (it passes). Small fixes outside the
   findings go in their own commit, listed under **Incidental changes**.
5. Run `pnpm check` and every `.github/factory/test-*.sh`, then push and open one PR with the
   repo's template: each finding's change, how it was proved, and `Closes #<retro>`. When step 3
   opened a pull request into the Batch branch, link it here and list the `docs` finding as
   applied there.
6. Comment on the retro with the findings the owner declined and why, so the next retrospective
   knows. Remove the worktree once the PR merges.

Done when the PR is open (and the Batch branch's docs pull request, for an open Batch), its CI
is green, and declined findings have their comment.
