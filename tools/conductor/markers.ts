// The strings the factory leaves on GitHub as evidence of a step: the first line of each marker
// comment a workflow leaves, and the `factory` status's descriptions. Named once here, with the
// exact strings the scripts in `.github/` write (`markers.test.ts` checks each still appears
// there). `evidence.ts` parses them, `act` writes the statuses and its own comments, and `gather`
// uses the markers only to pick out and trim the comments it keeps, parsing none of them. The rest of a comment's body that
// Evidence parses (the verdict heading, the `<sub>Commit` footer) stays in `evidence.ts`.

/** The CI fixer's comment after each Attempt (`attempt.sh`, ADR-0028). */
export const CI_FIX = '<!-- factory-ci-fix -->';

/** Rework's comment after each Attempt (`attempt.sh`, ADR-0037). */
export const REWORK = '<!-- factory-rework -->';

/** The second line of Rework's comment on its Minor pass, which isn't an Attempt (ADR-0053). */
export const REWORK_MINOR = '<!-- factory-rework-minor -->';

/** The conflict resolver's comment after each Attempt, naming the commit of `main` (ADR-0058). */
export const CONFLICT = '<!-- factory-conflict -->';

/** The reviewer's one comment, edited in place on every re-review (`post-review.sh`, ADR-0046). */
export const REVIEW = '<!-- factory-review -->';

/** The short comment a re-review that asks for changes posts (`post-review.sh`, ADR-0046). */
export const REVIEW_CHANGES = '<!-- factory-review-changes -->';

/** The dispatcher's comments on a Ticket (`dispatch.sh`, ADR-0047). */
export const DISPATCH = '<!-- factory-dispatch -->';

/**
 * The batch merger's comment that closes a Ticket merged into its Batch branch (`batch-merge.sh`,
 * ADR-0082); its next line is `Merged into batch/<spec> as <commit>, from #<pr>.`.
 */
export const BATCH_MERGED = '<!-- factory-batch-merged -->';

/**
 * `batch-update`'s own hand-over of a Batch whose branch can't take main in (`hand-over.sh`,
 * `batch-merge.sh`): the one hold that ends once every Ticket is closed (ADR-0128).
 */
export const BATCH_UPDATE = '<!-- factory-batch-update -->';

export const MARKERS = [
  CI_FIX,
  REWORK,
  REWORK_MINOR,
  CONFLICT,
  REVIEW,
  REVIEW_CHANGES,
  DISPATCH,
  BATCH_MERGED,
  BATCH_UPDATE,
];

// The Conductor's own comments (`act.ts`), which no script in `.github/factory/` writes, so they
// aren't in `MARKERS`, and `observe` reads neither: they report, and decide nothing.

/** The one comment on each Ticket (or pull request without one) with its state, reason and time (ADR-0075). */
export const STATE = '<!-- factory-state -->';

/** The Conductor's comment when it hands a Work item over or withdraws an Approval, with the reason. */
export const CONDUCTOR = '<!-- factory-conductor -->';

/** A minor finding's line in the reviewer's comment, as `post-review.sh` counts them (`1. **minor**`, marked `(no ticket)` or not). */
export const MINOR_FINDING = /^\s*([0-9]+\.|[-*]) \*\*minor\*\*/;

// The `factory` commit status's descriptions (ADR-0063): pending while the factory works on a
// commit, success when it's the Owner's turn. Review, Rework and `factory-status.sh` write them
// today, and `act` once the Conductor is wired; `evidence.ts` reads them back, so the word that is
// written and the word that is read are these constants (`markers.test.ts` checks each still
// appears in `.github/`).

/** The start of every pending description. */
export const WORKING = 'Working: ';

/** The start of every success description. */
export const DONE = 'Done: ';

/** The end of a success description that hands the pull request to the Owner. */
export const YOUR_TURN = ', your turn';

/** Review starting on a commit (`review.yml`), and `act` while the state is `reviewing`. */
export const REVIEWING = `${WORKING}reviewing`;

/** Rework starting an Attempt (`rework.yml`: `Working: reworking, attempt 1 of 2`). */
export const REWORKING = `${WORKING}reworking`;

/** Rework starting its Minor pass (`rework.yml`, ADR-0053). */
export const FIXING_MINOR = `${WORKING}fixing the minor findings`;

/** A Review that ended, with Rework deciding what's next (`factory-status.sh`). */
export const REVIEWED = `${WORKING}reviewed`;

/** A ready Review (`factory-status.sh`, `act`), with or without minor findings after it. */
export const READY_FOR_YOU = `${DONE}ready for you`;

/** A ready Review's minor findings, after `READY_FOR_YOU` (`factory-status.sh`, `act`). */
export const WITH_MINOR = ', with minor findings';

/** A Review that asked for changes (`factory-status.sh`, `act`). */
export const CHANGES_NEEDED = `${DONE}changes needed`;

/** Rework's Minor pass ending (`rework.yml`): still a ready Review, but not the end of one. */
export const MINOR_YOURS = `${READY_FOR_YOU}; the minor findings are yours`;

/** The descriptions `evidence.ts` reads, each written by a workflow under `.github/`. */
export const STATUS_WORDS = [
  REVIEWING,
  REWORKING,
  FIXING_MINOR,
  REVIEWED,
  READY_FOR_YOU,
  `${READY_FOR_YOU}${WITH_MINOR}`,
  `${CHANGES_NEEDED}${YOUR_TURN}`,
  MINOR_YOURS,
];

/** Whether a comment body begins with one of the markers. */
export const isMarked = (body: string): boolean =>
  MARKERS.some((marker) => body.startsWith(marker));
