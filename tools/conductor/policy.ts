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
   * The dispatch budget, in Executor starts in any 24 hours (ADR-0076). The Executors' guards
   * enforce it; `decide` only stops asking at the same numbers.
   */
  readonly budget: {
    readonly item: number;
    readonly all: number;
  };
  /**
   * The nightly lane's share of `budget.all` (ADR-0080): the Conductor starts nothing for a
   * Mutation ticket's Work item once the factory has made this many Executor starts in 24 hours,
   * so the rest are the Owner's. The Executors' guards don't read it: their cap stays `budget.all`.
   */
  readonly nightlyBudget: number;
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
  budget: { item: 20, all: 60 },
  nightlyBudget: 40,
  batches: false,
};
