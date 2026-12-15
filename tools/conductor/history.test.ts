// The history test (ADR-0075): every recorded Work item in `history/` replayed through `observe` and
// `decide` at every checkpoint the recorder could settle, expecting the step the factory took, or,
// where today's workflows were wrong, the step `known-faults.json` says the Conductor takes instead.
// It reads the fixtures and never changes them, `observe` or `decide` to fit one.

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { after, before, describe, test } from 'node:test';
import { type Action, type Decision, STATES, type StateName, decide } from './decide.ts';
import { type Fixture, parseFixture } from './fixture.ts';
import { Read, parseJson } from './json.ts';
import { observe } from './observe.ts';
import { policy } from './policy.ts';
import type { Checkpoint } from './record.ts';
import { RUN_KINDS, type RunKind } from './run-name.ts';
import type { Fact, WorkItemState } from './state.ts';

const HISTORY = new URL('history/', import.meta.url);
const FAULTS = 'known-faults.json';

/**
 * A checkpoint where what the factory did isn't what the Conductor should do, and what it does
 * instead: a fault of the workflows then (`workflow`), or of what the fixture can show (`record`:
 * another Work item's events, a Review GitHub shows only as it is now).
 */
interface KnownFault {
  readonly item: number;
  readonly at: string;
  readonly kind: 'workflow' | 'record';
  readonly fault: string;
  readonly action: Action;
}

const files = readdirSync(HISTORY)
  .filter((file) => /^[0-9]+\.json$/.test(file))
  .sort((a, b) => Number.parseInt(a, 10) - Number.parseInt(b, 10));

function readFixture(file: string): Fixture {
  return parseFixture(
    readFileSync(new URL(file, HISTORY), 'utf8'),
    `tools/conductor/history/${file}`,
  );
}

function parseKind(read: Read): RunKind {
  const kind = RUN_KINDS.find((candidate) => candidate === read.text());

  assert.ok(kind !== undefined, `${read.path} is not an Executor's kind`);

  return kind;
}

/** An action as `known-faults.json` writes it: `decide`'s own shape. */
function parseAction(read: Read): Action {
  const type = read.field('type').text();

  if (type === 'nothing') return { type };

  if (type === 'start') {
    const attempt = read.field('attempt');

    return {
      type,
      executor: parseKind(read.field('executor')),
      item: read.field('item').number(),
      head: read.field('head').optionalText(),
      attempt: attempt.absent() ? null : attempt.number(),
      minor: read.field('minor').boolean(),
    };
  }

  if (type === 'hand-over' || type === 'withdraw') return { type, reason: '' };

  assert.equal(type, 'rerun', `${read.path}.type is one of decide's actions`);

  return {
    type: 'rerun',
    head: read.field('head').text(),
    checks: read
      .field('checks')
      .items()
      .map((check) => check.text()),
  };
}

function readFaults(): KnownFault[] {
  const path = `history/${FAULTS}`;
  const read = new Read(parseJson(readFileSync(new URL(FAULTS, HISTORY), 'utf8'), path), path);

  return read.items().map((fault) => {
    const kind = fault.field('kind').text();

    assert.ok(kind === 'workflow' || kind === 'record', `${fault.path}.kind is workflow or record`);

    return {
      item: fault.field('item').number(),
      at: fault.field('at').text(),
      kind,
      fault: fault.field('fault').text(),
      action: parseAction(fault.field('action')),
    };
  });
}

const faults = readFaults();

const sameCommit = (a: string | null, b: string | null): boolean =>
  a === null || b === null ? a === b : a !== '' && b !== '' && (a.startsWith(b) || b.startsWith(a));

/**
 * Whether `decide`'s action is the one expected. A hand-over's or withdrawal's reason in a fixture
 * is what showed it, not `decide`'s sentence, so only their type is compared.
 */
function sameAction(expected: Action, actual: Action): boolean {
  if (expected.type === 'start' && actual.type === 'start') {
    return (
      expected.executor === actual.executor &&
      expected.item === actual.item &&
      sameCommit(expected.head, actual.head) &&
      expected.attempt === actual.attempt &&
      expected.minor === actual.minor
    );
  }

  if (expected.type === 'rerun' && actual.type === 'rerun') {
    return (
      sameCommit(expected.head, actual.head) &&
      [...expected.checks].sort().join('\n') === [...actual.checks].sort().join('\n')
    );
  }

  return expected.type === actual.type;
}

function describeAction(action: Action): string {
  if (action.type === 'start') {
    const head = action.head === null ? '' : ` on ${action.head.slice(0, 7)}`;

    const attempt = action.minor
      ? ', the Minor pass'
      : action.attempt === null
        ? ''
        : `, attempt ${action.attempt}`;

    return `start ${action.executor} for #${action.item}${head}${attempt}`;
  }

  if (action.type === 'rerun')
    return `rerun ${action.checks.join(', ')} on ${action.head.slice(0, 7)}`;

  return action.type;
}

const known = <T>(value: T): Fact<T> => ({ known: true, value });

/**
 * Another Ticket the dispatcher said was in flight at `at`: as `decide` would see it, a Ticket
 * `building` with its build run under way, so it holds a build slot (ADR-0047). Every recording
 * predates the two lanes (ADR-0080), when one slot served both, so it stands in the replayed
 * Ticket's own lane, `nightly` or not: the fixture doesn't hold the other Ticket's lane.
 */
function inFlight(number: number, at: string, nightly: boolean): WorkItemState {
  return {
    number,
    at,
    ticket: known({
      number,
      open: true,
      closed: null,
      labels: ['ready', 'building'],
      spec: false,
      ready: {
        by: nightly ? 'github-actions' : 'owner',
        at,
        approved: true,
        nightly,
        since: at,
        voided: false,
      },
      nightlyRun: nightly,
      held: null,
      handedBack: null,
      answered: false,
      building: { since: at },
      blockers: known([]),
      batch: null,
    }),
    pullRequest: known(null),
    runs: known({ active: [], finished: [], started: { item: 0, hour: 0, day: 0, repeat: null } }),
    main: { known: false, missing: 'it is another Work item' },
    mainCi: { known: false, missing: 'it is another Work item' },
    batch: known(null),
    stopped: known(null),
  };
}

/** `decide`'s decision for the fixture's Work item at a checkpoint, with the queue the dispatcher saw. */
function decideAt(fixture: Fixture, checkpoint: Checkpoint): Decision {
  const state = observe(fixture.raw, new Date(checkpoint.at));
  const nightly = state.ticket.known && state.ticket.value?.ready?.nightly === true;
  const others = checkpoint.building.map((number) => inFlight(number, state.at, nightly));
  const decision = decide([state, ...others], policy).find((d) => d.number === fixture.number);

  assert.ok(decision !== undefined, `decide returns a decision for #${fixture.number}`);

  return decision;
}

/** Every way `decide` differs at the fixture's settled checkpoints, one line each; none when it agrees. */
function differences(fixture: Fixture, reached: Set<StateName>): string[] {
  const found: string[] = [];

  for (const checkpoint of fixture.checkpoints) {
    const decision = decideAt(fixture, checkpoint);

    reached.add(decision.state);

    if (!('action' in checkpoint.next)) continue;

    const fault = faults.find((f) => f.item === fixture.number && f.at === checkpoint.at);
    const where = `#${fixture.number} at ${checkpoint.at} (${checkpoint.events.join('; ')})`;
    const factory = checkpoint.next.action;
    const returned = `decide returned ${describeAction(decision.action)} in state ${decision.state}: ${decision.reason}`;

    if (fault === undefined) {
      if (!sameAction(factory, decision.action)) {
        found.push(
          `${where}: expected ${describeAction(factory)} (${checkpoint.next.evidence}), ${returned}`,
        );
      }

      continue;
    }

    if (sameAction(factory, decision.action)) {
      found.push(
        `${where}: ${FAULTS} lists it ("${fault.fault}"), but decide now does what the factory did (${describeAction(factory)}): take it off the list.`,
      );
    } else if (!sameAction(fault.action, decision.action)) {
      found.push(
        `${where}: ${FAULTS} expects ${describeAction(fault.action)} instead of the factory's ${describeAction(factory)}, ${returned}`,
      );
    }
  }

  return found;
}

describe('the history test', { timeout: 10_000 }, () => {
  const reached = new Set<StateName>();
  let realFetch: typeof fetch;

  before(() => {
    // Offline: nothing here may call GitHub.
    realFetch = globalThis.fetch;
    globalThis.fetch = () => Promise.reject(new Error('the history test runs offline'));
  });

  after(() => {
    globalThis.fetch = realFetch;
  });

  for (const file of files) {
    test(`#${file.replace('.json', '')}: decide does at every settled checkpoint what the factory did, or what ${FAULTS} says`, () => {
      const found = differences(readFixture(file), reached);

      if (found.length > 0) assert.fail(`\n${found.join('\n')}`);
    });
  }

  test(`every entry in ${FAULTS} is a settled checkpoint of a recorded Work item`, () => {
    // Read from the fixtures themselves, so it doesn't depend on the tests above having run.
    const settled = new Set(
      files.flatMap((file) => {
        const fixture = readFixture(file);

        return fixture.checkpoints
          .filter((checkpoint) => 'action' in checkpoint.next)
          .map((checkpoint) => `#${fixture.number} at ${checkpoint.at}`);
      }),
    );

    const stale = faults.filter((fault) => !settled.has(`#${fault.item} at ${fault.at}`));

    assert.deepEqual(
      stale.map((fault) => `#${fault.item} at ${fault.at}`),
      [],
      `${FAULTS} lists checkpoints no fixture has, or one marked unknown: fix their time, or take them off.`,
    );
  });

  test('the states the recorded Work items reach', (t) => {
    const missed = STATES.filter((state) => !reached.has(state));

    t.diagnostic(
      missed.length === 0
        ? 'Every state in decide is reached by a checkpoint.'
        : `No checkpoint reaches ${missed.join(', ')}: record a Work item that did, if the factory's past has one.`,
    );

    assert.ok(reached.size > 0, 'some checkpoint was replayed');
  });
});
