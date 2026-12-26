# Issue tracker: GitHub

Issues for this repo are GitHub issues in `brianpatterson/roundtable`. Use the `gh` CLI for every
operation; it infers the repo from `git remote -v`.

## The factory builds what's labeled `ready`, in dependency order

The software factory builds an issue the owner labels `ready`, the label this repo uses for the
`ready-for-agent` role (`triage-labels.md`). Its dispatcher
([ADR-0047](../adr/0047-factory-dispatcher.md)) starts one ticket at a time (the nightly Mutation tickets in a lane of their own, [ADR-0080](../adr/0080-mutation-tickets-in-parallel-and-merged-by-the-factory.md)), and only once every
issue blocking it, through GitHub's native issue dependencies, is closed by a merged pull request
that has been deployed. So:

- A whole set of tickets can be labeled `ready` at once; the factory works through it in order.
  The native dependencies decide that order: a "Blocked by" section in the body is for people only.
- Record an edge for every ticket that needs another's change in production first (an
  expand/contract migration, an API the UI calls), and for tickets that would conflict (the same
  files, or both adding a migration).
- Closing a blocker by hand or as not planned stops its dependents with `needs-human`. If its work
  is already merged, remove the dependency first, then close it.
- A Ticket of a Batch that a human builds goes on the factory's branch name,
  `claude/issue-<n>-<slug>`, with its pull request into `batch/<spec>`, and stays open after the
  merge: the batch merger finds that pull request only by its branch, records the merge and closes
  the Ticket with its marker ([ADR-0088](../adr/0088-batch-merger-gates-as-built.md)). A Ticket
  closed by hand has no marker, so the dispatcher and the retro can't see its merge.
- A ticket that waits on work a human builds (a hand-made pull request) needs an issue for that
  work to be blocked by. Open that issue **before** the pull request merges, and put
  `Closes #<issue>` in the pull request: a `Closes` for an issue that doesn't exist yet at merge
  does nothing. That issue stays open, and its dependents wait forever. Check that the pull
  request's Development panel lists the issue before merging.
- The dispatcher names an open blocker nothing will finish (no `ready` or `building` label, and no
  open pull request that closes it) in its waiting comment on the dependent ticket.
- When publishing a set of tickets, apply **no** label unless the user asks: `ready` is the owner's
  sign-off that a ticket is safe to build, and only the owner's label counts. (The one exception:
  the nightly mutation run labels its own tests-only `mutation` tickets, which the factory builds after
  yours, [ADR-0051](../adr/0051-nightly-mutation-tickets.md), [ADR-0052](../adr/0052-more-mutation-tickets-behind-the-owners.md).)
- Once a ticket is labeled, don't edit its title or description; an edit by anyone but the owner
  removes `ready` until the owner rereads it.

## A batch: a spec and its tickets

A set of tickets cut from one spec (`to-spec`, then `to-tickets`) is a **batch**: publish the spec
as an issue first, then add every ticket as a GitHub sub-issue of it. When the last sub-issue
closes, the factory runs the batch retrospective and closes the spec
([ADR-0064](../adr/0064-factory-retro-per-batch.md)). So:

- The spec gets **no** label: never `ready`, since it isn't built itself, and no pull request
  says `Closes` it.
- **Add a sub-issue**: `gh api --method POST repos/brianpatterson/roundtable/issues/<spec>/sub_issues -F sub_issue_id=<ticket-db-id>`,
  with the ticket's database id as for a blocking edge (below). Sub-issues say which batch a
  ticket belongs to; blocking edges still decide the build order.
- Tickets published without a spec get no retrospective.
- **File a whole batch** with `scripts/file-batch.sh <dir>` (its header has the draft format): it
  files the spec and tickets, links the sub-issues, turns each ticket's `## Blocked by` section
  into blocking edges, and reads them back. `--dry-run` first. The `plan-step` skill drafts for it.

### Following up a retrospective

The retrospective opens one issue labeled `retro`. File each finding worth building as a sub-issue
of it, the same way: a factory ticket labeled `ready`, or, for work only a human can do (anything
in `.github/`, `.claude/` or `CLAUDE.md`), an issue that the hand-made pull request `Closes`. Open
that issue **before** the pull request merges. Comment on the findings you decline. The retro closes
itself when its last sub-issue closes, and never gets a retrospective of its own.

When one hand-made pull request applies every finding you accept, it can `Closes` the retro
itself instead, with no sub-issues: `/plan-step <retro>` does this (its step 7).

## Writing a ticket

Write the body with the headings of the issue forms in `.github/ISSUE_TEMPLATE/`, since the
implementer is written to expect them and won't build a ticket that lacks a clear problem and
testable acceptance criteria:

- **Feature** (`feature.yml`, label `enhancement`): Problem, User story, Acceptance criteria (one
  Given/When/Then per behavior), Modules touched, Design system components, Shared rules, Out of
  scope, Docs impact.
- **Bug** (`bug.yml`, label `bug`): Steps to reproduce, Expected, Actual, Sentry issue, Modules
  touched.

When cutting a spec into tickets, give every rule more than one ticket relies on (an order, a
display name, a day boundary) a single home, and say where it is:

- The first ticket to define a rule that others reuse names the rule's single home in **Shared
  rules**: the module, file and function or constant, so the factory builds it once and later
  tickets import it instead of writing it again.
- A ticket that changes such a rule names, in Shared rules, the tickets and the code that depend on
  it, so the change reaches every one of them.

For example, Round order (`GLOSSARY.md`) lives in one function in `packages/contract`:
`inRoundOrder` in `src/applications.ts`, which the web app and the API both use. In the Rounds
batch it was written three times before it got that home (#166), and the copies disagreed.

A follow-up ticket filed into a running batch (a bug a review turned up, say) names the existing
code it should build on, by file and function, even when its form (the bug form) has no Shared
rules heading: put it under Modules touched. Otherwise the factory writes it again: #275, filed
from #274's review, said nothing of #278's failed-statement lookup, and #279 wrote a second one
(retro #281).

A ticket that builds something a later ticket in the batch uses (a design-system component, an
endpoint, a helper) spells out the consumer's exact shape in its acceptance criteria: the full
list of options the picker will show, ungrouped items included, or the fields the page will read.
Otherwise the later ticket has to reopen it: in the Personas batch, `Select`'s option groups
(#256) required a label on every group, and the prep picker (#258) had to change the component to
put "No skill" before them. `/plan-step` checks every blocked ticket against its blockers this
way before filing (retro #300).

An API ticket whose endpoints a later web ticket calls also adds their typed-client calls, in
`packages/contract/src/client/index.ts`, and a case in `apps/api/test/client.test.ts` for each
response shape the web will decode. Its acceptance criteria name those calls and cases, and its
Modules touched lists both files. Otherwise the web ticket writes them outside its own Modules
touched: in the Forks and Comparisons batch, #408 wrote the Fork calls #405 left out, in the
batch's most expensive build, and #417's client test missed the documents list's `version`
(retro #422).

A ticket that says how to test a failure (a chunk that won't load, a service that's down) names a
seam the lint allows: a loader or service passed in as an argument, or a fake of it. Never
prescribe `vi.mock` or `vi.doMock`: `anti-slop/no-module-mocking` refuses both, so the factory has
to depart from the ticket. #760 asked for `vi.doMock` to fail mammoth's import, and its build passed
the converters in instead (retro #811).

A ticket whose code is the first to run a package under Vitest or Playwright (a converter, a parser)
says whether that needs config: check how the package resolves there before filing. The config files
(`apps/web/vite.config.ts`, `playwright.config.ts`) are Owner paths (`.github/factory/owner-paths`),
so a build that changes one stops for the owner. Have the owner make that change first, in a ticket
of their own that blocks this one, or say in the ticket that its pull request will be handed over.
#760 didn't foresee the alias mammoth needs under Vitest, and three tickets waited behind it for
about five hours (retro #811).

A ticket fits one build. One that moves or re-orders an existing page lists, under Modules touched,
the component tests and browser specs that read that page (`git grep` its headings and labels), with
a rough count. When several test files move and the ticket also adds behavior, give the move a ticket
of its own that blocks the behavior. New design-system components can be a ticket of their own too.
#830 put a page's new layout, an API change, two components and the Next step in one ticket: its
build broke about 85 existing tests, opened #837 as a draft, and the owner finished it (retro #843).

The factory never adds, removes or upgrades a package: its sandbox leaves `node_modules` and the
lockfile read-only ([ADR-0050](../adr/0050-factory-adds-no-dependencies.md)). If a ticket needs a new
dependency, say so to the user before publishing: a human adds it (with its `docs/dependencies.md`
row) first, and the ticket uses it. Otherwise the factory stops with `needs-info` and names it.

Add a **Blocked by** section listing blocking issues, and also record each edge as a native
dependency (below). Use `GLOSSARY.md` terms. Never paste user data into an issue.

## Conventions

- **Create an issue**: `gh issue create --title "..." --label enhancement --body-file <file>`
  (or a heredoc).
- **Read an issue**: `gh issue view <number> --comments`.
- **List issues**: `gh issue list --state open --json number,title,body,labels,comments --jq '[.[] | {number, title, body, labels: [.labels[].name], comments: [.comments[].body]}]'` with `--label` and `--state` filters as needed.
- **Comment on an issue**: `gh issue comment <number> --body "..."`
- **Apply / remove labels**: `gh issue edit <number> --add-label "..."` / `--remove-label "..."`
- **Close**: `gh issue close <number> --comment "..."`
- **Blocking edge**: `gh api --method POST repos/brianpatterson/roundtable/issues/<blocked>/dependencies/blocked_by -F issue_id=<blocker-db-id>`, where `<blocker-db-id>` is `gh api repos/brianpatterson/roundtable/issues/<n> --jq .id` (the database id, not the number). The dispatcher starts a ticket once every blocker is closed by a deployed pull request.

## Pull requests as a triage surface

**PRs as a request surface: no.** _(Set to `yes` if this repo treats external PRs as feature
requests; `/triage` reads this flag.)_

## When a skill says "publish to the issue tracker"

Create a GitHub issue, following "Writing a ticket" above.

## When a skill says "fetch the relevant ticket"

Run `gh issue view <number> --comments`.

## Wayfinding operations

Used by `/wayfinder`. The **map** is a single issue labelled `wayfinder:map`; its tickets are
GitHub sub-issues of it (or, where sub-issues aren't available, a task list in the map body plus
`Part of #<map>` atop each child), labelled `wayfinder:<type>` (`research`, `prototype`,
`grilling`, `task`). Blocking uses the native dependencies above. The frontier is the map's open
children with no open blocker and no assignee. Claim with `gh issue edit <n> --add-assignee @me`;
resolve by commenting the answer, closing, and appending a pointer to the map's decisions.
