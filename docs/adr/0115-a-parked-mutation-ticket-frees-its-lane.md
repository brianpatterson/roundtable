# 0115. Let one Mutation ticket waiting on the Owner free its lane, and hold the lane at two

- **Status:** Accepted
- **Date:** 2026-12-07
- **Amends:** [ADR-0080](0080-mutation-tickets-in-parallel-and-merged-by-the-factory.md) (a
  Mutation ticket holds its lane until it's merged)

## Context

The nightly lane builds one Mutation ticket at a time, and each holds the lane until its pull
request merges ([ADR-0080](0080-mutation-tickets-in-parallel-and-merged-by-the-factory.md)). Most
merge themselves. Some don't, and wait on the Owner: a pull request outside `mutation-merge.sh`'s
scope, a disable comment the Verifier killed ([ADR-0084](0084-verify-stryker-disables.md)), or a
Verifier that hasn't finished in time. On 2026-12-07 #588's pull request (#594) held the lane all
afternoon, with its Verifier queued for two and a half hours, and #589 to #592 waited behind it.
They are tests for other files, and nothing in them depends on #588.

A Mutation ticket handed over (`needs-human`) or waiting for answers (`needs-info`) already holds
nothing, as every Work item that waits on the Owner (ADR-0075), and there's no limit on how many
can. One reviewed and left to the Owner to merge still holds the lane.

One stuck Mutation ticket is usually that ticket's problem. Two at once usually aren't: the same
gate refusing every pull request, the Verifier broken, a runner shortage. Then letting more
through only piles up more pull requests for the Owner.

## Options considered

1. **Keep it as it is.** One reviewed Mutation pull request the Owner hasn't merged stops the
   lane, and any number handed over don't.
2. **Free the lane for anything waiting on the Owner, with no limit.** Simple, but a failure that
   hits every ticket hands the Owner a new pull request each time.
3. **Free it for one, and hold it at two, counted "in a row".** The lane holds only when the last
   two Mutation tickets to leave it both waited on the Owner; one that merged in between resets
   it. The Conductor decides from what GitHub shows now, so it would have to rebuild that order
   from the Evidence on every pass.
4. **Free it for one, and hold it at two waiting at once.** The same, counted from the Work items
   open now: two Mutation tickets waiting on the Owner hold the lane, whatever merged between
   them. It starts again as soon as the Owner settles one.

## Decision

Option 4.

- **Parked.** A Mutation ticket (in the nightly lane, open) is Parked while it waits on the
  Owner: handed over (`needs-human`), waiting for answers (`needs-info`), or its pull request
  reviewed and the Owner's turn. In the Conductor that's the state `reviewed`, `needs-human` or
  `needs-info`. In `dispatch.sh` it's `held`, or the `factory` status on the head of an open pull
  request that closes it is success: the factory is done and it's the Owner's turn
  ([ADR-0063](0063-factory-status-check.md)).
- **One Parked frees the lane.** A Parked Mutation ticket holds no slot, so the next Mutation
  ticket builds beside it.
- **Two Parked hold it.** While two or more are Parked, no Mutation ticket starts, and the ones
  waiting say which tickets wait on the Owner. The Owner's lane is unaffected.
- Both the Conductor's `decide` and `dispatch.sh` (the sweep, the gate and the build Executor's
  `--verify`) apply it.

## Consequences

- A Mutation ticket that needs the Owner no longer stops the others, and a problem that hits
  every one stops the lane at its second pull request.
- Handed-over Mutation tickets now count: two of them hold the lane, where before none did. A
  forgotten one means the next to wait on the Owner holds the lane.
- A pull request `mutation-merge.sh` is about to merge is `reviewed` for one Conductor pass, so
  the next Mutation ticket can start a pass early. Its build and the merge touch different
  files, and the merge doesn't wait on the build.
- Revisit if two Parked tickets turn out to be common for reasons that aren't systemic. Then the
  limit could rise, or the rule could switch to Option 3.
