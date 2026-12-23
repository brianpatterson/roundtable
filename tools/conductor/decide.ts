// decide(states, policy): every open Work item's state named, its next step, and the reason in one
// sentence (ADR-0075, ADR-0076). Pure: the time is each state's `at`, and every number is the
// policy's. It decides; `act` writes.

import type { Policy } from './policy.ts';
import type { RunKind } from './run-name.ts';
import type {
  BatchState,
  BlockerState,
  CheckState,
  Fact,
  FinishedRun,
  PullRequestState,
  Ready,
  RunsState,
  TicketState,
  WorkItemState,
} from './state.ts';

/** The states a Work item can be in (README.md, ADR-0075 as amended by ADR-0076). */
export const STATES = [
  'waiting',
  'building',
  'needs-info',
  'checking',
  'fixing',
  'reviewing',
  'reworking',
  'resolving',
  'reviewed',
  'merged',
  'deployed',
  'needs-human',
  // A Batch's (ADR-0082): its Tickets building into its Batch branch, then its Batch pull request
  // checked and reviewed; then `merged` and `deployed`, as a Ticket.
  'collecting',
  'gating',
] as const;

export type StateName = (typeof STATES)[number];

/** What `act` does for a Work item. */
export type Action =
  | { readonly type: 'nothing' }
  | {
      readonly type: 'start';
      readonly executor: RunKind;
      /** The Work item's number: the Ticket's, or the pull request's when there's no Ticket. */
      readonly item: number;
      /** The head it's started for; `null` before there's a pull request. */
      readonly head: string | null;
      /** Which Attempt of its kind this is; `null` for a run that isn't one (a review, a mention, the Minor pass). */
      readonly attempt: number | null;
      /** Rework's Minor pass (ADR-0053). */
      readonly minor: boolean;
    }
  /** Label it `needs-human` (and take `building` off a Ticket), saying why. */
  | { readonly type: 'hand-over'; readonly reason: string }
  /** Take the Owner's `ready` off a Ticket, saying why. */
  | { readonly type: 'withdraw'; readonly reason: string }
  /** Rerun the checks on the head that ended neither passing nor failing. */
  | { readonly type: 'rerun'; readonly head: string; readonly checks: readonly string[] };

export interface Decision {
  readonly number: number;
  readonly state: StateName;
  readonly action: Action;
  /** One plain sentence: what it waits for, and what the Owner can do when it waits on them. */
  readonly reason: string;
  /**
   * Set when it waits on the Owner without being handed over: a pull request the factory doesn't
   * look after (`UNSWEPT`), so its `factory` status says it's their turn (ADR-0063).
   */
  readonly ownersTurn?: true;
  /**
   * Set on a Ticket whose pull request merged into its Batch branch (ADR-0082): it no longer holds
   * the build slot or `building`, and is Deployed when its Batch is.
   */
  readonly batched?: true;
}

/**
 * The state an Executor's run puts its Work item in while it's queued or running. The batch
 * merger's keep the state it was started in.
 */
const RUNNING: Readonly<Partial<Record<RunKind, StateName>>> = {
  build: 'building',
  'ci-fix': 'fixing',
  review: 'reviewing',
  rework: 'reworking',
  conflict: 'resolving',
};

/** Whether a pull request merges into a Batch branch rather than `main` (ADR-0082). */
const intoBatch = (pr: PullRequestState): boolean => pr.base.startsWith('batch/');

/** Any finished run of the last 24 hours: the only ones the state holds. */
const EVER = new Date(0).toISOString();

/**
 * The states in which one of the Owner's Tickets holds their lane's build slot (ADR-0047, ADR-0080):
 * from its build until it's Deployed. A Mutation ticket holds no slot (ADR-0123).
 */
const IN_FLIGHT: readonly StateName[] = [
  'building',
  'checking',
  'fixing',
  'reviewing',
  'reworking',
  'resolving',
  'reviewed',
  'merged',
];

/** The states in which a Mutation ticket is Parked whatever its pull request shows (ADR-0115). */
const WAITING_ON_OWNER: readonly StateName[] = ['needs-human', 'needs-info'];

/** The status `mutation-merge.sh` sets on a head it leaves to the Owner (ADR-0115). */
const LEFT_TO_OWNER = 'mutation-merge';

/** How many Parked Mutation tickets hold the nightly lane: two suggest the factory, not a Ticket. */
const PARKED_LIMIT = 2;

const NOTHING: Action = { type: 'nothing' };

/** Check conclusions that count as passing. */
const PASSING = ['success', 'skipped', 'neutral'];

const short = (sha: string): string => sha.slice(0, 7);

/** Whether two names for a commit, full or abbreviated, are the same commit. */
const sameCommit = (a: string, b: string): boolean =>
  a !== '' && b !== '' && (a.startsWith(b) || b.startsWith(a));

const minutesBetween = (from: string, to: string): number =>
  Math.floor((Date.parse(to) - Date.parse(from)) / 60_000);

const refs = (numbers: readonly number[]): string => numbers.map((n) => `#${n}`).join(', ');

const latest = (times: readonly string[]): string =>
  times.reduce((a, b) => (Date.parse(a) >= Date.parse(b) ? a : b));

const earliest = (times: readonly string[]): string =>
  times.reduce((a, b) => (Date.parse(a) <= Date.parse(b) ? a : b));

const decision = (number: number, state: StateName, action: Action, reason: string): Decision => ({
  number,
  state,
  action,
  reason,
});

const wait = (number: number, state: StateName, reason: string): Decision =>
  decision(number, state, NOTHING, reason);

/** A wait on the Owner for a pull request the factory doesn't look after (`UNSWEPT`). */
const yours = (number: number, state: StateName, reason: string): Decision => ({
  ...wait(number, state, reason),
  ownersTurn: true,
});

const handOver = (number: number, reason: string): Decision =>
  decision(number, 'needs-human', { type: 'hand-over', reason }, reason);

interface Start {
  readonly executor: RunKind;
  readonly head: string | null;
  readonly attempt: number | null;
  readonly minor?: boolean;
}

const start = (number: number, state: StateName, run: Start, reason: string): Decision =>
  decision(
    number,
    state,
    {
      type: 'start',
      executor: run.executor,
      item: number,
      head: run.head,
      attempt: run.attempt,
      minor: run.minor ?? false,
    },
    reason,
  );

/** One Work item's decision, and whether it waits only for the build slot. */
interface Pending {
  readonly decision: Decision;
  /** Set when it would start its first build if no other Ticket held the slot. */
  readonly wantsSlot: Ready | null;
  /**
   * Set on a Batch whose branch is to open before its first build (ADR-0082): its Spec, and its
   * decision once one of its Tickets is next to build, which then waits for the branch.
   */
  readonly opens?: { readonly spec: number; readonly decision: Decision };
}

const settled = (decision: Decision): Pending => ({ decision, wantsSlot: null });

/** What one Work item sees of the rest, and of the time. */
interface Context {
  readonly state: WorkItemState;
  readonly policy: Policy;
  readonly runs: RunsState | null;
}

/** This Work item's finished runs of `kind` for `head`, created at or after `since`. */
function taken(context: Context, kind: RunKind, head: string | null, since: string): FinishedRun[] {
  return (context.runs?.finished ?? []).filter(
    (run) =>
      run.kind === kind &&
      (head === null || (run.sha !== null && sameCommit(head, run.sha))) &&
      Date.parse(run.createdAt) >= Date.parse(since),
  );
}

/** Whether `needs-human` is on the Ticket or the pull request. */
const handedOver = (ticket: TicketState | null, pr: PullRequestState | null): boolean =>
  ticket?.held === 'needs-human' || (pr?.labels.includes('needs-human') ?? false);

/**
 * A pull request labeled neither `factory` nor `autofix` (Dependabot's own) is the Owner's, as the
 * sweeper leaves it (ADR-0040): the factory reviews it, but neither hands it over nor reruns it.
 */
const UNSWEPT =
  'and the factory looks after only pull requests labeled `factory` or `autofix`, so it is yours';

const DEPENDABOT_REBASES =
  'It conflicts with main, and Dependabot rebases its own pull request when that happens, usually within minutes, so if its head stays put you can comment `@dependabot rebase` on it, but a push of your own to the branch would stop Dependabot rebasing it from then on.';

const HELD =
  'It is labeled `needs-human`, so it waits for you: settle what it needs, then remove the label to hand it back to the factory.';

function merged(
  context: Context,
  held: boolean,
  merge: { readonly commit: string; readonly at: string; readonly deployed: Fact<boolean> },
): Decision {
  const { number, at } = context.state;

  if (merge.deployed.known && merge.deployed.value)
    return wait(
      number,
      'deployed',
      `Its merge ${short(merge.commit)} is Deployed, so nothing is left to do.`,
    );

  if (held) return wait(number, 'needs-human', HELD);

  if (!merge.deployed.known) {
    return wait(
      number,
      'merged',
      `It merged as ${short(merge.commit)}, and whether a deploy includes it couldn't be read (${merge.deployed.missing}), so the factory waits to read it again.`,
    );
  }

  const minutes = minutesBetween(merge.at, at);

  if (minutes >= context.policy.undeployedMinutes) {
    return handOver(
      number,
      `Its merge ${short(merge.commit)} is not Deployed ${minutes} minutes after it merged, so it is yours: find why the Deploy workflow hasn't shipped it, then remove \`needs-human\`.`,
    );
  }

  return wait(
    number,
    'merged',
    `It merged as ${short(merge.commit)} and waits for a deploy to include it.`,
  );
}

/** A Ticket before its pull request. */
function beforePullRequest(context: Context, ticket: TicketState): Pending {
  const { number, at } = context.state;
  const { policy } = context;

  if (ticket.held === 'needs-human') return settled(wait(number, 'needs-human', HELD));

  if (ticket.held === 'needs-info') {
    return settled(
      wait(
        number,
        'needs-info',
        'It waits for your answers (`needs-info`): answer the questions on it, then label it `ready` again.',
      ),
    );
  }

  // A Spec is built through its Tickets, never itself, `ready` or not: an Approval on it holds no
  // slot and starts nothing.
  if (ticket.spec) {
    return settled(
      wait(
        number,
        'waiting',
        'It is a Spec: the factory builds its sub-issues, its Tickets, never the Spec itself, so label each Ticket `ready` instead and take `ready` off this one.',
      ),
    );
  }

  const ready = ticket.ready;

  if (ready !== null && ready.approved && ready.voided) {
    const reason =
      'Its title or description was edited by someone else after you labeled it `ready`, so the factory takes the label off: reread it, and label it `ready` again if it should still be built.';

    return settled(decision(number, 'waiting', { type: 'withdraw', reason }, reason));
  }

  if (ticket.building !== null) {
    // Builds count while it's `building`: `act` takes the label off when it hands a Ticket over, so
    // one the Owner hands back starts counting again.
    const failed = taken(context, 'build', null, ticket.building.since).length;

    if (failed >= policy.builds) {
      return settled(
        handOver(
          number,
          `Its build ended without a pull request ${failed} times, so it is yours: read the build runs, settle what stopped them, then remove \`needs-human\` to have it built again.`,
        ),
      );
    }

    if (ready === null || !ready.approved) {
      return settled(
        wait(
          number,
          'waiting',
          'It is `building` but no longer labeled `ready` by you, so the factory starts nothing more for it: label it `ready` again to have it built.',
        ),
      );
    }

    if (failed > 0) {
      return settled(
        start(
          number,
          'building',
          { executor: 'build', head: null, attempt: failed + 1 },
          `Its build ended without a pull request, so the factory builds it again (attempt ${failed + 1} of ${policy.builds}).`,
        ),
      );
    }

    const minutes = minutesBetween(ticket.building.since, at);

    if (minutes > policy.staleBuildMinutes) {
      return settled(
        handOver(
          number,
          `The factory started building it ${minutes} minutes ago and no build run or pull request has appeared, so it is yours: check the build, then remove \`needs-human\` to have it built again.`,
        ),
      );
    }

    return settled(
      wait(number, 'building', 'The factory started building it and waits for the build run.'),
    );
  }

  if (ready === null || !ready.approved) {
    return settled(
      wait(
        number,
        'waiting',
        "It isn't approved: label it `ready` yourself to have the factory build it.",
      ),
    );
  }

  if (!ticket.blockers.known) {
    return settled(
      wait(
        number,
        'waiting',
        `Its Blockers couldn't be read (${ticket.blockers.missing}), so the factory waits to read them again.`,
      ),
    );
  }

  const blockers = ticket.blockers.value;
  const unmerged = blockers.filter((blocker) => blocker.status === 'unmerged');

  if (unmerged.length > 0) {
    return settled(
      handOver(
        number,
        `${refs(unmerged.map((blocker) => blocker.number))} closed without a merged pull request, so the plan may have changed and it is yours: remove that dependency if this should still be built, then remove \`needs-human\`.`,
      ),
    );
  }

  // A Blocker merged into this Ticket's own Batch is done: they deploy together (ADR-0082).
  const inBatch = (blocker: BlockerState): boolean =>
    blocker.status === 'merged' && blocker.batch !== null && blocker.batch === ticket.batch?.spec;

  const waitingOn = blockers.filter(
    (blocker) =>
      !inBatch(blocker) &&
      (blocker.status === 'open' || !blocker.deployed.known || !blocker.deployed.value),
  );

  if (waitingOn.length > 0) {
    const held = waitingOn.filter((blocker) => blocker.status === 'open' && blocker.held !== null);

    const idle = waitingOn.filter(
      (blocker) =>
        blocker.status === 'open' &&
        blocker.held === null &&
        !blocker.labels.some((label) => label === 'ready' || label === 'building'),
    );

    const parts = [
      `It is blocked by ${refs(waitingOn.map((blocker) => blocker.number))}, until each is merged and Deployed`,
      ...(held.length === 0
        ? []
        : [
            `${held.map((blocker) => `#${blocker.number} (\`${blocker.held ?? ''}\`)`).join(', ')} waits on you, so settle each first`,
          ]),
      ...(idle.length === 0
        ? []
        : [
            `nothing will finish ${refs(idle.map((blocker) => blocker.number))}, which has no \`ready\` or \`building\` label, so label each \`ready\` or, if its work is already merged, remove the dependency and close the issue`,
          ]),
    ];

    return settled(wait(number, 'waiting', `${parts.join('; ')}.`));
  }

  return {
    decision: start(
      number,
      'building',
      { executor: 'build', head: null, attempt: 1 },
      'Nothing blocks it, so the factory starts building it.',
    ),
    wantsSlot: ready,
  };
}

/** An open pull request: its CI, its Review, its conflicts. */
function onPullRequest(
  context: Context,
  ticket: TicketState | null,
  pr: PullRequestState,
): Decision {
  const { number } = context.state;
  const { policy } = context;

  if (handedOver(ticket, pr)) return wait(number, 'needs-human', HELD);

  if (!pr.head.known || !pr.headAt.known) {
    return wait(
      number,
      'checking',
      `Its head couldn't be read (${pr.head.known ? 'its time' : pr.head.missing}), so the factory waits to read it again.`,
    );
  }

  const head = pr.head.value;
  const sha = short(head);
  const factory = pr.labels.includes('factory');
  const fixable = factory || pr.labels.includes('autofix');
  const attempts = pr.attempts;

  if (pr.mergeable.known && pr.mergeable.value === 'CONFLICTING') {
    // Dependabot rebases its own pull request when it conflicts, but only while every commit is
    // its own: a merge of main pushed by anyone else stops that, and the next merge to main
    // conflicts it again (#349). So nobody touches the branch.
    if (pr.dependabotOnly) {
      return yours(number, 'checking', DEPENDABOT_REBASES);
    }

    // The resolver merges only main (ADR-0058); teaching it Batch branches waits (ADR-0082).
    if (fixable && intoBatch(pr)) {
      return handOver(
        number,
        `It conflicts with ${pr.base}, and the factory resolves conflicts only with main, so it is yours: merge ${pr.base} into the branch and resolve it, then remove \`needs-human\`.`,
      );
    }

    if (!fixable) {
      return yours(
        number,
        'checking',
        `It conflicts with main, ${UNSWEPT}: merge main into the branch and resolve it.`,
      );
    }

    if (!factory) {
      return handOver(
        number,
        'It conflicts with main, and the factory resolves conflicts only on its own pull requests, so it is yours: merge main into the branch and resolve it, then remove `needs-human`.',
      );
    }

    if (!attempts.known) {
      return wait(
        number,
        'resolving',
        `It conflicts with main, and its Attempts couldn't be read (${attempts.missing}), so the factory waits to read them again.`,
      );
    }

    const main = context.state.main;

    // Attempts count per commit of main; when main can't be read, the most made for any.
    const tried = main.known
      ? attempts.value.conflict
          .filter((entry) => sameCommit(entry.main, main.value))
          .reduce((sum, entry) => sum + entry.count, 0)
      : Math.max(0, ...attempts.value.conflict.map((entry) => entry.count));

    const against = main.known ? `main at ${short(main.value)}` : 'main';

    if (tried >= policy.attempts.conflict) {
      return handOver(
        number,
        `The factory tried ${tried} times to resolve its conflict with ${against} and it still conflicts, so it is yours: merge main into the branch and resolve it, then remove \`needs-human\`.`,
      );
    }

    // The resolver merges only a main CI passed on (ADR-0058): a broken one would fail the branch
    // too. CI finishing on main wakes the Conductor. Unknown (not read) doesn't hold it up: the
    // resolver's own job checks again.
    const ci = context.state.mainCi;

    if (ci.known && ci.value !== 'passed') {
      return wait(
        number,
        'resolving',
        `It conflicts with ${against}, whose CI ${ci.value === 'running' ? "hasn't finished" : 'failed'}, so the factory waits for CI to pass on main before resolving it.`,
      );
    }

    return start(
      number,
      'resolving',
      { executor: 'conflict', head, attempt: tried + 1 },
      `It conflicts with ${against}, so the factory starts the conflict resolver (attempt ${tried + 1} of ${policy.attempts.conflict}).`,
    );
  }

  if (pr.mergeable.known && pr.mergeable.value === 'UNKNOWN') {
    return wait(
      number,
      'checking',
      'GitHub is still working out whether it conflicts with main, so the factory waits for it.',
    );
  }

  if (!pr.checks.known) {
    return wait(
      number,
      'checking',
      `Its checks couldn't be read (${pr.checks.missing}), so the factory waits to read them again.`,
    );
  }

  return checks(context, pr, { head, sha, factory, fixable, checks: pr.checks.value });
}

interface Head {
  readonly head: string;
  readonly sha: string;
  readonly factory: boolean;
  readonly fixable: boolean;
  readonly checks: readonly CheckState[];
}

function checks(
  context: Context,
  pr: PullRequestState,
  { head, sha, factory, fixable, checks: list }: Head,
): Decision {
  const { number, at } = context.state;
  const { policy } = context;
  const attempts = pr.attempts;

  // A skipped check is a workflow some other event started whose job didn't apply (a label added
  // starts Review's): CI's own checks can still be a second away, so it hasn't started yet.
  if (list.every((check) => check.conclusion === 'skipped')) {
    const minutes = pr.headAt.known ? minutesBetween(pr.headAt.value, at) : 0;

    if (minutes > policy.stale.ciStart) {
      if (!fixable) {
        return yours(
          number,
          'checking',
          `No CI run has started on its head ${sha} in ${minutes} minutes, ${UNSWEPT}: push again or start CI.`,
        );
      }

      return handOver(
        number,
        `No CI run has started on its head ${sha} in ${minutes} minutes, so it is yours: push again or start CI, then remove \`needs-human\`.`,
      );
    }

    return wait(number, 'checking', `It waits for CI to start on ${sha}.`);
  }

  const running = list.filter((check) => check.status !== 'completed');

  if (running.length > 0) {
    const minutes = minutesBetween(earliest(running.map((check) => check.startedAt)), at);

    if (minutes > policy.stale.ciRun) {
      if (!fixable) {
        return yours(
          number,
          'checking',
          `CI has been running on ${sha} for ${minutes} minutes, ${UNSWEPT}: cancel or rerun it.`,
        );
      }

      return handOver(
        number,
        `CI has been running on ${sha} for ${minutes} minutes, so it is yours: cancel or rerun it, then remove \`needs-human\`.`,
      );
    }

    return wait(number, 'checking', `CI is running on ${sha}.`);
  }

  const failed = list.filter((check) => check.conclusion === 'failure');

  if (failed.length > 0) {
    if (!fixable) {
      return yours(
        number,
        'checking',
        `CI failed on ${sha}, ${UNSWEPT}: push a fix, or label it \`autofix\` to have the factory fix it.`,
      );
    }

    if (!attempts.known) {
      return wait(
        number,
        'fixing',
        `CI failed on ${sha}, and its Attempts couldn't be read (${attempts.missing}), so the factory waits to read them again.`,
      );
    }

    const tried = attempts.value.ciFix;

    if (tried >= policy.attempts.ciFix) {
      return handOver(
        number,
        `The factory tried ${tried} times to fix CI and it still fails on ${sha}, so it is yours: push a fix yourself, which resets the count, and remove \`needs-human\`.`,
      );
    }

    const failedAt = latest(failed.map((check) => check.completedAt ?? check.startedAt));

    if (taken(context, 'ci-fix', head, failedAt).length > 0) {
      const minutes = minutesBetween(failedAt, at);

      if (minutes > policy.stale.ciFix) {
        return handOver(
          number,
          `The CI fixer ran on ${sha} and CI still fails ${minutes} minutes later with nothing new pushed, so it is yours: push a fix, then remove \`needs-human\`.`,
        );
      }

      return wait(
        number,
        'fixing',
        `The CI fixer has run on ${sha}, and the factory waits for what it pushed or reran.`,
      );
    }

    return start(
      number,
      'fixing',
      { executor: 'ci-fix', head, attempt: tried + 1 },
      `CI failed on ${sha}, so the factory starts the CI fixer (attempt ${tried + 1} of ${policy.attempts.ciFix}).`,
    );
  }

  const ended = list.filter((check) => !PASSING.includes(check.conclusion ?? ''));

  if (ended.length > 0) {
    const how = [
      ...new Set(ended.map((check) => `\`${check.conclusion ?? 'no conclusion'}\``)),
    ].join(', ');

    if (!fixable) {
      return yours(number, 'checking', `CI ended ${how} on ${sha}, ${UNSWEPT}: rerun it.`);
    }

    if (ended.some((check) => check.runs > policy.reruns)) {
      return handOver(
        number,
        `CI ended ${how} on ${sha} again after a rerun, so it is yours: find why, then remove \`needs-human\`.`,
      );
    }

    const reason = `CI ended ${how} on ${sha}, which a job timing out also does, so the factory reruns it once.`;

    return decision(
      number,
      'checking',
      { type: 'rerun', head, checks: ended.map((check) => check.name) },
      reason,
    );
  }

  return review(context, pr, { head, sha, factory, fixable, checks: list });
}

/**
 * Since when a run of the reviewer counts for the head. Once the Owner hands the Work item back
 * (removes `needs-human`) after the review went stale, only the runs since count: the reviewer gets
 * one more run, and the stale limit again. A run the Executor guard refused leaves no Review and
 * hands the Work item over, so without this the hand-back would only hand it over again.
 */
function reviewSince(context: Context, pr: PullRequestState, passedAt: string): string {
  const ticket = context.state.ticket;

  const backs = [pr.handedBack, ticket.known ? (ticket.value?.handedBack ?? null) : null].filter(
    (back): back is string => back !== null,
  );

  if (backs.length === 0) return passedAt;

  const back = latest(backs);

  return minutesBetween(passedAt, back) > context.policy.stale.review ? back : passedAt;
}

function review(
  context: Context,
  pr: PullRequestState,
  { head, sha, factory, fixable, checks: list }: Head,
): Decision {
  const { number, at } = context.state;
  const { policy } = context;
  const attempts = pr.attempts;

  if (pr.dependabotOnly) {
    return wait(
      number,
      'reviewed',
      `CI passed on ${sha}, and the reviewer skips a pull request with only Dependabot's commits, so it is your turn to merge it.`,
    );
  }

  if (!pr.review.known) {
    return wait(
      number,
      'reviewing',
      `Its Review couldn't be read (${pr.review.missing}), so the factory waits to read it again.`,
    );
  }

  const current =
    pr.review.value !== null && sameCommit(pr.review.value.commit, head) ? pr.review.value : null;

  if (current === null) {
    const passedAt = latest(list.map((check) => check.completedAt ?? check.startedAt));
    const since = reviewSince(context, pr, passedAt);

    if (taken(context, 'review', head, since).length > 0) {
      const minutes = minutesBetween(passedAt, at);

      if (minutesBetween(since, at) > policy.stale.review) {
        if (!fixable) {
          return yours(
            number,
            'reviewing',
            `The reviewer ran on ${sha} and left no Review ${minutes} minutes after CI passed, ${UNSWEPT}: review it or rerun the reviewer.`,
          );
        }

        return handOver(
          number,
          `The reviewer ran on ${sha} and left no Review ${minutes} minutes after CI passed, so it is yours: review it or rerun the reviewer, then remove \`needs-human\`.`,
        );
      }

      return wait(
        number,
        'reviewing',
        `The reviewer has run on ${sha}, and the factory waits for its Review.`,
      );
    }

    return start(
      number,
      'reviewing',
      { executor: 'review', head, attempt: null },
      `CI passed on ${sha}, so the factory starts the reviewer.`,
    );
  }

  if (current.verdict === 'ready') {
    const minor = current.minor ?? 0;

    if (
      factory &&
      minor > 0 &&
      attempts.known &&
      attempts.value.minorPasses < policy.minorPasses &&
      taken(context, 'rework', head, current.at).length === 0
    ) {
      return start(
        number,
        'reworking',
        { executor: 'rework', head, attempt: null, minor: true },
        `The Review of ${sha} is ready with ${minor} minor findings, so the factory starts Rework's one Minor pass on them.`,
      );
    }

    if (factory && intoBatch(pr)) return mergeIntoBatch(context, pr, head, current.at);

    return wait(
      number,
      'reviewed',
      minor > 0
        ? `The Review of ${sha} is ready and its minor findings are yours, so it is your turn to merge it.`
        : `The Review of ${sha} is ready, so it is your turn to merge it.`,
    );
  }

  if (!factory) {
    return wait(
      number,
      'reviewed',
      `The reviewer asked for changes on ${sha}, and the factory reworks only its own pull requests, so it is your turn to push them or merge it.`,
    );
  }

  if (!attempts.known) {
    return wait(
      number,
      'reworking',
      `The reviewer asked for changes on ${sha}, and its Attempts couldn't be read (${attempts.missing}), so the factory waits to read them again.`,
    );
  }

  const tried = attempts.value.rework;

  if (tried >= policy.attempts.rework) {
    return handOver(
      number,
      `The factory reworked it ${tried} times and the reviewer still asks for changes on ${sha}, so it is yours: push a fix yourself, which resets the count, and remove \`needs-human\`.`,
    );
  }

  if (taken(context, 'rework', head, current.at).length > 0) {
    const minutes = minutesBetween(current.at, at);

    if (minutes > policy.stale.rework) {
      return handOver(
        number,
        `Rework ran on ${sha} and nothing new was pushed ${minutes} minutes after the reviewer asked for changes, so it is yours: push a fix, then remove \`needs-human\`.`,
      );
    }

    return wait(
      number,
      'reworking',
      `Rework has run on ${sha}, and the factory waits for what it pushed.`,
    );
  }

  return start(
    number,
    'reworking',
    { executor: 'rework', head, attempt: tried + 1 },
    `The reviewer asked for changes on ${sha}, so the factory starts Rework (attempt ${tried + 1} of ${policy.attempts.rework}).`,
  );
}

/**
 * A reviewed Ticket's pull request into its Batch branch: the batch merger merges it there once its
 * gates pass on this head (ADR-0082), and hands it over itself when one doesn't. Still open after
 * a run, it gets one more, then the Ticket is handed over.
 */
function mergeIntoBatch(
  context: Context,
  pr: PullRequestState,
  head: string,
  reviewedAt: string,
): Decision {
  const { number, at } = context.state;
  const sha = short(head);
  const ran = taken(context, 'batch-merge', head, reviewedAt);
  const last = ran.at(-1);

  if (last === undefined) {
    return start(
      number,
      'reviewed',
      { executor: 'batch-merge', head, attempt: null },
      `The Review of ${sha} is ready, so the factory starts the batch merger to merge it into ${pr.base}.`,
    );
  }

  const minutes = minutesBetween(last.createdAt, at);

  // A run that only waited (GitHub still working out mergeability, a run cancelled while queued)
  // gets one more.
  if (minutes > context.policy.stale.batchMerge && ran.length < 2) {
    return start(
      number,
      'reviewed',
      { executor: 'batch-merge', head, attempt: null },
      `The batch merger ran on ${sha} and the pull request is still open ${minutes} minutes later, so the factory starts it once more to merge it into ${pr.base}.`,
    );
  }

  if (minutes > context.policy.stale.batchMerge) {
    return handOver(
      number,
      `The batch merger ran twice on ${sha} and the pull request is still open ${minutes} minutes later, so it is yours: read its runs, merge it into ${pr.base} or fix what stopped it, then remove \`needs-human\`.`,
    );
  }

  return wait(
    number,
    'reviewed',
    `The batch merger has run on ${sha}, and the factory waits for it to merge into ${pr.base}.`,
  );
}

/**
 * A Ticket whose pull request merged into its Batch branch while it's still open: the Owner merged
 * it after a hand-over. The batch merger records the merge (ADR-0088), and once more if a run left
 * it open. Past that it waits for the Owner to run the batch merger by hand, which
 * `needs-human` would stop, so it isn't handed over.
 */
function recordBatchMerge(context: Context, pr: PullRequestState, commit: string): Decision {
  const { number, at } = context.state;
  const sha = short(commit);
  const ran = taken(context, 'batch-merge', commit, EVER);
  const last = ran.at(-1);
  const minutes = last === undefined ? null : minutesBetween(last.createdAt, at);

  if (minutes === null || (minutes > context.policy.stale.batchMerge && ran.length < 2)) {
    return start(
      number,
      'merged',
      { executor: 'batch-merge', head: commit, attempt: null },
      `Its pull request merged into ${pr.base} as ${sha} and it is still open, so the factory starts the batch merger to record the merge and close it.`,
    );
  }

  if (minutes > context.policy.stale.batchMerge) {
    return wait(
      number,
      'merged',
      `The batch merger ran ${ran.length} times to record its merge into ${pr.base} as ${sha} and it is still open, so it is yours: read those runs, fix what stopped them, then run the batch merger yourself (Batch merger, Run workflow: name \`batch-merge #${number} ${sha}\`, kind \`batch-merge\`, item ${number}, sha ${commit}).`,
    );
  }

  return wait(
    number,
    'merged',
    `The batch merger has run to record its merge into ${pr.base} as ${sha}, and the factory waits for it to close it.`,
  );
}

/**
 * A Batch (ADR-0082): its branch opened before its first build, `main` merged into it as `main`
 * moves, its Batch pull request opened once every Ticket is closed, then checked and reviewed as a
 * pull request the factory doesn't look after, since only the Owner merges it.
 */
function onBatch(context: Context, batch: BatchState, pr: PullRequestState | null): Pending {
  const { number, at } = context.state;
  const { policy } = context;
  const branch = `batch/${batch.spec}`;

  // `batch-update` hands a Batch over when it can't take main in, which only matters while Tickets
  // build (ADR-0091): once every one is closed, a hold only it put on doesn't stop the Batch pull
  // request, and the batch merger takes the label off as it opens it (ADR-0128). Every other hold
  // does, this function's own hand-over of a stale `batch-update` among them: there a run failed
  // for a reason no one has read.
  const outlived =
    batch.held &&
    batch.heldByUpdate &&
    batch.branch !== null &&
    pr === null &&
    batch.tickets.every((ticket) => !ticket.open);

  const held = (batch.held && !outlived) || (pr?.labels.includes('needs-human') ?? false);

  // Its branch is to open before its first build: with batches on, an open Spec whose every Ticket
  // is still open and none building. Its Tickets wait for it, even while it's handed over.
  const opens =
    batch.branch === null &&
    pr === null &&
    policy.batches &&
    batch.specOpen &&
    batch.tickets.length > 0 &&
    batch.tickets.every((ticket) => ticket.open && !ticket.labels.includes('building'));

  const opening = (decision: Decision, next: Decision = decision): Pending => ({
    decision,
    wantsSlot: null,
    opens: { spec: batch.spec, decision: next },
  });

  if (pr !== null && pr.status === 'merged' && pr.merged !== null)
    return settled(merged(context, held, pr.merged));

  if (held) {
    const waiting = wait(number, 'needs-human', HELD);

    return opens ? opening(waiting) : settled(waiting);
  }

  if (pr !== null && pr.status === 'closed') {
    return settled(
      wait(
        number,
        'deployed',
        `Its Batch pull request #${pr.number} was closed without merging, so the factory leaves the Batch as it is.`,
      ),
    );
  }

  if (batch.branch === null) {
    if (!opens) {
      return settled(
        wait(
          number,
          'collecting',
          policy.batches
            ? `Its branch ${branch} doesn't exist and some of its Tickets were built before batches were on, so they build into main.`
            : `Its branch ${branch} doesn't exist and batches are off (\`FACTORY_BATCHES\`), so its Tickets build into main.`,
        ),
      );
    }

    // Once the Owner hands the Batch back after a hand-over (removes `needs-human` from its Spec
    // once a run went stale), only the runs since count: a batch merger fixed meanwhile gets one
    // more run, and the stale limit again. Any other removal of the label changes nothing.
    const back = batch.handedBack;

    const before =
      back === null
        ? undefined
        : taken(context, 'batch-open', null, EVER)
            .filter((run) => Date.parse(run.createdAt) < Date.parse(back))
            .at(-1);

    const retry =
      back !== null &&
      before !== undefined &&
      minutesBetween(before.createdAt, back) > policy.stale.batchMerge;

    const tried = taken(context, 'batch-open', null, retry ? back : EVER).at(-1);

    if (tried === undefined) {
      return opening(
        wait(
          number,
          'collecting',
          `Its branch ${branch} is opened from main once one of its Tickets is next to build.`,
        ),
        start(
          number,
          'collecting',
          { executor: 'batch-open', head: null, attempt: null },
          !retry
            ? `One of its Tickets is next to build, so the factory starts the batch merger to open ${branch} from main.`
            : `You removed \`needs-human\` from #${batch.spec} and ${branch} still doesn't exist, so the factory starts the batch merger once more to open it from main.`,
        ),
      );
    }

    const minutes = minutesBetween(tried.createdAt, at);

    if (minutes > policy.stale.batchMerge) {
      return opening(
        handOver(
          number,
          `The batch merger ran to open ${branch} and it doesn't exist ${minutes} minutes later, so it is yours: read its run, fix the batch merger or create the branch from main yourself, then remove \`needs-human\` from #${batch.spec} for one more run.`,
        ),
      );
    }

    return opening(
      wait(
        number,
        'collecting',
        `The batch merger has run to open ${branch}, and the factory waits for it.`,
      ),
    );
  }

  const head = batch.branch.head;
  const open = batch.tickets.filter((ticket) => ticket.open).map((ticket) => ticket.number);
  const contains = batch.branch.containsMain;

  // Main is merged in only while its Tickets build, so each builds on the main it will meet. Once
  // every Ticket is closed, its Batch pull request opens whether or not the branch contains main
  // (ADR-0091): a pull request needn't be up to date to merge (ADR-0035), and its CI tests it
  // merged with main anyway. A main the batch merger can't merge in (a workflow changed, a
  // conflict) is then the Owner's on the pull request they review, not a hold on the whole Batch.
  if (open.length > 0) {
    if (!contains.known) {
      return settled(
        wait(
          number,
          'collecting',
          `Whether ${branch} contains main couldn't be read (${contains.missing}), so the factory waits to read it again.`,
        ),
      );
    }

    if (!contains.value) {
      const tried = taken(context, 'batch-update', head, EVER).at(-1);

      if (tried !== undefined) {
        const minutes = minutesBetween(tried.createdAt, at);

        if (minutes > policy.stale.batchMerge) {
          return settled(
            handOver(
              number,
              `The batch merger ran to merge main into ${branch} at ${short(head)} and it still doesn't contain main ${minutes} minutes later, so it is yours: merge main into it, then remove \`needs-human\` from #${batch.spec}.`,
            ),
          );
        }

        return settled(
          wait(
            number,
            'collecting',
            `The batch merger has run to merge main into ${branch}, and the factory waits for what it pushed.`,
          ),
        );
      }

      // As the conflict resolver, it merges only a main CI passed on (ADR-0058).
      const ci = context.state.mainCi;

      if (ci.known && ci.value !== 'passed') {
        return settled(
          wait(
            number,
            'collecting',
            `Its branch ${branch} doesn't contain main, whose CI ${ci.value === 'running' ? "hasn't finished" : 'failed'}, so the factory waits for CI to pass on main before merging it in.`,
          ),
        );
      }

      return settled(
        start(
          number,
          'collecting',
          { executor: 'batch-update', head, attempt: null },
          `Its branch ${branch} doesn't contain main's head, so the factory starts the batch merger to merge main into it.`,
        ),
      );
    }

    return settled(
      wait(
        number,
        'collecting',
        `${refs(open)} ${open.length === 1 ? 'is' : 'are'} still open, so ${branch} collects its Tickets until every one is closed.`,
      ),
    );
  }

  if (pr === null) {
    const tried = taken(context, 'batch-pr', head, EVER).at(-1);

    if (tried === undefined) {
      return settled(
        start(
          number,
          'gating',
          { executor: 'batch-pr', head, attempt: null },
          outlived
            ? `Every Ticket of it is closed, so ${branch} no longer needs main and \`needs-human\`, which only that put on #${batch.spec}, no longer holds it: the factory starts the batch merger to take the label off and open its Batch pull request.`
            : `Every Ticket of it is closed, so the factory starts the batch merger to open its Batch pull request from ${branch}.`,
        ),
      );
    }

    const minutes = minutesBetween(tried.createdAt, at);

    if (minutes > policy.stale.batchMerge) {
      return settled(
        handOver(
          number,
          `The batch merger ran to open the Batch pull request from ${branch} and none is open ${minutes} minutes later, so it is yours: read its run or open it yourself, labeled \`batch\`, then remove \`needs-human\` from #${batch.spec}.`,
        ),
      );
    }

    return settled(
      wait(
        number,
        'gating',
        'The batch merger has run to open its Batch pull request, and the factory waits for it.',
      ),
    );
  }

  // Its pull request is checked and reviewed like any other the factory doesn't look after: the
  // Owner merges it, so a ready Review is their turn.
  const decided = onPullRequest(context, null, pr);
  const ownersTurn = decided.state === 'reviewed' || decided.ownersTurn === true;

  const gating: Decision = {
    ...decided,
    state: decided.state === 'needs-human' ? 'needs-human' : 'gating',
  };

  return settled(ownersTurn ? { ...gating, ownersTurn: true } : gating);
}

/** One Work item on its own: everything but the build slot. */
function decideItem(state: WorkItemState, policy: Policy): Pending {
  const { number } = state;
  const runs = state.runs.known ? state.runs.value : null;
  const context: Context = { state, policy, runs };

  // While an Executor runs, nothing starts, but a Batch still says it opens (`decide`).
  const whileRunning = (decision: Decision): Pending => ({
    ...settled(decision),
    opens: pending.opens === undefined ? undefined : { ...pending.opens, decision },
  });

  if (!state.ticket.known) {
    return settled(
      wait(
        number,
        'waiting',
        `Its Ticket couldn't be read (${state.ticket.missing}), so the factory waits to read it again.`,
      ),
    );
  }

  if (!state.pullRequest.known) {
    return settled(
      wait(
        number,
        'waiting',
        `Its pull request couldn't be read (${state.pullRequest.missing}), so the factory waits to read it again.`,
      ),
    );
  }

  if (!state.batch.known) {
    return settled(
      wait(
        number,
        'collecting',
        `Its Batch couldn't be read (${state.batch.missing}), so the factory waits to read it again.`,
      ),
    );
  }

  const ticket = state.ticket.value;
  const pr = state.pullRequest.value;
  const batch = state.batch.value;
  const pending = batch === null ? core(context, ticket, pr) : onBatch(context, batch, pr);

  // Nothing more starts while an Executor is queued or running for it, and the state names it.
  const active = runs?.active ?? [];
  const running = active.find((run) => run.kind !== 'mention') ?? active[0];

  if (running !== undefined) {
    const doing = running.status === 'queued' ? 'queued' : 'running';

    if (running.kind === 'mention') {
      return whileRunning(
        wait(
          number,
          pending.decision.state,
          `Its mention Executor (${running.name}) is ${doing} to answer your \`@claude\`, so the factory waits for it to finish.`,
        ),
      );
    }

    return whileRunning(
      wait(
        number,
        RUNNING[running.kind] ?? pending.decision.state,
        `Its ${running.kind} Executor (${running.name}) is ${doing}, so the factory waits for it to finish.`,
      ),
    );
  }

  // The Owner's `@claude` on the pull request after the last answer: their ask comes first, unless
  // it's handed over, which every Executor's guard refuses (ADR-0075). Not on a Batch's pull request,
  // which isn't the factory's own (ADR-0034).
  if (
    batch === null &&
    !handedOver(ticket, pr) &&
    pr !== null &&
    pr.status === 'open' &&
    pr.head.known &&
    pr.mention.known &&
    pr.mention.value !== null
  ) {
    const answered = taken(context, 'mention', null, pr.mention.value).length > 0;

    if (!answered) {
      return settled(
        start(
          number,
          pending.decision.state,
          { executor: 'mention', head: pr.head.value, attempt: null },
          'You mentioned `@claude` on its pull request, so the factory starts Claude to answer it.',
        ),
      );
    }
  }

  return pending;
}

function core(context: Context, ticket: TicketState | null, pr: PullRequestState | null): Pending {
  const { number } = context.state;
  const held = handedOver(ticket, pr);

  if (pr !== null && pr.status === 'merged' && pr.merged !== null) {
    if (!intoBatch(pr)) return settled(merged(context, held, pr.merged));

    if (held) return settled(wait(number, 'needs-human', HELD));

    // Merged by the Owner after a hand-over, so nothing has recorded it: the batch merger posts the
    // marked comment naming its merge commit and closes the Ticket, as when it merges (ADR-0088).
    if (ticket !== null && ticket.open) {
      return settled({ ...recordBatchMerge(context, pr, pr.merged.commit), batched: true });
    }

    // Its Batch carries it from here: no deploy to wait for, and no slot to hold (ADR-0082).
    return settled({
      ...wait(
        number,
        'merged',
        `It merged into ${pr.base} as ${short(pr.merged.commit)}, so it is Deployed when its Batch is.`,
      ),
      batched: true,
    });
  }

  if (ticket !== null && !ticket.open) {
    if (ticket.closed !== null && ticket.closed.merged && ticket.closed.commit !== null) {
      return settled(
        merged(context, held, {
          commit: ticket.closed.commit,
          at: ticket.closed.at,
          deployed: ticket.closed.deployed,
        }),
      );
    }

    return settled(
      wait(number, 'deployed', 'It was closed without a merged change, so nothing is left to do.'),
    );
  }

  if (pr !== null && pr.status === 'open') return settled(onPullRequest(context, ticket, pr));

  if (ticket !== null) return beforePullRequest(context, ticket);

  return settled(
    wait(
      number,
      'deployed',
      'Its pull request was closed without merging, so nothing is left to do.',
    ),
  );
}

/**
 * Why a start can't be asked for now: the runs or the stop can't be read, or the factory is stopped
 * (ADR-0093). The run limits aren't here: the guard refuses the run past one and hands the Work
 * item over, or stops the factory, so a loop stays stopped. Stopping short of the limit would only
 * wait for it to age out.
 */
function refusal(state: WorkItemState, executor: RunKind): string | null {
  if (!state.runs.known) {
    return `It would start the ${executor} Executor, but its Executor runs couldn't be read (${state.runs.missing}), so the factory starts nothing until it can tell what is running.`;
  }

  if (!state.stopped.known) {
    return `It would start the ${executor} Executor, but whether the factory is stopped couldn't be read (${state.stopped.missing}), so it starts nothing until it can tell.`;
  }

  if (state.stopped.value !== null) {
    return `It would start the ${executor} Executor, but the factory is stopped (#${state.stopped.value}): it started too many Executor runs, and nothing starts until the Owner closes that issue (ADR-0093).`;
  }

  return null;
}

/**
 * Whether a Work item is in the nightly lane: its Ticket's Approval is the nightly mutation run's
 * (ADR-0080). A Work item without a readable Ticket is in the Owner's.
 */
const nightly = (state: WorkItemState): boolean =>
  state.ticket.known && state.ticket.value?.ready?.nightly === true;

/**
 * Whether an open Mutation ticket is Parked (ADR-0115): it waits on the Owner, handed over, waiting
 * for answers, or reviewed and left to them by `mutation-merge.sh`. A reviewed one it is about to
 * merge, or to update with `main` first, is still in flight. Two Parked stop new Mutation builds.
 */
function parked(state: WorkItemState, decision: Decision): boolean {
  // Not `nightly`: `needs-info` takes the `ready` label off, and with it the Approval it reads.
  if (!state.ticket.known || state.ticket.value?.nightlyRun !== true || !state.ticket.value.open)
    return false;

  if (WAITING_ON_OWNER.includes(decision.state)) return true;

  const pr = state.pullRequest.known ? state.pullRequest.value : null;

  return (
    decision.state === 'reviewed' &&
    pr !== null &&
    pr.statuses.known &&
    pr.statuses.value.some((status) => status.context === LEFT_TO_OWNER)
  );
}

/** The decision, with a start a stop or unreadable runs refuse turned into a wait. */
function guarded(state: WorkItemState, decided: Decision): Decision {
  if (decided.action.type !== 'start') return decided;

  const refused = refusal(state, decided.action.executor);

  return refused === null ? decided : wait(decided.number, decided.state, refused);
}

/**
 * Every open Work item's state, next step and reason. Tickets are built in two lanes (ADR-0047,
 * ADR-0080): the Owner's, one at a time, where a Ticket in flight holds the slot until it's Deployed
 * and a free slot goes to the oldest Approval; and the nightly mutation run's, where every Mutation
 * ticket starts at once, oldest first, while the hour's runs leave room (ADR-0123). A Work item
 * handed over or waiting for answers holds nothing (ADR-0075). A Mutation ticket waiting on the
 * Owner is Parked, and two Parked stop new Mutation builds (ADR-0115).
 */
export function decide(states: readonly WorkItemState[], policy: Policy): Decision[] {
  const pending = states.map((state) => ({ state, ...decideItem(state, policy) }));

  // A Work item whose Ticket or pull request couldn't be read may be the one in flight, in either
  // lane, so it holds both slots until it can be read: nothing fails open.
  const unreadable = pending.flatMap((item) =>
    !item.state.ticket.known || !item.state.pullRequest.known ? [item.state.number] : [],
  );

  // The hour's runs a Mutation build already started in it takes: `perBuild`, though only its build
  // run has started yet, so a later pass doesn't spend the room again (ADR-0123).
  const hourAgo = (state: WorkItemState) => Date.parse(state.at) - 60 * 60 * 1000;

  const mutationBuilds = pending.reduce(
    (count, item) =>
      item.state.ticket.known &&
      item.state.ticket.value?.nightlyRun === true &&
      item.state.runs.known
        ? count +
          item.state.runs.value.active.filter((run) => run.kind === 'build').length +
          item.state.runs.value.finished.filter(
            (run) => run.kind === 'build' && Date.parse(run.createdAt) > hourAgo(item.state),
          ).length
        : count,
    0,
  );

  // The hour's runs as the nightly lane counts them: those started, or `perBuild` for each Mutation
  // build started in it, whichever is more.
  const used = (state: WorkItemState): number =>
    state.runs.known
      ? Math.max(state.runs.value.started.hour, policy.mutations.perBuild * mutationBuilds)
      : Infinity;

  const lane = (isNightly: boolean) => {
    const inFlight = pending.flatMap((item) =>
      item.wantsSlot === null &&
      item.decision.batched !== true &&
      nightly(item.state) === isNightly &&
      item.state.ticket.known &&
      item.state.ticket.value !== null &&
      IN_FLIGHT.includes(item.decision.state) &&
      !parked(item.state, item.decision)
        ? [item.state.number]
        : [],
    );

    const waiting = isNightly
      ? pending.flatMap((item) =>
          item.wantsSlot === null && parked(item.state, item.decision) ? [item.state.number] : [],
        )
      : [];

    const queue = pending
      .filter(
        (item) =>
          item.wantsSlot !== null &&
          item.wantsSlot.nightly === isNightly &&
          refusal(item.state, 'build') === null,
      )
      .sort(
        (a, b) =>
          Date.parse(a.wantsSlot?.at ?? '') - Date.parse(b.wantsSlot?.at ?? '') ||
          a.state.number - b.state.number,
      );

    // The Owner's lane starts its oldest once nothing is in flight. The nightly lane starts every
    // one at once (ADR-0123), oldest first, while the hour's runs leave it room, and none while two
    // are Parked (ADR-0115).
    const started: number[] = [];

    if (unreadable.length === 0 && !isNightly && inFlight.length === 0 && queue[0] !== undefined)
      started.push(queue[0].state.number);

    if (unreadable.length === 0 && isNightly && waiting.length < PARKED_LIMIT) {
      for (const [index, item] of queue.entries()) {
        if (used(item.state) + policy.mutations.perBuild * (index + 1) > policy.mutations.hour)
          break;

        started.push(item.state.number);
      }
    }

    return { inFlight, parked: waiting, started };
  };

  const owners = lane(false);
  const mutations = lane(true);

  // A Ticket next to build whose Batch branch isn't open yet waits for its Batch to open it
  // (ADR-0082), and the Batch takes its decision for that.
  const opening = new Set<number>();

  for (const started of [...owners.started, ...mutations.started]) {
    const item = pending.find((candidate) => candidate.state.number === started);
    const batch = item?.state.ticket.known ? item.state.ticket.value?.batch : null;

    if (
      batch !== null &&
      batch !== undefined &&
      batch.branch === null &&
      pending.some((candidate) => candidate.opens?.spec === batch.spec)
    )
      opening.add(batch.spec);
  }

  return pending.map((item) => {
    if (item.opens !== undefined && opening.has(item.opens.spec))
      return guarded(item.state, item.opens.decision);

    if (item.wantsSlot === null) return guarded(item.state, item.decision);

    // Not built yet, so it waits, whether for a stop or for the slot.
    const refused = refusal(item.state, 'build');

    if (refused !== null) return wait(item.state.number, 'waiting', refused);

    const { inFlight, parked, started } = item.wantsSlot.nightly ? mutations : owners;

    if (started.includes(item.state.number)) {
      const batch = item.state.ticket.known ? item.state.ticket.value?.batch : null;

      if (batch !== null && batch !== undefined && opening.has(batch.spec)) {
        return wait(
          item.state.number,
          'waiting',
          `It is next to build, and its Batch branch batch/${batch.spec} isn't open yet, so it waits for the batch merger to open it.`,
        );
      }

      return item.decision;
    }

    if (unreadable.length > 0) {
      const one = item.wantsSlot.nightly
        ? 'Mutation tickets'
        : "one of the Owner's Tickets at a time";

      return wait(
        item.state.number,
        'waiting',
        `The factory builds ${one}, and ${refs(unreadable)} couldn't be read, so it may be in flight: the factory starts no build until it can read it again.`,
      );
    }

    if (item.wantsSlot.nightly && parked.length >= PARKED_LIMIT) {
      return wait(
        item.state.number,
        'waiting',
        `The factory builds Mutation tickets while they wait on the Owner, but ${refs(parked)} all wait on the Owner, which points at the factory rather than one Ticket: no Mutation ticket starts until the Owner settles one of them (ADR-0115).`,
      );
    }

    if (item.wantsSlot.nightly) {
      const hour = used(item.state);

      return wait(
        item.state.number,
        'waiting',
        `The factory builds every Mutation ticket at once, but starts one only while its Executor runs in the last 60 minutes (${Number.isFinite(hour) ? hour : 'unknown'}, counting ${policy.mutations.perBuild} for each Mutation build started in them${started.length > 0 ? `, and ${policy.mutations.perBuild} for each of ${refs(started)} starting now` : ''}) leave ${policy.mutations.perBuild} for it within ${policy.mutations.hour}, so the Owner's Tickets keep the rest of the hour (ADR-0123).`,
      );
    }

    const ahead = started.length === 0 ? inFlight : started;

    return wait(
      item.state.number,
      'waiting',
      started.length === 0
        ? `The factory builds one of the Owner's Tickets at a time, and ${refs(ahead)} is in flight until it is Deployed.`
        : `The factory builds one of the Owner's Tickets at a time and starts ${refs(ahead)} first, so this one waits behind it.`,
    );
  });
}
