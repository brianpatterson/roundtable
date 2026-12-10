// Every number the Conductor decides by (ADR-0075): `decide` has none of its own. Changing one is
// changing what the factory does, so each says where it came from.

export interface Policy {
  /** Attempts of each kind before a Hand-over: since the last human push, or per commit of `main`. */
  readonly attempts: {
    readonly ciFix: number;
    readonly rework: number;
    readonly conflict: number;
  };
  /** Rework's Minor passes since the last human push, which aren't Attempts (ADR-0053). */
  readonly minorPasses: number;
  /** Builds of a Ticket that ended without a pull request, since its Approval, before a Hand-over (ADR-0075). */
  readonly builds: number;
  /** Minutes a Ticket may be `building` with no build run seen and no pull request (ADR-0047). */
  readonly staleBuildMinutes: number;
  /** Minutes a merge may go without being Deployed before a Hand-over (ADR-0075). */
  readonly undeployedMinutes: number;
  /** The sweeper's thresholds (ADR-0040), in minutes. */
  readonly stale: {
    /** From the head's commit to the first check on it. */
    readonly ciStart: number;
    /** A check queued or running. */
    readonly ciRun: number;
    /** From a CI failure the CI fixer has answered to a Hand-over, when nothing changed. */
    readonly ciFix: number;
    /** From CI passing, when the reviewer has run and left no Review of the head. */
    readonly review: number;
    /** From a `changes` Review Rework has answered, when nothing changed. */
    readonly rework: number;
    /** From a batch merger's run on a reviewed head, when the Ticket's pull request is still open (ADR-0082). */
    readonly batchMerge: number;
  };
  /** Reruns of a check that ended neither passing nor failing (cancelled, timed out) before a Hand-over. */
  readonly reruns: number;
  /**
   * The run limits (ADR-0093), which the Executors' guards enforce from `.github/factory/limits.sh`
   * (`test-conductor-wiring.sh` checks they match). `decide` doesn't stop asking at them, so the
   * guard sees the run past a limit and hands the Work item over, or stops the factory; `why` shows
   * each count beside its limit. Each is the most allowed, the run being started included: runs of
   * one name (kind, Work item, commit), and runs for one Work item in 24 hours, since the Owner last
   * handed it back; runs in all in 60 minutes and in 24 hours, since the last stop ended.
   */
  readonly limits: {
    readonly repeat: number;
    readonly item: number;
    readonly hour: number;
    readonly day: number;
  };
  /**
   * The nightly lane's room in the hour (ADR-0123): it builds every Mutation ticket at once, but
   * starts one only while the factory's Executor runs in the last 60 minutes, plus `perBuild` for
   * each Mutation build starting in the same pass (this one included), stay at or under `hour`. So
   * Mutation work leaves the rest of `limits.hour` to the Owner's Tickets and never stops the
   * factory itself.
   */
  readonly mutations: {
    readonly hour: number;
    readonly perBuild: number;
  };
  /**
   * The `FACTORY_BATCHES` switch (ADR-0082), the one setting that isn't a number: on, a Spec's first
   * build opens its Batch branch. `main.ts` reads it from the environment; off, a Batch branch that
   * already exists still collects its Spec's Tickets.
   */
  readonly batches: boolean;
}

export const policy: Policy = {
  attempts: { ciFix: 2, rework: 2, conflict: 2 },
  minorPasses: 1,
  builds: 2,
  staleBuildMinutes: 90,
  undeployedMinutes: 3 * 60,
  // review: Review's disable check (up to 45 minutes) runs before the reviewer (ADR-0084, ADR-0085).
  stale: { ciStart: 30, ciRun: 90, ciFix: 120, review: 90, rework: 120, batchMerge: 30 },
  reruns: 1,
  limits: { repeat: 2, item: 20, hour: 25, day: 150 },
  // About what a Mutation ticket's first hour takes: its build, Review, and a CI fix or Rework
  // (ADR-0123). 15 of the hour's 25 leaves 10 for the Owner's Tickets and the follow-ups.
  mutations: { hour: 15, perBuild: 4 },
  batches: false,
};
