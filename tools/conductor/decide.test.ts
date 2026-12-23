// decide(states, policy): each case is one base state and one change to it, as test-dispatch.sh's
// are. The time is 12:00 on 2026-11-20; other times are minutes before it.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { type Decision, STATES, decide } from './decide.ts';
import { type Policy, policy } from './policy.ts';
import { type RunKind, makeRunName } from './run-name.ts';
import type {
  ActiveRun,
  BatchState,
  BlockerState,
  CheckState,
  Fact,
  FinishedRun,
  PullRequestState,
  Ready,
  Review,
  RunsState,
  TicketState,
  WorkItemState,
} from './state.ts';

const AT = '2026-11-20T12:00:00.000Z';

const ago = (minutes: number): string => new Date(Date.parse(AT) - minutes * 60_000).toISOString();

const known = <T>(value: T): Fact<T> => ({ known: true, value });

const unknown: Fact<never> = { known: false, missing: 'it was not gathered' };

const HEAD = 'abcdef0123456789abcdef0123456789abcdef01';
const MAIN = 'fedcba9876543210fedcba9876543210fedcba98';

/** The Owner's Approval an hour ago. */
const approval: Ready = {
  by: 'o',
  at: ago(60),
  approved: true,
  nightly: false,
  since: ago(60),
  voided: false,
};

/** A ready Ticket the Owner approved, nothing blocking it, never built. */
const ticket = (patch: Partial<TicketState> = {}): TicketState => ({
  number: 10,
  open: true,
  closed: null,
  labels: ['ready'],
  spec: false,
  ready: approval,
  nightlyRun: false,
  held: null,
  handedBack: null,
  answered: false,
  building: null,
  blockers: known([]),
  batch: null,
  ...patch,
});

/** A Ticket the factory started building two hours ago. */
const building = (patch: Partial<TicketState> = {}): TicketState =>
  ticket({ labels: ['ready', 'building'], building: { since: ago(120) }, ...patch });

const blocker = (number: number, patch: Partial<BlockerState> = {}): BlockerState => ({
  number,
  status: 'open',
  deployed: known(false),
  held: null,
  labels: ['ready'],
  batch: null,
  ...patch,
});

const runs = (patch: Partial<RunsState> = {}): RunsState => ({
  active: [],
  finished: [],
  started: { item: 0, hour: 0, day: 0, repeat: null },
  ...patch,
});

const SHA7 = HEAD.slice(0, 7);

/** A run of this Work item's that finished, asked for `minutes` ago: for HEAD, or before a pull request. */
const finished = (kind: RunKind, minutes: number): FinishedRun => {
  const sha = kind === 'build' ? null : SHA7;

  return { name: makeRunName({ kind, item: 10, sha }), kind, sha, createdAt: ago(minutes) };
};

const active = (kind: RunKind, status: ActiveRun['status'] = 'in_progress'): ActiveRun => {
  const sha = kind === 'build' ? null : SHA7;

  return { name: makeRunName({ kind, item: 10, sha }), kind, sha, status };
};

const passed = (patch: Partial<CheckState> = {}): CheckState => ({
  name: 'check',
  status: 'completed',
  conclusion: 'success',
  startedAt: ago(20),
  completedAt: ago(10),
  runs: 1,
  ...patch,
});

const ready: Review = { verdict: 'ready', commit: HEAD, at: ago(5), minor: 0 };

/** The factory's open pull request on HEAD: CI passed, and a ready Review of HEAD. */
const pullRequest = (patch: Partial<PullRequestState> = {}): PullRequestState => ({
  number: 11,
  author: 'claude',
  status: 'open',
  base: 'main',
  merged: null,
  labels: ['factory'],
  handedBack: null,
  head: known(HEAD),
  headAt: known(ago(30)),
  dependabotOnly: false,
  mention: known(null),
  mergeable: known('MERGEABLE'),
  checks: known([passed()]),
  statuses: known([]),
  attempts: known({ since: null, ciFix: 0, rework: 0, minorPasses: 0, conflict: [] }),
  review: known(ready),
  ...patch,
});

const item = (patch: Partial<WorkItemState> = {}): WorkItemState => ({
  number: 10,
  at: AT,
  ticket: known(ticket()),
  pullRequest: known(null),
  runs: known(runs()),
  main: known(MAIN),
  mainCi: known('passed'),
  batch: known(null),
  stopped: known(null),
  ...patch,
});

/** Ticket #10 being built, with its pull request changed by `patch`. */
const onPr = (patch: Partial<PullRequestState> = {}, rest: Partial<WorkItemState> = {}) =>
  item({ ticket: known(building()), pullRequest: known(pullRequest(patch)), ...rest });

/** A pull request with no Ticket, like Dependabot's. */
const alone = (patch: Partial<PullRequestState> = {}, rest: Partial<WorkItemState> = {}) =>
  item({ number: 11, ticket: known(null), pullRequest: known(pullRequest(patch)), ...rest });

/** Spec #50's Batch (ADR-0082): its branch at HEAD contains main, and its Ticket #10 is open. */
const batch = (patch: Partial<BatchState> = {}): BatchState => ({
  spec: 50,
  specOpen: true,
  held: false,
  heldByUpdate: false,
  handedBack: null,
  tickets: [{ number: 10, open: true, labels: ['ready'] }],
  branch: { head: HEAD, containsMain: known(true) },
  ...patch,
});

/** The Batch's own Work item, with its pull request in `rest`. */
const inBatch = (patch: Partial<BatchState> = {}, rest: Partial<WorkItemState> = {}) =>
  item({ number: 50, ticket: known(null), batch: known(batch(patch)), ...rest });

/** A run of the Batch's that finished, asked for `minutes` ago, for its branch's head. */
const batchRun = (kind: RunKind, minutes: number): FinishedRun => ({
  name: makeRunName({ kind, item: 50, sha: SHA7 }),
  kind,
  sha: SHA7,
  createdAt: ago(minutes),
});

/** Batches on (`FACTORY_BATCHES`). */
const batches: Policy = { ...policy, batches: true };

const OWNERS_TURN = ['needs-human', 'needs-info', 'reviewed'];

/** Every decision's reason is one plain sentence, and says what the Owner can do on their turn. */
function checked(decisions: readonly Decision[]): Decision[] {
  for (const decision of decisions) {
    assert.ok(STATES.includes(decision.state), `${decision.state} is a state`);
    assert.match(decision.reason, /^[A-Z#`].*\.$/s, `one sentence: ${decision.reason}`);
    assert.doesNotMatch(decision.reason, /[.!?]\s/, `one sentence: ${decision.reason}`);

    // A reviewed pull request into a Batch branch is the batch merger's turn (ADR-0082).
    const batchMerger = decision.state === 'reviewed' && /batch merger/.test(decision.reason);

    if (
      (OWNERS_TURN.includes(decision.state) && !batchMerger) ||
      decision.ownersTurn === true ||
      decision.action.type === 'hand-over' ||
      decision.action.type === 'withdraw'
    ) {
      assert.match(decision.reason, /\byou/i, `says what the Owner can do: ${decision.reason}`);
    }
  }

  return [...decisions];
}

const all = (states: readonly WorkItemState[], rules: Policy = policy): Decision[] =>
  checked(decide(states, rules));

function one(state: WorkItemState, rules: Policy = policy): Decision {
  const [decision] = all([state], rules);

  assert.ok(decision !== undefined);

  return decision;
}

/** The state and the action's type, or the Executor it starts. */
function outcome(decision: Decision): string {
  const action =
    decision.action.type === 'start' ? `start ${decision.action.executor}` : decision.action.type;

  return `${decision.state}: ${action}`;
}

const expect = (state: WorkItemState, expected: string, rules: Policy = policy) =>
  assert.equal(outcome(one(state, rules)), expected);

const withTicket = (patch: Partial<TicketState>) => item({ ticket: known(ticket(patch)) });

describe("a Ticket before its pull request: dispatch.sh's cases", () => {
  test('unblocked, nothing in flight: start its first build', () => {
    const decision = one(item());

    assert.deepEqual(decision.action, {
      type: 'start',
      executor: 'build',
      item: 10,
      head: null,
      attempt: 1,
      minor: false,
    });
    assert.equal(decision.state, 'building');
  });

  test("labeled by someone other than the Owner, or not labeled: it waits, and isn't started", () => {
    expect(
      withTicket({ ready: { ...approval, by: 'someone', approved: false, since: null } }),
      'waiting: nothing',
    );
    expect(withTicket({ ready: null, labels: [] }), 'waiting: nothing');
  });

  test('labeled needs-human, or waiting for answers: held for the Owner', () => {
    expect(withTicket({ held: 'needs-human' }), 'needs-human: nothing');
    expect(withTicket({ held: 'needs-info' }), 'needs-info: nothing');
  });

  test('needs-info answered and labeled ready again: start', () => {
    expect(
      withTicket({ labels: ['ready', 'needs-info'], answered: true }),
      'building: start build',
    );
  });

  test('a Spec labeled ready is never built, and holds no slot from a Ticket', () => {
    // The Spec's Approval is the older, so it would be next if it were a Ticket.
    const spec = item({
      number: 50,
      ticket: known(ticket({ number: 50, spec: true, ready: { ...approval, at: ago(120) } })),
    });

    const [specDecision, ticketDecision] = all([spec, item()]);

    assert.equal(specDecision === undefined ? '' : outcome(specDecision), 'waiting: nothing');
    assert.match(specDecision?.reason ?? '', /It is a Spec/);
    assert.equal(
      ticketDecision === undefined ? '' : outcome(ticketDecision),
      'building: start build',
    );
    expect(withTicket({ spec: true }), 'waiting: nothing');
    expect(
      withTicket({ spec: true, labels: ['ready', 'needs-info'], answered: true }),
      'waiting: nothing',
    );
  });

  test('a Ticket with no sub-issues, or one that is a sub-issue of a Spec, still builds', () => {
    expect(withTicket({ spec: false }), 'building: start build');
    expect(withTicket({ batch: { spec: 50, branch: HEAD } }), 'building: start build');
  });

  test('edited by someone else after the Approval: withdraw it, even when also blocked', () => {
    const voided = { ...approval, voided: true };
    const decision = one(withTicket({ ready: voided }));

    assert.equal(outcome(decision), 'waiting: withdraw');
    assert.deepEqual(decision.action, { type: 'withdraw', reason: decision.reason });
    expect(withTicket({ ready: voided, blockers: known([blocker(3)]) }), 'waiting: withdraw');
  });

  test('a Blocker open, or merged but not Deployed: wait, naming only those', () => {
    const decision = one(
      withTicket({
        blockers: known([blocker(3), blocker(4, { status: 'merged', deployed: known(true) })]),
      }),
    );

    assert.equal(outcome(decision), 'waiting: nothing');
    assert.match(decision.reason, /#3, until each is merged and Deployed/);
    assert.doesNotMatch(decision.reason, /#4/);
    expect(
      withTicket({ blockers: known([blocker(3, { status: 'merged', deployed: known(false) })]) }),
      'waiting: nothing',
    );
  });

  test('every Blocker Deployed: start', () => {
    expect(
      withTicket({
        blockers: known([
          blocker(3, { status: 'merged', deployed: known(true) }),
          blocker(4, { status: 'merged', deployed: known(true) }),
        ]),
      }),
      'building: start build',
    );
  });

  test('a Blocker closed without a merged pull request: hand over, even beside an open one', () => {
    const unmerged = blocker(4, { status: 'unmerged' });
    const decision = one(withTicket({ blockers: known([unmerged]) }));

    assert.equal(outcome(decision), 'needs-human: hand-over');
    assert.match(decision.reason, /#4 closed without a merged pull request/);
    expect(withTicket({ blockers: known([blocker(3), unmerged]) }), 'needs-human: hand-over');
  });

  test('a Blocker held for the Owner is named with its label; one nothing will finish is named too', () => {
    const decision = one(
      withTicket({
        blockers: known([
          blocker(3, { held: 'needs-human', labels: ['needs-human'] }),
          blocker(5, { labels: [] }),
          blocker(6, { labels: ['building'] }),
        ]),
      }),
    );

    assert.match(decision.reason, /#3 \(`needs-human`\) waits on you/);
    assert.match(decision.reason, /nothing will finish #5,/);
    assert.doesNotMatch(decision.reason, /finish #3|finish #5, #6|finish #6/);
  });

  test('another Ticket in flight: wait behind it; blocked as well: the Blocker is the reason', () => {
    const other = item({
      number: 7,
      ticket: known(building({ number: 7 })),
      runs: known(runs({ active: [active('build')] })),
    });

    const [, queued] = all([other, item()]);

    assert.equal(queued && outcome(queued), 'waiting: nothing');
    assert.match(queued?.reason ?? '', /#7 is in flight/);

    const [, blocked] = all([other, withTicket({ blockers: known([blocker(3)]) })]);

    assert.match(blocked?.reason ?? '', /blocked by #3/);
  });

  test('building, just started: building, nothing more', () => {
    expect(
      item({ ticket: known(building({ building: { since: ago(10) } })) }),
      'building: nothing',
    );
  });

  test('building for over the stale build time with no run and no pull request: hand over', () => {
    expect(
      item({ ticket: known(building({ building: { since: ago(91) } })) }),
      'needs-human: hand-over',
    );
  });

  test('building and handed to a human: held', () => {
    expect(item({ ticket: known(building({ held: 'needs-human' })) }), 'needs-human: nothing');
  });

  test('closed and merged: merged until Deployed, then deployed; closed by hand: nothing left', () => {
    const closed = (deployed: boolean) =>
      item({
        ticket: known(
          building({
            open: false,
            closed: { merged: true, commit: 'm1', at: ago(30), deployed: known(deployed) },
          }),
        ),
      });

    expect(closed(false), 'merged: nothing');
    expect(closed(true), 'deployed: nothing');
    expect(
      item({
        ticket: known(
          building({
            open: false,
            closed: { merged: false, commit: null, at: ago(30), deployed: known(false) },
          }),
        ),
      }),
      'deployed: nothing',
    );
  });

  test("the Owner's Tickets one at a time, every Mutation ticket at once, and the lanes start together (ADR-0080, ADR-0123)", () => {
    const nightly = (number: number, minutes: number) =>
      item({
        number,
        ticket: known(
          ticket({
            number,
            labels: ['ready', 'mutation'],
            ready: { ...approval, by: 'github-actions', nightly: true, at: ago(minutes) },
          }),
        ),
      });

    const owners = (number: number, minutes: number) =>
      item({
        number,
        ticket: known(ticket({ number, ready: { ...approval, at: ago(minutes) } })),
      });

    const decisions = all([nightly(47, 300), owners(21, 30), owners(20, 120), nightly(48, 400)]);

    assert.deepEqual(
      decisions.map((decision) => [decision.number, outcome(decision)]),
      [
        [47, 'building: start build'],
        [21, 'waiting: nothing'],
        [20, 'building: start build'],
        [48, 'building: start build'],
      ],
    );
    assert.match(
      decisions[1]?.reason ?? '',
      /one of the Owner's Tickets at a time and starts #20 first/,
    );
  });
});

describe('two lanes (ADR-0080)', () => {
  const mutationApproval: Ready = { ...approval, by: 'github-actions', nightly: true };

  const mutation = (patch: Partial<TicketState> = {}) =>
    ticket({
      number: 40,
      labels: ['ready', 'mutation'],
      ready: mutationApproval,
      nightlyRun: true,
      ...patch,
    });

  const queuedMutation = item({ number: 40, ticket: known(mutation()) });
  const queuedOwners = item({ number: 12, ticket: known(ticket({ number: 12 })) });

  const merged = (patch: Partial<TicketState>) => {
    const merge = { at: ago(30), commit: 'c0ffee1234567', deployed: known(false) };

    return item({
      ticket: known(building({ open: false, closed: { merged: true, ...merge }, ...patch })),
      pullRequest: known(pullRequest({ status: 'merged', merged: merge })),
    });
  };

  test("a Ticket in flight in one lane doesn't hold the other's slot", () => {
    const ownersBuilding = item({
      ticket: known(building()),
      runs: known(runs({ active: [active('build')] })),
    });

    assert.deepEqual(all([ownersBuilding, queuedMutation]).map(outcome), [
      'building: nothing',
      'building: start build',
    ]);

    const mutationBuilding = item({
      number: 41,
      ticket: known(
        building({
          number: 41,
          labels: ['ready', 'mutation', 'building'],
          ready: mutationApproval,
        }),
      ),
      runs: known(runs({ active: [active('build')] })),
    });

    const [, mutationStarts, ownersStarts] = all([mutationBuilding, queuedMutation, queuedOwners]);

    assert.equal(mutationStarts && outcome(mutationStarts), 'building: start build');
    assert.equal(ownersStarts && outcome(ownersStarts), 'building: start build');
  });

  test("a Mutation ticket's merge frees its slot before it's Deployed; the Owner's still holds theirs", () => {
    const [mutationMerged, next] = all([
      merged({ labels: ['ready', 'mutation', 'building'], ready: mutationApproval }),
      queuedMutation,
    ]);

    assert.equal(mutationMerged && outcome(mutationMerged), 'merged: nothing');
    assert.equal(next && outcome(next), 'building: start build');

    const [, ownersWaits] = all([merged({}), queuedOwners]);

    assert.equal(ownersWaits && outcome(ownersWaits), 'waiting: nothing');
    assert.match(ownersWaits?.reason ?? '', /#10 is in flight until it is Deployed/);
  });

  /** Mutation ticket `number`, built, with its pull request changed by `patch`. */
  const mutationOnPr = (
    number: number,
    patch: Partial<PullRequestState> = {},
    ticketPatch: Partial<TicketState> = {},
  ) =>
    item({
      number,
      ticket: known(
        building({
          number,
          labels: ['ready', 'mutation', 'building'],
          ready: mutationApproval,
          nightlyRun: true,
          ...ticketPatch,
        }),
      ),
      pullRequest: known(pullRequest(patch)),
    });

  /** The status `mutation-merge.sh` sets on a head it leaves to the Owner. */
  const marked: PullRequestState['statuses'] = known([
    {
      context: 'mutation-merge',
      state: 'success',
      description: "Yours to merge: the factory won't merge it itself",
      at: ago(5),
    },
  ]);

  /** Reviewed, and left to the Owner by `mutation-merge.sh`, which marks its head. */
  const reviewed = mutationOnPr(41, { statuses: marked });

  const handedOver = mutationOnPr(42, { labels: ['factory', 'needs-human'] });

  const answering = item({
    number: 43,
    // `needs-info` takes the `ready` label off, so no Approval is left to read the lane from.
    ticket: known(
      mutation({ number: 43, labels: ['mutation', 'needs-info'], ready: null, held: 'needs-info' }),
    ),
  });

  test('one Mutation ticket Parked on the Owner frees the lane: the next one builds (ADR-0115)', () => {
    for (const parked of [reviewed, handedOver, answering]) {
      const [, next] = all([parked, queuedMutation]);

      assert.equal(next && outcome(next), 'building: start build', `beside #${parked.number}`);
    }
  });

  test('a Mutation ticket in flight holds no slot: the next starts beside it, whatever its state (ADR-0123)', () => {
    const checking = mutationOnPr(45, {
      checks: known([passed({ status: 'in_progress', conclusion: null, completedAt: null })]),
      review: known(null),
    });

    const markedEarly = mutationOnPr(46, {
      checks: known([passed({ status: 'in_progress', conclusion: null, completedAt: null })]),
      review: known(null),
      statuses: marked,
    });

    for (const states of [[mutationOnPr(41)], [checking], [checking, reviewed], [markedEarly]]) {
      const next = all([...states, queuedMutation]).at(-1);

      assert.equal(next && outcome(next), 'building: start build');
    }
  });

  test('a Mutation ticket answered and labeled `ready` again is not Parked: it builds', () => {
    const answered = item({
      number: 43,
      ticket: known(
        mutation({ number: 43, labels: ['ready', 'mutation', 'needs-info'], answered: true }),
      ),
    });

    const decisions = all([reviewed, answered, queuedMutation]);

    assert.ok(
      decisions.some((decision) => outcome(decision) === 'building: start build'),
      'one Parked beside it, so a Mutation ticket starts',
    );
  });

  test("two Parked and one that couldn't be read: the wait names the unreadable one", () => {
    const unreadable = item({ number: 9, ticket: unknown });
    const waits = all([reviewed, handedOver, unreadable, queuedMutation]).at(-1);

    assert.equal(waits && outcome(waits), 'waiting: nothing');
    assert.match(waits?.reason ?? '', /#9 couldn't be read/);
  });

  test('two Parked hold the lane, whichever way each waits, and name both (ADR-0115)', () => {
    for (const pair of [
      [reviewed, handedOver],
      [reviewed, answering],
      [handedOver, answering],
    ]) {
      const decisions = all([...pair, queuedMutation]);
      const waits = decisions.at(-1);

      assert.equal(waits && outcome(waits), 'waiting: nothing');
      assert.match(
        waits?.reason ?? '',
        new RegExp(`#${pair[0]?.number}, #${pair[1]?.number} all wait on the Owner`),
      );
    }
  });

  test("Parked Mutation tickets don't hold the Owner's lane, and a closed one isn't Parked", () => {
    const [, , ownersStarts] = all([reviewed, handedOver, queuedOwners]);

    assert.equal(ownersStarts && outcome(ownersStarts), 'building: start build');

    const closedHeld = item({
      number: 44,
      ticket: known(
        mutation({
          number: 44,
          open: false,
          closed: { merged: false, commit: null, at: ago(30), deployed: known(false) },
          held: 'needs-human',
        }),
      ),
    });

    const [, , next] = all([reviewed, closedHeld, queuedMutation]);

    assert.equal(next && outcome(next), 'building: start build');
  });

  test("past the lane's room in the hour, a Mutation ticket waits and the Owner's still starts (ADR-0123)", () => {
    const busy = known(runs({ started: { item: 0, hour: 12, day: 140, repeat: null } }));

    const [mutationWaits, ownersStarts] = all([
      item({ number: 40, ticket: known(mutation()), runs: busy }),
      item({ number: 12, ticket: known(ticket({ number: 12 })), runs: busy }),
    ]);

    assert.equal(mutationWaits && outcome(mutationWaits), 'waiting: nothing');
    assert.match(
      mutationWaits?.reason ?? '',
      /runs in the last 60 minutes \(12, counting 4 for each Mutation build started in them\) leave 4 for it within 15/,
    );
    assert.equal(ownersStarts && outcome(ownersStarts), 'building: start build');
  });

  test('every Mutation ticket starts at once, oldest first, as many as the hour has room for (ADR-0123)', () => {
    const queued = (number: number, minutes: number, hour: number) =>
      item({
        number,
        ticket: known(mutation({ number, ready: { ...mutationApproval, at: ago(minutes) } })),
        runs: known(runs({ started: { item: 0, hour, day: 0, repeat: null } })),
      });

    const started = (hour: number) =>
      all([
        queued(51, 100, hour),
        queued(52, 400, hour),
        queued(53, 300, hour),
        queued(54, 200, hour),
        queued(55, 50, hour),
      ])
        .filter((decision) => outcome(decision) === 'building: start build')
        .map((decision) => decision.number);

    // 4, 8 and 12 of the 15; a fourth would make 16.
    assert.deepEqual(started(0), [52, 53, 54]);
    assert.deepEqual(started(7), [52, 53]);
    assert.deepEqual(started(8), [52]);
    assert.deepEqual(started(12), []);

    const waits = all([
      queued(51, 100, 0),
      queued(52, 400, 0),
      queued(53, 300, 0),
      queued(54, 200, 0),
    ]).at(0);

    assert.match(waits?.reason ?? '', /4 for each of #52, #53, #54 starting now/);

    // A pass later, the three it started have made only their build runs (3 of the hour), but each
    // still takes 4 of the room, so no more start until it frees (ADR-0123).
    const inFlight = (number: number, build: 'active' | 'finished') =>
      item({
        number,
        ticket: known(
          building({
            number,
            labels: ['ready', 'mutation', 'building'],
            ready: mutationApproval,
            nightlyRun: true,
          }),
        ),
        runs: known(
          runs({
            active: build === 'active' ? [active('build')] : [],
            finished:
              build === 'finished'
                ? [{ name: `build #${number} -`, kind: 'build', sha: null, createdAt: ago(20) }]
                : [],
            started: { item: 0, hour: 3, day: 0, repeat: null },
          }),
        ),
        // A finished build opened its pull request, which CI is checking.
        pullRequest:
          build === 'finished'
            ? known(
                pullRequest({
                  checks: known([
                    passed({ status: 'in_progress', conclusion: null, completedAt: null }),
                  ]),
                  review: known(null),
                }),
              )
            : known(null),
      });

    const startedBeside = (states: WorkItemState[]) =>
      all(states)
        .filter((decision) => outcome(decision) === 'building: start build')
        .map((decision) => decision.number);

    assert.deepEqual(
      startedBeside([
        inFlight(52, 'active'),
        inFlight(53, 'finished'),
        inFlight(54, 'active'),
        queued(51, 100, 3),
        queued(55, 50, 3),
      ]),
      [],
    );

    // Two in the hour leave room for one more: 8 and 4 make 12, and a second would make 16.
    assert.deepEqual(
      startedBeside([
        inFlight(52, 'active'),
        inFlight(53, 'finished'),
        queued(51, 100, 2),
        queued(55, 50, 2),
      ]),
      [51],
    );
  });

  test("a Mutation ticket the Owner labeled `ready` is in the Owner's lane", () => {
    const ownersMutation = item({
      number: 40,
      ticket: known(mutation({ ready: approval })),
    });

    const ownersBuilding = item({
      ticket: known(building()),
      runs: known(runs({ active: [active('build')] })),
    });

    const [, waits] = all([ownersBuilding, ownersMutation]);

    assert.equal(waits && outcome(waits), 'waiting: nothing');
    assert.match(waits?.reason ?? '', /#10 is in flight until it is Deployed/);
  });

  test('a Work item that could not be read holds both slots', () => {
    const unreadable = item({ number: 9, ticket: unknown });

    assert.deepEqual(all([unreadable, queuedMutation, queuedOwners]).slice(1).map(outcome), [
      'waiting: nothing',
      'waiting: nothing',
    ]);
  });
});

describe('what ADR-0075 changes', () => {
  test('a Work item in needs-human holds nothing: another Ticket starts, and the Tickets it blocks still wait', () => {
    const handedOver = onPr(
      { labels: ['factory', 'needs-human'] },
      { number: 7, ticket: known(building({ number: 7 })) },
    );

    const decisions = all([
      handedOver,
      item(),
      item({
        number: 12,
        ticket: known(
          ticket({
            number: 12,
            ready: { ...approval, at: ago(10) },
            blockers: known([blocker(7, { labels: ['building'] })]),
          }),
        ),
      }),
    ]);

    assert.deepEqual(
      decisions.map((decision) => [decision.number, outcome(decision)]),
      [
        [7, 'needs-human: nothing'],
        [10, 'building: start build'],
        [12, 'waiting: nothing'],
      ],
    );
    assert.match(decisions[2]?.reason ?? '', /blocked by #7/);
  });

  test('a waiting-for-answers Ticket holds nothing either', () => {
    const waitingForAnswers = item({
      number: 7,
      ticket: known(
        building({ number: 7, held: 'needs-info', labels: ['building', 'needs-info'] }),
      ),
    });

    assert.deepEqual(all([waitingForAnswers, item()]).map(outcome), [
      'needs-info: nothing',
      'building: start build',
    ]);
  });

  test("a build that ended without a pull request is started again, and handed over after the policy's two", () => {
    const failed = (count: number) =>
      item({
        ticket: known(building()),
        runs: known(
          runs({ finished: Array.from({ length: count }, () => finished('build', 100)) }),
        ),
      });

    const again = one(failed(1));

    assert.equal(outcome(again), 'building: start build');
    assert.equal(again.action.type === 'start' && again.action.attempt, 2);
    expect(failed(2), 'needs-human: hand-over');
    expect(failed(2), 'building: start build', { ...policy, builds: 3 });

    // A build from before it was last labeled `building` (the Owner handed it back) doesn't count.
    expect(
      item({
        ticket: known(building({ building: { since: ago(10) } })),
        runs: known(runs({ finished: [finished('build', 100), finished('build', 90)] })),
      }),
      'building: nothing',
    );
  });

  test("a merge not Deployed after the policy's 3 hours is handed over, naming the merge commit", () => {
    const merged = (minutes: number) =>
      onPr({
        status: 'merged',
        merged: { at: ago(minutes), commit: 'c0ffee1234567', deployed: known(false) },
      });

    expect(merged(179), 'merged: nothing');

    const late = one(merged(180));

    assert.equal(outcome(late), 'needs-human: hand-over');
    assert.match(late.reason, /c0ffee1/);
    expect(merged(180), 'merged: nothing', { ...policy, undeployedMinutes: 240 });
  });

  /** Ticket #10 as `gather` lists it once its pull request merged `minutes` ago: closed, with the merge. */
  const mergedTicket = (minutes: number, deployed: boolean) => {
    const merge = { at: ago(minutes), commit: 'c0ffee1234567', deployed: known(deployed) };

    return item({
      ticket: known(building({ open: false, closed: { merged: true, ...merge } })),
      pullRequest: known(pullRequest({ status: 'merged', merged: merge })),
    });
  };

  const next = item({ number: 12, ticket: known(ticket({ number: 12 })) });

  test('a closed Ticket whose merge is not Deployed holds the build slot, as dispatch.sh does', () => {
    const [merged, waiting] = all([mergedTicket(30, false), next]);

    assert.equal(merged && outcome(merged), 'merged: nothing');
    assert.equal(waiting && outcome(waiting), 'waiting: nothing');
    assert.match(waiting?.reason ?? '', /#10 is in flight until it is Deployed/);

    const [deployed, started] = all([mergedTicket(30, true), next]);

    assert.equal(deployed && outcome(deployed), 'deployed: nothing');
    assert.equal(started && outcome(started), 'building: start build');
  });

  test("a closed Ticket's merge not Deployed after the policy's 3 hours is handed over, naming the merge commit and the wait, and frees the slot", () => {
    const [late, started] = all([mergedTicket(200, false), next]);

    assert.equal(late && outcome(late), 'needs-human: hand-over');
    assert.match(late?.reason ?? '', /merge c0ffee1 is not Deployed 200 minutes after it merged/);
    assert.equal(started && outcome(started), 'building: start build');
  });
});

describe("a pull request: attempt.sh's and sweep-prs.sh's cases", () => {
  const attempts = (
    patch: Partial<{
      ciFix: number;
      rework: number;
      minorPasses: number;
      conflict: { main: string; count: number }[];
    }>,
  ) => known({ since: null, ciFix: 0, rework: 0, minorPasses: 0, conflict: [], ...patch });

  const failure = passed({ conclusion: 'failure' });

  test('CI failed: the CI fixer, two Attempts since the last human push, then a hand-over', () => {
    const first = one(onPr({ checks: known([failure]) }));

    assert.equal(outcome(first), 'fixing: start ci-fix');
    assert.deepEqual(first.action, {
      type: 'start',
      executor: 'ci-fix',
      item: 10,
      head: HEAD,
      attempt: 1,
      minor: false,
    });
    expect(
      onPr({ checks: known([failure]), attempts: attempts({ ciFix: 1 }) }),
      'fixing: start ci-fix',
    );
    expect(
      onPr({ checks: known([failure]), attempts: attempts({ ciFix: 2 }) }),
      'needs-human: hand-over',
    );
  });

  test("the CI fixer has answered this failure: wait, then hand over after the sweeper's threshold", () => {
    const fixed = (failedAgo: number) =>
      onPr(
        {
          checks: known([passed({ conclusion: 'failure', completedAt: ago(failedAgo) })]),
          attempts: attempts({ ciFix: 1 }),
        },
        { runs: known(runs({ finished: [finished('ci-fix', failedAgo - 1)] })) },
      );

    expect(fixed(30), 'fixing: nothing');
    expect(fixed(121), 'needs-human: hand-over');
  });

  test('the reviewer asked for changes: Rework, two Attempts, then a hand-over', () => {
    const changes = known({ ...ready, verdict: 'changes' as const });

    expect(onPr({ review: changes }), 'reworking: start rework');
    expect(onPr({ review: changes, attempts: attempts({ rework: 1 }) }), 'reworking: start rework');
    expect(onPr({ review: changes, attempts: attempts({ rework: 2 }) }), 'needs-human: hand-over');
  });

  test('Rework has answered the changes: wait, then hand over after the threshold', () => {
    const answered = (reviewedAgo: number) =>
      onPr(
        { review: known({ ...ready, verdict: 'changes' as const, at: ago(reviewedAgo) }) },
        { runs: known(runs({ finished: [finished('rework', reviewedAgo - 1)] })) },
      );

    expect(answered(30), 'reworking: nothing');
    expect(answered(121), 'needs-human: hand-over');
  });

  test("a ready Review with minor findings gets the one Minor pass, not an Attempt; after it, the Owner's turn", () => {
    const minor = known({ ...ready, minor: 2 });
    const pass = one(onPr({ review: minor }));

    assert.equal(outcome(pass), 'reworking: start rework');
    assert.equal(pass.action.type === 'start' && pass.action.minor, true);
    assert.equal(pass.action.type === 'start' && pass.action.attempt, null);
    expect(onPr({ review: minor, attempts: attempts({ minorPasses: 1 }) }), 'reviewed: nothing');
    expect(onPr({ review: minor, labels: ['autofix'] }), 'reviewed: nothing');
  });

  test("a ready Review of the head: the Owner's turn", () => {
    expect(onPr(), 'reviewed: nothing');
  });

  test('a conflict: the resolver, counted per commit of main', () => {
    const conflicting = (conflict: { main: string; count: number }[]) =>
      onPr({ mergeable: known('CONFLICTING'), attempts: attempts({ conflict }) });

    expect(conflicting([]), 'resolving: start conflict');
    expect(conflicting([{ main: MAIN.slice(0, 7), count: 2 }]), 'needs-human: hand-over');
    expect(conflicting([{ main: 'aaaaaaa', count: 2 }]), 'resolving: start conflict');

    const second = one(conflicting([{ main: MAIN.slice(0, 7), count: 1 }]));

    assert.equal(second.action.type === 'start' && second.action.attempt, 2);
  });

  test("a conflict waits while CI on main hasn't passed, as the resolver merges only a green main", () => {
    const conflicting = onPr({ mergeable: known('CONFLICTING'), attempts: attempts({}) });

    expect({ ...conflicting, mainCi: known('running') }, 'resolving: nothing');
    expect({ ...conflicting, mainCi: known('failed') }, 'resolving: nothing');
    assert.match(
      one({ ...conflicting, mainCi: known('running') }).reason,
      /whose CI hasn't finished, so the factory waits/,
    );
    // Not read: the resolver's own job checks main again, so it doesn't hold the conflict up.
    expect(
      { ...conflicting, mainCi: { known: false, missing: 'CI on main was not read' } },
      'resolving: start conflict',
    );
    // At the Attempt limit it's handed over whatever main's CI says.
    expect(
      {
        ...onPr({
          mergeable: known('CONFLICTING'),
          attempts: attempts({ conflict: [{ main: MAIN.slice(0, 7), count: 2 }] }),
        }),
        mainCi: known('running'),
      },
      'needs-human: hand-over',
    );
  });

  test("a conflict on a pull request that isn't the factory's: hand over", () => {
    expect(
      onPr({ mergeable: known('CONFLICTING'), labels: ['autofix'] }),
      'needs-human: hand-over',
    );
  });

  test('mergeability unknown: not resolving, it waits for GitHub to compute it', () => {
    const decision = one(onPr({ mergeable: known('UNKNOWN') }));

    assert.equal(outcome(decision), 'checking: nothing');
    assert.match(decision.reason, /GitHub is still working out/);
  });

  test('a cancelled check is rerun once, then handed over', () => {
    const cancelled = passed({ name: 'e2e', conclusion: 'cancelled' });
    const rerun = one(onPr({ checks: known([passed(), cancelled]) }));

    assert.equal(outcome(rerun), 'checking: rerun');
    assert.deepEqual(rerun.action, { type: 'rerun', head: HEAD, checks: ['e2e'] });
    expect(onPr({ checks: known([{ ...cancelled, runs: 2 }]) }), 'needs-human: hand-over');
  });

  test("CI that hasn't started: wait, then hand over after the sweeper's 30 minutes", () => {
    expect(onPr({ checks: known([]), headAt: known(ago(10)) }), 'checking: nothing');
    expect(onPr({ checks: known([]), headAt: known(ago(31)) }), 'needs-human: hand-over');
  });

  test("only skipped checks (a label's workflow whose job didn't apply): CI hasn't started, so no Review yet", () => {
    const skipped = passed({ name: 'review', conclusion: 'skipped' });

    expect(
      onPr({ checks: known([skipped]), headAt: known(ago(1)), review: known(null) }),
      'checking: nothing',
    );
    expect(
      onPr({ checks: known([skipped, passed()]), headAt: known(ago(1)), review: known(null) }),
      'reviewing: start review',
    );
  });

  test('CI running: wait, then hand over after 90 minutes', () => {
    const running = (minutes: number) =>
      onPr({
        checks: known([
          passed({
            status: 'in_progress',
            conclusion: null,
            completedAt: null,
            startedAt: ago(minutes),
          }),
        ]),
      });

    expect(running(10), 'checking: nothing');
    expect(running(91), 'needs-human: hand-over');
  });

  test('CI passed and no Review of the head: start the reviewer; it ran and left none: hand over after 90 minutes', () => {
    const older = known({ ...ready, commit: '1234567' });

    expect(onPr({ review: older }), 'reviewing: start review');
    expect(onPr({ review: known(null) }), 'reviewing: start review');

    const reviewed = (passedAgo: number) =>
      onPr(
        { review: known(null), checks: known([passed({ completedAt: ago(passedAgo) })]) },
        { runs: known(runs({ finished: [finished('review', passedAgo - 1)] })) },
      );

    expect(reviewed(30), 'reviewing: nothing');
    expect(reviewed(61), 'reviewing: nothing');
    expect(reviewed(91), 'needs-human: hand-over');
  });

  test("handed back after the review went stale, a review run from before doesn't count: start the reviewer once more", () => {
    // CI passed 200 minutes ago; the reviewer was asked 199 minutes ago (the guard refused it).
    const back = (handedBackAgo: number, ranAgo: number[], where: 'ticket' | 'pr' = 'ticket') =>
      onPr(
        {
          review: known(null),
          checks: known([passed({ completedAt: ago(200) })]),
          handedBack: where === 'pr' ? ago(handedBackAgo) : null,
        },
        {
          ticket: known(building({ handedBack: where === 'ticket' ? ago(handedBackAgo) : null })),
          runs: known(runs({ finished: ranAgo.map((minutes) => finished('review', minutes)) })),
        },
      );

    expect(back(5, [199]), 'reviewing: start review');
    expect(back(5, [199], 'pr'), 'reviewing: start review');
    // The new run gets the stale limit again, counted from the hand-back.
    expect(back(30, [199, 29]), 'reviewing: nothing');
    expect(back(95, [199, 94]), 'needs-human: hand-over');
    // A hand-back before the review went stale changes nothing.
    expect(back(150, [199]), 'needs-human: hand-over');
  });

  test("a pull request whose head can't be read waits", () => {
    expect(onPr({ head: unknown }), 'checking: nothing');
  });
});

describe('Executors, the run limits, the stop and mentions', () => {
  test('an Executor queued or running: nothing more starts, and the state names it', () => {
    const running = (kind: RunKind, state: WorkItemState) =>
      outcome(one({ ...state, runs: known(runs({ active: [active(kind, 'queued')] })) }));

    assert.equal(running('build', item()), 'building: nothing');
    assert.equal(running('ci-fix', onPr()), 'fixing: nothing');
    assert.equal(running('review', onPr()), 'reviewing: nothing');
    assert.equal(running('rework', onPr()), 'reworking: nothing');
    assert.equal(running('conflict', onPr()), 'resolving: nothing');
  });

  test("a running mention keeps the pull request's state, and says it's running", () => {
    const decision = one(onPr({}, { runs: known(runs({ active: [active('mention')] })) }));

    assert.equal(outcome(decision), 'reviewed: nothing');
    assert.match(decision.reason, /mention Executor/);
  });

  test('at or past a run limit it still asks, so the guard refuses the run past it and the loop stays stopped (ADR-0093)', () => {
    const counted = (started: RunsState['started']) =>
      one({ ...onPr({ review: known(null) }), runs: known(runs({ started })) });

    for (const started of [
      { item: policy.limits.item, hour: 0, day: 0 },
      { item: 0, hour: policy.limits.hour, day: 0 },
      { item: 0, hour: 0, day: policy.limits.day },
    ].map((counts) => ({ ...counts, repeat: null }))) {
      assert.equal(outcome(counted(started)), 'reviewing: start review');
    }
  });

  test('while the factory is stopped nothing starts, and it says which issue to close', () => {
    const stopped = one({ ...onPr({ review: known(null) }), stopped: known(77) });

    assert.equal(outcome(stopped), 'reviewing: nothing');
    assert.match(stopped.reason, /the factory is stopped \(#77\)/);

    const ticketWaits = one(item({ stopped: known(77) }));

    assert.equal(outcome(ticketWaits), 'waiting: nothing');
    assert.match(ticketWaits.reason, /closes that issue/);
  });

  test("a stop that can't be read: nothing starts", () => {
    const decision = one(item({ stopped: unknown }));

    assert.equal(outcome(decision), 'waiting: nothing');
    assert.match(decision.reason, /whether the factory is stopped couldn't be read/);
  });

  test('a stopped Ticket leaves the build slot to no one: the next waits too', () => {
    const next = item({
      number: 12,
      ticket: known(ticket({ number: 12, ready: { ...approval, at: ago(10) } })),
      stopped: known(77),
    });

    assert.deepEqual(all([item({ stopped: known(77) }), next]).map(outcome), [
      'waiting: nothing',
      'waiting: nothing',
    ]);
  });

  test("runs that can't be read: nothing starts", () => {
    const decision = one(item({ runs: unknown }));

    assert.equal(outcome(decision), 'waiting: nothing');
    assert.match(decision.reason, /couldn't be read/);
    assert.equal(
      outcome(one(onPr({ review: known(null) }, { runs: unknown }))),
      'reviewing: nothing',
    );
  });

  test("the Owner's @claude after the last answer starts the mention Executor, once nothing else runs", () => {
    const asked = (patch: Partial<RunsState> = {}) =>
      onPr({ mention: known(ago(5)) }, { runs: known(runs(patch)) });

    const decision = one(asked());

    assert.equal(outcome(decision), 'reviewed: start mention');
    assert.equal(decision.action.type === 'start' && decision.action.head, HEAD);
    expect(asked({ finished: [finished('mention', 2)] }), 'reviewed: nothing');
    expect(asked({ active: [active('rework')] }), 'reworking: nothing');
    // An older answer doesn't answer a newer mention.
    expect(asked({ finished: [finished('mention', 30)] }), 'reviewed: start mention');
  });

  test("the Owner's @claude on a pull request handed over starts nothing, since every Executor's guard refuses needs-human", () => {
    expect(
      onPr({ mention: known(ago(5)), labels: ['factory', 'needs-human'] }),
      'needs-human: nothing',
    );
  });
});

describe("Dependabot's pull requests", () => {
  test("only Dependabot's commits: not reviewed, the Owner's turn once CI passes", () => {
    expect(alone({ dependabotOnly: true, labels: [], review: known(null) }), 'reviewed: nothing');
  });

  test('anyone else pushed to it: reviewed like any other', () => {
    expect(alone({ labels: ['autofix'], review: known(null) }), 'reviewing: start review');
  });

  test('CI failed: the CI fixer only when it is labeled autofix', () => {
    const failing = known([passed({ conclusion: 'failure' })]);

    expect(alone({ dependabotOnly: true, labels: [], checks: failing }), 'checking: nothing');
    expect(
      alone({ dependabotOnly: true, labels: ['autofix'], checks: failing }),
      'fixing: start ci-fix',
    );
  });

  test("a conflict: left to Dependabot's own rebase, never handed over or resolved, autofix or not", () => {
    for (const labels of [[], ['autofix']]) {
      const decision = one(
        alone({ dependabotOnly: true, labels, mergeable: known('CONFLICTING') }),
      );

      assert.equal(outcome(decision), 'checking: nothing');
      assert.equal(decision.ownersTurn, true);
      assert.match(decision.reason, /`@dependabot rebase`/);
    }
  });

  test('a conflict once anyone else pushed to it: handed over, as Dependabot no longer rebases it', () => {
    expect(
      alone({ labels: ['autofix'], mergeable: known('CONFLICTING') }),
      'needs-human: hand-over',
    );
  });

  test('labeled neither factory nor autofix: reviewed, but never handed over or rerun, as the sweeper leaves it', () => {
    const unswept = (patch: Partial<PullRequestState>) => alone({ labels: [], ...patch });

    expect(unswept({ review: known(null) }), 'reviewing: start review');
    expect(unswept({ mergeable: known('CONFLICTING') }), 'checking: nothing');
    expect(unswept({ checks: known([]), headAt: known(ago(31)) }), 'checking: nothing');
    expect(
      unswept({
        checks: known([
          passed({
            status: 'in_progress',
            conclusion: null,
            completedAt: null,
            startedAt: ago(91),
          }),
        ]),
      }),
      'checking: nothing',
    );
    expect(unswept({ checks: known([passed({ conclusion: 'cancelled' })]) }), 'checking: nothing');
    expect(
      alone(
        { labels: [], review: known(null), checks: known([passed({ completedAt: ago(61) })]) },
        { runs: known(runs({ finished: [finished('review', 60)] })) },
      ),
      'reviewing: nothing',
    );
  });

  test("labeled neither factory nor autofix: a wait on the Owner is marked the Owner's turn, a wait on CI isn't", () => {
    const unswept = (patch: Partial<PullRequestState>) => one(alone({ labels: [], ...patch }));

    const running = (minutes: number) =>
      known([
        passed({
          status: 'in_progress',
          conclusion: null,
          completedAt: null,
          startedAt: ago(minutes),
        }),
      ]);

    for (const decision of [
      unswept({ mergeable: known('CONFLICTING') }),
      unswept({ checks: known([]), headAt: known(ago(31)) }),
      unswept({ checks: running(91) }),
      unswept({ checks: known([passed({ conclusion: 'failure' })]) }),
      unswept({ checks: known([passed({ conclusion: 'cancelled' })]) }),
    ]) {
      assert.equal(decision.ownersTurn, true, decision.reason);
    }

    assert.equal(unswept({ checks: running(1) }).ownersTurn, undefined);
    assert.equal(one(alone({ checks: running(91) })).ownersTurn, undefined);
  });

  test("changes asked on one the factory doesn't rework: the Owner's turn", () => {
    expect(
      alone({ labels: ['autofix'], review: known({ ...ready, verdict: 'changes' }) }),
      'reviewed: nothing',
    );
  });
});

describe('decide is pure', () => {
  test('the same states give the same decisions, and are left as they were', () => {
    const states = [item(), onPr({ review: known(null) }, { number: 7 }), alone()];
    const before = JSON.stringify(states);

    assert.deepEqual(decide(states, policy), decide(states, policy));
    assert.equal(JSON.stringify(states), before);
  });
});

describe('every state has a sentence', () => {
  test("a Work item GitHub couldn't fully answer about waits, saying what was missing", () => {
    for (const state of [item({ ticket: unknown }), item({ pullRequest: unknown })]) {
      const decision = one(state);

      assert.equal(outcome(decision), 'waiting: nothing');
      assert.match(decision.reason, /it was not gathered/);
    }
  });

  test('a Work item that could not be read may be the one in flight, so it holds the build slot', () => {
    const next = item({
      number: 12,
      ticket: known(ticket({ number: 12 })),
    });

    for (const unreadable of [item({ ticket: unknown }), item({ pullRequest: unknown })]) {
      const [, waiting] = all([unreadable, next]);

      assert.ok(waiting !== undefined);
      assert.equal(outcome(waiting), 'waiting: nothing');
      assert.match(waiting.reason, /#10 couldn't be read/);
    }
  });

  test('every state named by these cases is one of the fourteen', () => {
    const named = new Set(
      all([
        // In flight beside the pull requests below, so it waits for the slot.
        item({ number: 20, ticket: known(ticket({ number: 20 })) }),
        item({ number: 21, ticket: known(building({ number: 21, building: { since: ago(10) } })) }),
        withTicket({ held: 'needs-info' }),
        onPr({ checks: known([]) }),
        onPr({ checks: known([passed({ conclusion: 'failure' })]) }),
        onPr({ review: known(null) }),
        onPr({ review: known({ ...ready, verdict: 'changes' }) }),
        onPr({ mergeable: known('CONFLICTING') }),
        onPr(),
        onPr({ status: 'merged', merged: { at: ago(10), commit: 'm1', deployed: known(false) } }),
        onPr({ status: 'merged', merged: { at: ago(10), commit: 'm1', deployed: known(true) } }),
        withTicket({ held: 'needs-human' }),
        inBatch(),
        inBatch({ tickets: [{ number: 10, open: false, labels: [] }] }),
      ]).map((decision) => decision.state),
    );

    assert.deepEqual([...named].sort(), [...STATES].sort());
  });
});

describe('a Batch (ADR-0082)', () => {
  const member = (number: number, branch: string | null, patch: Partial<TicketState> = {}) =>
    item({
      number,
      ticket: known(ticket({ number, batch: { spec: 50, branch }, ...patch })),
    });

  test('its branch opens before its first build: the Ticket next to build waits while the batch merger opens it', () => {
    const [ticketDecision, batchDecision] = all(
      [member(10, null), inBatch({ branch: null })],
      batches,
    );

    assert.ok(ticketDecision !== undefined && batchDecision !== undefined);
    assert.equal(outcome(ticketDecision), 'waiting: nothing');
    assert.match(ticketDecision.reason, /batch\/50 isn't open yet/);
    assert.equal(outcome(batchDecision), 'collecting: start batch-open');
    assert.deepEqual(batchDecision.action, {
      type: 'start',
      executor: 'batch-open',
      item: 50,
      head: null,
      attempt: null,
      minor: false,
    });
  });

  test('the batch merger opens it once, and when no branch appears the Batch is handed over, its Tickets still waiting', () => {
    const tried = (minutes: number) =>
      inBatch(
        { branch: null },
        {
          runs: known(
            runs({
              finished: [
                {
                  name: 'batch-open #50 -',
                  kind: 'batch-open',
                  sha: null,
                  createdAt: ago(minutes),
                },
              ],
            }),
          ),
        },
      );

    const [waiting, again] = all([member(10, null), tried(10)], batches);

    assert.equal(waiting && outcome(waiting), 'waiting: nothing');
    assert.equal(again && outcome(again), 'collecting: nothing');

    const [held, stuck] = all([member(10, null), tried(40)], batches);

    assert.equal(held && outcome(held), 'waiting: nothing');
    assert.equal(stuck && outcome(stuck), 'needs-human: hand-over');

    const [still] = all([member(10, null), inBatch({ branch: null, held: true })], batches);

    assert.equal(still && outcome(still), 'waiting: nothing');
  });

  test('once you remove needs-human after the hand-over, the batch merger opens it once more, and hands it over again when that run fails too', () => {
    const opened = (minutes: number): FinishedRun => ({
      name: 'batch-open #50 -',
      kind: 'batch-open',
      sha: null,
      createdAt: ago(minutes),
    });

    const at = (patch: Partial<BatchState>, finished: FinishedRun[]) =>
      all([member(10, null), inBatch(patch, { runs: known(runs({ finished })) })], batches)[1];

    const steps: [string, Partial<BatchState>, FinishedRun[], string][] = [
      ['open', { branch: null }, [], 'collecting: start batch-open'],
      ['waiting on its run', { branch: null }, [opened(10)], 'collecting: nothing'],
      ['stale', { branch: null }, [opened(80)], 'needs-human: hand-over'],
      ['handed over', { branch: null, held: true }, [opened(80)], 'needs-human: nothing'],
      [
        'needs-human removed',
        { branch: null, handedBack: ago(5) },
        [opened(80)],
        'collecting: start batch-open',
      ],
      [
        'waiting on the second run',
        { branch: null, handedBack: ago(5) },
        [opened(80), opened(3)],
        'collecting: nothing',
      ],
      ['its branch exists', { handedBack: ago(5) }, [opened(80), opened(3)], 'collecting: nothing'],
      [
        'the second run failed too',
        { branch: null, handedBack: ago(45) },
        [opened(80), opened(40)],
        'needs-human: hand-over',
      ],
    ];

    for (const [step, patch, finished, expected] of steps) {
      const decision = at(patch, finished);

      assert.equal(decision && outcome(decision), expected, step);
    }

    // A removal that followed no hand-over (the label was on for another reason) changes nothing:
    // a first open is a first open, and a run still in its stale window isn't rerun.
    const first = at({ branch: null, handedBack: ago(5) }, []);

    assert.equal(first && outcome(first), 'collecting: start batch-open');
    assert.match(first?.reason ?? '', /One of its Tickets is next to build/);

    const early = at({ branch: null, handedBack: ago(5) }, [opened(10)]);

    assert.equal(early && outcome(early), 'collecting: nothing');

    const again = at({ branch: null, handedBack: ago(5) }, [opened(80)]);

    assert.match(again?.reason ?? '', /You removed `needs-human` from #50/);
    assert.match(at({ handedBack: ago(5) }, [])?.reason ?? '', /batch\/50/);
  });

  test('while the batch merger opens it, nothing more starts and the Ticket still waits', () => {
    const opening = runs({
      active: [{ name: 'batch-open #50 -', kind: 'batch-open', sha: null, status: 'queued' }],
    });

    const [ticketDecision, batchDecision] = all(
      [member(10, null), inBatch({ branch: null }, { runs: known(opening) })],
      batches,
    );

    assert.equal(ticketDecision && outcome(ticketDecision), 'waiting: nothing');
    assert.equal(batchDecision && outcome(batchDecision), 'collecting: nothing');
  });

  test('off, or once one of its Tickets was built before batches were on, it opens nothing and its Tickets build into main', () => {
    expect(inBatch({ branch: null }), 'collecting: nothing');
    assert.match(one(inBatch({ branch: null })).reason, /batches are off/);

    const started = inBatch({
      branch: null,
      tickets: [
        { number: 10, open: true, labels: ['ready'] },
        { number: 11, open: false, labels: [] },
      ],
    });

    const [ticketDecision, batchDecision] = all([member(10, null), started], batches);

    assert.equal(ticketDecision && outcome(ticketDecision), 'building: start build');
    assert.equal(batchDecision && outcome(batchDecision), 'collecting: nothing');

    for (const changed of [
      { specOpen: false },
      { tickets: [{ number: 10, open: true, labels: ['ready', 'building'] }] },
      { tickets: [] },
    ]) {
      expect(inBatch({ branch: null, ...changed }), 'collecting: nothing', batches);
    }
  });

  test('once its branch is open, its Tickets build into it, and it collects them, holding no build slot', () => {
    const [ticketDecision, batchDecision] = all([member(10, HEAD), inBatch()], batches);

    assert.equal(ticketDecision && outcome(ticketDecision), 'building: start build');
    assert.equal(batchDecision && outcome(batchDecision), 'collecting: nothing');
    assert.match(batchDecision?.reason ?? '', /#10 is still open/);
  });

  test('while its Tickets build, main moving on is merged into its branch, once CI has passed on main, and once', () => {
    const behind = { branch: { head: HEAD, containsMain: known(false) } };

    expect(inBatch(behind), 'collecting: start batch-update');
    expect(inBatch(behind, { mainCi: known('running') }), 'collecting: nothing');
    expect(inBatch(behind, { mainCi: known('failed') }), 'collecting: nothing');
    expect(
      inBatch(behind, { runs: known(runs({ finished: [batchRun('batch-update', 10)] })) }),
      'collecting: nothing',
    );

    const stuck = one(
      inBatch(behind, { runs: known(runs({ finished: [batchRun('batch-update', 40)] })) }),
    );

    assert.equal(outcome(stuck), 'needs-human: hand-over');
    assert.match(stuck.reason, /still doesn't contain main/);

    expect(inBatch({ branch: { head: HEAD, containsMain: unknown } }), 'collecting: nothing');
  });

  test("once every Ticket is closed, main isn't merged in: its Batch pull request opens without it (ADR-0091)", () => {
    const closed = { tickets: [{ number: 10, open: false, labels: [] }] };

    for (const containsMain of [known(false), unknown]) {
      const branch = { head: HEAD, containsMain };

      expect(inBatch({ ...closed, branch }), 'gating: start batch-pr');
      expect(inBatch({ ...closed, branch }, { mainCi: known('failed') }), 'gating: start batch-pr');

      // Its pull request open, a main it doesn't contain is the Owner's to take in there.
      const opened = one(
        inBatch(
          { ...closed, branch },
          { pullRequest: known(pullRequest({ number: 60, labels: ['batch'] })) },
        ),
      );

      assert.notEqual(outcome(opened), 'gating: start batch-update');
      assert.equal(opened.ownersTurn, true);
    }
  });

  test('once every Ticket is closed, its Batch pull request is opened, once', () => {
    const closed = { tickets: [{ number: 10, open: false, labels: [] }] };

    expect(inBatch(closed), 'gating: start batch-pr');
    expect(
      inBatch(closed, { runs: known(runs({ finished: [batchRun('batch-pr', 10)] })) }),
      'gating: nothing',
    );
    expect(
      inBatch(closed, { runs: known(runs({ finished: [batchRun('batch-pr', 40)] })) }),
      'needs-human: hand-over',
    );
  });

  test("its pull request is checked and reviewed as one the factory doesn't look after, and a ready Review is the Owner's turn", () => {
    const closed = { tickets: [{ number: 10, open: false, labels: [] }] };

    const pr = (patch: Partial<PullRequestState> = {}) =>
      known(pullRequest({ number: 60, labels: ['batch'], ...patch }));

    expect(inBatch(closed, { pullRequest: pr({ review: known(null) }) }), 'gating: start review');

    const reviewed = one(inBatch(closed, { pullRequest: pr() }));

    assert.equal(outcome(reviewed), 'gating: nothing');
    assert.equal(reviewed.ownersTurn, true);
    assert.match(reviewed.reason, /your turn to merge it/);

    const failed = one(
      inBatch(closed, { pullRequest: pr({ checks: known([passed({ conclusion: 'failure' })]) }) }),
    );

    assert.equal(outcome(failed), 'gating: nothing');
    assert.equal(failed.ownersTurn, true);
  });

  test('merged, it waits for a deploy and is handed over when none comes; closed without merging, the factory leaves it', () => {
    const merged = (minutes: number, deployed: boolean) =>
      inBatch(
        { specOpen: false, tickets: [], branch: null },
        {
          pullRequest: known(
            pullRequest({
              number: 60,
              status: 'merged',
              merged: { at: ago(minutes), commit: 'c0ffee1', deployed: known(deployed) },
            }),
          ),
        },
      );

    expect(merged(10, false), 'merged: nothing');
    expect(merged(10, true), 'deployed: nothing');
    expect(merged(200, false), 'needs-human: hand-over');
    expect(
      inBatch({}, { pullRequest: known(pullRequest({ number: 60, status: 'closed' })) }),
      'deployed: nothing',
    );
  });

  test("once every Ticket is closed, batch-update's own hold doesn't stop its Batch pull request, and any other does (ADR-0128)", () => {
    const closed = { tickets: [{ number: 10, open: false, labels: [] }] };
    const byUpdate = { held: true, heldByUpdate: true };
    const released = one(inBatch({ ...closed, ...byUpdate }));

    assert.equal(outcome(released), 'gating: start batch-pr');
    assert.match(released.reason, /no longer needs main/);
    assert.match(released.reason, /take the label off/);

    // Started once: the label is still on while the run goes, and a run that opened nothing is
    // handed over as without the hold.
    for (const [minutes, expected] of [
      [10, 'gating: nothing'],
      [40, 'needs-human: hand-over'],
    ] as const) {
      expect(
        inBatch(
          { ...closed, ...byUpdate },
          { runs: known(runs({ finished: [batchRun('batch-pr', minutes)] })) },
        ),
        expected,
      );
    }

    // The Owner's label, an Owner path's hand-over, or a hold that can't be read.
    expect(inBatch({ ...closed, held: true }), 'needs-human: nothing');
    // While a Ticket is open it still needs main, and without a branch there's nothing to open.
    expect(inBatch(byUpdate), 'needs-human: nothing');
    expect(inBatch({ ...closed, ...byUpdate, branch: null }), 'needs-human: nothing');
    // The Batch pull request's own hold is the Owner's.
    expect(
      inBatch(
        { ...closed, ...byUpdate },
        { pullRequest: known(pullRequest({ number: 60, labels: ['batch', 'needs-human'] })) },
      ),
      'needs-human: nothing',
    );
  });

  test('handed over on its Spec or its pull request, it waits for the Owner', () => {
    expect(inBatch({ held: true }), 'needs-human: nothing');
    expect(
      inBatch(
        { tickets: [] },
        { pullRequest: known(pullRequest({ number: 60, labels: ['batch', 'needs-human'] })) },
      ),
      'needs-human: nothing',
    );
    expect(inBatch({}, { batch: unknown }), 'collecting: nothing');
  });

  test("the Owner's `@claude` on its pull request isn't answered: it isn't the factory's own", () => {
    const asked = inBatch(
      { tickets: [] },
      {
        pullRequest: known(pullRequest({ number: 60, labels: ['batch'], mention: known(ago(5)) })),
      },
    );

    assert.notEqual(one(asked).action.type, 'start');
  });
});

describe('a Ticket in a Batch (ADR-0082)', () => {
  test('a Blocker merged into its own Batch is done; one merged into another waits for that Batch to deploy', () => {
    const withBlocker = (patch: Partial<BlockerState>) =>
      withTicket({
        batch: { spec: 50, branch: HEAD },
        blockers: known([blocker(3, { status: 'merged', deployed: known(false), ...patch })]),
      });

    expect(withBlocker({ batch: 50 }), 'building: start build');

    const other = one(withBlocker({ batch: 60 }));

    assert.equal(outcome(other), 'waiting: nothing');
    assert.match(other.reason, /blocked by #3, until each is merged and Deployed/);
    expect(withBlocker({ batch: 60, deployed: known(true) }), 'building: start build');
  });

  const intoBatch = (patch: Partial<PullRequestState> = {}, rest: Partial<WorkItemState> = {}) =>
    onPr({ base: 'batch/50', ...patch }, rest);

  test('a ready Review starts the batch merger on its head, after any Minor pass', () => {
    const decision = one(intoBatch());

    assert.equal(outcome(decision), 'reviewed: start batch-merge');
    assert.deepEqual(decision.action, {
      type: 'start',
      executor: 'batch-merge',
      item: 10,
      head: HEAD,
      attempt: null,
      minor: false,
    });

    expect(intoBatch({ review: known({ ...ready, minor: 2 }) }), 'reworking: start rework');
  });

  test('the batch merger runs on a head once, once more if its pull request stays open, then the Ticket is handed over', () => {
    expect(
      intoBatch({}, { runs: known(runs({ finished: [finished('batch-merge', 3)] })) }),
      'reviewed: nothing',
    );

    const again = one(
      intoBatch(
        { review: known({ ...ready, at: ago(60) }) },
        { runs: known(runs({ finished: [finished('batch-merge', 40)] })) },
      ),
    );

    assert.equal(outcome(again), 'reviewed: start batch-merge');
    assert.match(again.reason, /starts it once more/);

    const stuck = one(
      intoBatch(
        { review: known({ ...ready, at: ago(100) }) },
        {
          runs: known(
            runs({ finished: [finished('batch-merge', 80), finished('batch-merge', 40)] }),
          ),
        },
      ),
    );

    assert.equal(outcome(stuck), 'needs-human: hand-over');
    assert.match(stuck.reason, /batch merger ran twice/);
  });

  test("a conflict with its Batch branch is the Owner's: the resolver merges only main", () => {
    const decision = one(intoBatch({ mergeable: known('CONFLICTING') }));

    assert.equal(outcome(decision), 'needs-human: hand-over');
    assert.match(decision.reason, /conflicts with batch\/50/);
  });

  test("merged into its Batch branch, it frees the build slot and isn't handed over waiting for a deploy", () => {
    const merged = intoBatch(
      {
        status: 'merged',
        merged: { at: ago(500), commit: 'c0ffee1234567', deployed: known(false) },
      },
      {
        ticket: known(
          building({
            open: false,
            labels: ['ready'],
            closed: { merged: true, commit: 'c0ffee1234567', at: ago(499), deployed: known(false) },
          }),
        ),
      },
    );

    const next = item({ number: 12, ticket: known(ticket({ number: 12 })) });
    const [mergedDecision, nextDecision] = all([merged, next]);

    assert.equal(mergedDecision && outcome(mergedDecision), 'merged: nothing');
    assert.equal(mergedDecision?.batched, true);
    assert.match(mergedDecision?.reason ?? '', /Deployed when its Batch is/);
    assert.equal(nextDecision && outcome(nextDecision), 'building: start build');
  });

  test('merged into its Batch branch by the Owner, still open: the batch merger records the merge, once more if it stays open', () => {
    // The Owner's merge after a hand-over: its merge commit is what the batch merger records.
    const handMerged = (rest: Partial<WorkItemState> = {}) =>
      intoBatch(
        { status: 'merged', merged: { at: ago(90), commit: HEAD, deployed: known(false) } },
        rest,
      );

    const decision = one(handMerged());

    assert.equal(outcome(decision), 'merged: start batch-merge');
    assert.deepEqual(decision.action, {
      type: 'start',
      executor: 'batch-merge',
      item: 10,
      head: HEAD,
      attempt: null,
      minor: false,
    });
    assert.equal(decision.batched, true);
    assert.match(decision.reason, /record the merge and close it/);

    expect(
      handMerged({ runs: known(runs({ finished: [finished('batch-merge', 3)] })) }),
      'merged: nothing',
    );
    expect(
      handMerged({ runs: known(runs({ finished: [finished('batch-merge', 40)] })) }),
      'merged: start batch-merge',
    );

    // Twice and still open: the Owner runs it by hand, which `needs-human` would stop.
    const stuck = one(
      handMerged({
        runs: known(runs({ finished: [finished('batch-merge', 80), finished('batch-merge', 40)] })),
      }),
    );

    assert.equal(outcome(stuck), 'merged: nothing');
    assert.match(stuck.reason, /run the batch merger yourself/);
    assert.match(stuck.reason, new RegExp(`name \`batch-merge #10 ${SHA7}\``));

    // Still handed over: it waits for the Owner to remove `needs-human`.
    expect(
      handMerged({ ticket: known(building({ held: 'needs-human' })) }),
      'needs-human: nothing',
    );
  });
});
