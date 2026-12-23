# Factory glossary

The software factory's language: the words its agents, workflows, tickets and ADRs use for how
work gets built. The product's own words are in [`GLOSSARY.md`](../../GLOSSARY.md); a word that
means one thing here and another there is a bug in one of them. Terms marked _(planned)_ are
decided in an ADR but not built yet: until the pull request that builds one removes the mark, the
workflows are what's true.

- **Approval**: the Owner's go-ahead to build a Ticket, given by labeling it `ready`. Only the
  Owner's counts, except on a Mutation ticket, which the nightly run approves itself. Editing the
  Ticket afterwards voids it until the Owner gives it again. Not a Review: the reviewer never
  approves anything.
- **Attempt**: one try by an agent at one kind of repair on a pull request: fixing CI, Rework,
  or resolving a conflict with `main`. Each kind gets two, counted since the Owner last pushed
  (for a conflict, per commit of `main`); after the second comes a Hand-over. A Minor pass isn't
  one. Builds get two as well _(planned, ADR-0075)_.
- **Batch**: the Tickets of one Spec, built one at a time in Blocker order. It closes when its
  last Ticket does, which starts its Retro and the architecture review. With batches on
  (ADR-0082), its Tickets merge into its Batch branch, and its Batch pull request merges into
  `main` once, by the Owner, closing the Spec; opening that pull request starts its Retro and the
  architecture review of the Batch branch instead. A Work item numbered as its Spec: **collecting** while a Ticket of it
  is open, **gating** while its Batch pull request is checked and reviewed (the Owner's turn once
  it's reviewed), then **merged** and **Deployed**.
- **Batch branch** (ADR-0082): `batch/<spec>`, opened from `main` before the Spec's
  first build. Only the batch merger and the Owner write it. A Ticket of the Batch is **merged**
  once the batch merger has squash-merged its pull request there and closed it: that frees the
  build slot and counts as done for a Blocker in the same Batch, and the Ticket is Deployed when
  its Batch is.
- **Batch pull request** (ADR-0082): the Batch branch into `main`, labeled `batch`,
  opened once every Ticket of the Batch is closed.
- **Blocker**: an issue a Ticket waits on. The Ticket starts only once every Blocker's change is
  merged and Deployed.
- **Conductor** (ADR-0075): the one place that decides each Work item's next step,
  from what GitHub shows at that moment, and starts an Executor to take it.
- **Deployed**: a merged change is Deployed once a deploy that includes it has succeeded. Merged
  isn't Deployed: a deploy can fail, or be skipped.
- **Evidence**: what a Work item's past shows on GitHub, as dated events: commits and who wrote
  them, labels and other timeline events, the factory's marker comments and `factory` statuses,
  named Executor runs, and deploys. The Conductor's state, and the history test's record of what
  the factory did, are both read from it (`tools/conductor/evidence.ts`).
- **Executor** (ADR-0075): a run that takes one step for one Work item (a build, a CI
  fix, a review, a Rework, a conflict resolution, an answer to `@claude`) without deciding
  whether to. It refuses a step that would do harm on its own, whatever the Conductor decided.
- **Factory**: the agents and workflows that build Approved Tickets into pull requests, review
  and repair them, and learn from each Batch. The Owner merges.
- **Hand-over**: the factory giving a Work item to the Owner, saying why (`needs-human`) in a
  comment that mentions them. Nothing in the factory acts on it until the Owner hands it back by
  removing the label. The one exception: a Batch handed over only because the batch merger couldn't
  take `main` in is released once every Ticket is closed, when it no longer needs `main` (ADR-0128).
- **Minor pass**: Rework's one try at a Review whose findings are all minor. It isn't an
  Attempt, and pushing nothing just leaves the findings to the Owner, until the pull request
  merges and they become a Review follow-up.
- **Nit**: a Review finding that is optional. Nothing fixes or files it on its own; a **minor**
  finding is a change the reviewer asks for, fixed before the merge where it can be, and filed
  after unless the reviewer marked it `(no ticket)` (ADR-0107).
- **Mutation ticket**: a tests-only Ticket the nightly mutation run files and approves itself,
  for one file whose mutants no test kills. Built in its own lane, beside the Owner's Tickets,
  all at once while the hour's runs leave room, and none while two are Parked (ADR-0115,
  ADR-0123); its
  pull request merges itself when it changes only test files (ADR-0080), and removes no test
  whose kills the rest don't make (the killed-set check, ADR-0083). Its disable comments merge too
  once the Verifier can't kill the mutants they hide (ADR-0084).
- **Needs info**: a Ticket the implementer can't build as written, with its questions to the
  Owner. The Owner answers by editing the Ticket and giving Approval again.
- **Owner**: the repository's one human. Approves, answers, merges, and takes Hand-overs.
- **Owner path** (ADR-0074, ADR-0082): a file whose change never merges into a Batch without the
  Owner: what configures a gate, the supply chain, authentication, what runs in production, and
  the Conductor itself. Listed in `.github/factory/owner-paths`.
- **Parked** (ADR-0115): a Mutation ticket waiting on the Owner: handed over, waiting for
  answers, or its pull request reviewed and left to them by `mutation-merge.sh`. Two Parked stop
  new Mutation tickets until the Owner settles one.
- **Retro**: the review of how the factory built a Batch, from the trail its agents left, filed
  as one issue of fixes to the factory's environment.
- **Review**: the reviewer's verdict on a pull request's head commit: **ready** (no blocking
  findings) or **changes**. A pull request whose head has a ready Review is **reviewed**. Not an
  Approval.
- **Review follow-up**: the issue the factory files when a pull request merges with minor
  findings its last Review still lists (ADR-0101), except those marked `(no ticket)` (ADR-0107). Labeled `review-follow-up`, not `ready`: the
  Owner reads it and approves it, or closes it.
- **Rework**: the implementer answering a changes Review on one of the factory's pull requests.
- **Run limits**: what the Executors' guards allow before calling it a loop (ADR-0093): the same
  step on one commit twice, 20 runs for one Work item in 24 hours, and 25 runs in an hour or 150
  in a day for the factory. Past a Work item's limit it's handed over; past the factory's, a Stop.
- **Spec**: the issue that holds a roadmap step's design. Its sub-issues are the Tickets of its
  Batch.
- **Stop**: the factory stopped by its guards for starting too many Executor runs, shown by an open
  `factory-stopped` issue. Nothing starts until the Owner closes it (ADR-0093).
- **Ticket**: an issue the factory can build: a feature or a bug, written with the issue forms'
  headings, built into one pull request that closes it.
- **User report**: a Ticket filed from a user's report in the app. The report itself stays
  private: the factory reads it only while building, and never quotes it.
- **Verifier**: the agent in Review's `verify` job, between its two Stryker runs, that tries to write tests killing the mutants a
  Mutation pull request's disable comments hide. It decides nothing: Stryker does (ADR-0084).
- **Work item** (ADR-0075): a Ticket and its pull request, followed together from
  Approval to Deployed. A pull request with no Ticket (Dependabot's, the Owner's) is a Work item
  too, and so is a Batch (ADR-0082).
