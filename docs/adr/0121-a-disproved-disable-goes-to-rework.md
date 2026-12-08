# 0121. Send a disable comment the check disproves to Rework, not the Owner

- **Status:** Accepted
- **Date:** 2026-12-08
- **Amends:** [ADR-0084](0084-verify-stryker-disables.md) (what a failed disable check leads to)

## Context

On pull request #614 (`logging.ts`, #609), the disable verifier showed that one of two disable
comments was wrong. A log at level None still reads its message before pino's silent method,
so a prototype-less object throws. Stryker confirmed that its test kills the mutant. The
check set `stryker-disables` to failure. The review, which runs after the check but never saw
its verdict, said ✅ Ready, and `mutation-merge.sh` handed the pull request to the Owner. The
fix (remove the comment, add the verifier's test) is the kind of change Rework makes on its own.

## Options considered

1. **Leave it with the Owner.** The Owner then does by hand what Rework can do.
2. **Have `mutation-merge.sh` start Rework itself.** It would need its own findings text, and it
   would duplicate the Conductor's Attempt counting.
3. **Give the review the check's verdict, and make a disproved comment a blocking finding.**
   Chosen. A Changes needed review already starts Rework, with two Attempts, and hands over after
   them.

## Decision

Review's `verify` job sums up its two Stryker verdicts and the verifier's notes. The review reads
that summary as `./mutation/disables.md`. In `reviewer.md`, a comment the check disproves is a
**blocking** finding, with the fix its line calls for:

- a hidden mutant `Killed` or `Timeout`: remove the comment and add a test for the behavior the
  verifier's note names;
- a comment that hides nothing: remove it;
- a mutant hidden outside every comment's lines: move the `restore`.

A mutant `RuntimeError`, `CompileError` or missing from the report, or a run with no verdict, is no
evidence either way, and raises nothing. `mutation-merge.sh` now hands a pull request with a failed
check to the Owner only when its review passed anyway, which happens only in those cases.
Otherwise it waits for Rework.

## Consequences

- A comment disproved with a test goes back through Rework and the review, not to the Owner.
- A check that timed out, or whose mutants errored, still goes to the Owner, as before.
- Nothing from a suspicious verifier run reaches the review. That run is still handed over
  (ADR-0029).
