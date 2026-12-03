// Evidence: a Work item's raw answers read into dated events, tested at the interface with the raw
// JSON `gather` returns. Times are minutes after 10:00 on 2026-11-20; the Owner is o.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  checksOf,
  closingCommit,
  fullSha,
  headAt,
  headBefore,
  includes,
  isHuman,
  latestEvent,
  readChecks,
  readComments,
  readCommits,
  readDeployments,
  readDispatches,
  readMain,
  readMentions,
  readMergeable,
  readPullRequest,
  readRuns,
  readStatuses,
  readTicket,
  statusMeaning,
  statusesOf,
} from './evidence.ts';
import { type Json, Missing } from './json.ts';
import {
  CHANGES_NEEDED,
  FIXING_MINOR,
  MINOR_YOURS,
  READY_FOR_YOU,
  REVIEWED,
  REVIEWING,
  REWORKING,
  WITH_MINOR,
  YOUR_TURN,
} from './markers.ts';
import type { RawWorkItem } from './raw.ts';

const minutes = (n: number): number => Date.UTC(2026, 10, 20, 10, n);

const time = (n: number): string => new Date(minutes(n)).toISOString();

const sha = (n: number): string => `${n}`.repeat(40);

const base: RawWorkItem = {
  number: 10,
  owner: 'o',
  ticket: null,
  blockers: [],
  pullRequest: null,
  checks: [],
  statuses: [],
  comments: [],
  mentions: [],
  main: [],
  deploys: [],
  inclusions: [],
  runs: [],
};

const with_ = (patch: Partial<RawWorkItem>): RawWorkItem => ({ ...base, ...patch });

const commit = (n: number, at: number, logins: (string | null)[]): Json => ({
  commit: {
    oid: sha(n),
    committedDate: time(at),
    authors: { nodes: logins.map((login) => ({ user: login === null ? null : { login } })) },
  },
});

const pullRequest = (patch: Record<string, Json> = {}): Json => ({
  number: 11,
  createdAt: time(0),
  author: { login: 'claude' },
  mergeable: 'MERGEABLE',
  commits: [],
  timeline: [],
  ...patch,
});

describe('commits', () => {
  const raw = with_({
    pullRequest: pullRequest({
      commits: [
        commit(2, 20, ['claude']),
        commit(1, 10, ['o']),
        commit(3, 30, [null]),
        commit(4, 40, ['dependabot[bot]']),
      ],
    }),
  });

  test('are oldest committed first, each saying whether a human or Dependabot alone wrote it', () => {
    assert.deepEqual(
      readCommits(raw).map((c) => [c.sha, c.at, c.human, c.dependabot]),
      [
        [sha(1), minutes(10), true, false],
        [sha(2), minutes(20), false, false],
        [sha(3), minutes(30), false, false],
        [sha(4), minutes(40), false, true],
      ],
    );
    assert.deepEqual(readCommits(base), [], 'none before a pull request');
  });

  test('a human has a login that is no bot’s: not claude, Dependabot or any [bot]', () => {
    assert.equal(isHuman('o'), true);

    for (const login of ['claude', 'claude-code', 'dependabot', 'github-actions[bot]', '', null])
      assert.equal(isHuman(login), false, `${login}`);
  });

  test('the head at a time is the latest committed by then, and before it the one before', () => {
    const commits = readCommits(raw);

    assert.equal(headAt(commits, minutes(20))?.sha, sha(2));
    assert.equal(headBefore(commits, minutes(20))?.sha, sha(1));
    assert.equal(headAt(commits, minutes(5)), null);
    assert.equal(fullSha(commits, '3333333'), sha(3));
    assert.equal(fullSha(commits, 'abcdef0'), 'abcdef0', 'a commit it lacks stays as written');
  });
});

describe('timelines', () => {
  const event = (type: string, at: number, patch: Record<string, Json> = {}): Json => ({
    __typename: type,
    createdAt: time(at),
    actor: { login: 'o' },
    ...patch,
  });

  const ticket = (timeline: Json[]): RawWorkItem =>
    with_({
      ticket: {
        number: 10,
        createdAt: time(-60),
        author: { login: 'o' },
        timeline,
        edits: [{ editedAt: time(3), editor: { login: 'someone' } }],
      },
    });

  test('label, title, close, reopen and merge events, oldest first; others are `other`', () => {
    const read = readTicket(
      ticket([
        event('ReopenedEvent', 5),
        event('LabeledEvent', 1, { label: { name: 'ready' } }),
        event('RenamedTitleEvent', 2),
        event('UnlabeledEvent', 3, { label: { name: 'ready' } }),
        event('ClosedEvent', 4, { closer: null }),
        event('CrossReferencedEvent', 6),
      ]),
    );

    assert.deepEqual(
      read?.timeline.map((e) => [e.kind, e.label]),
      [
        ['labeled', 'ready'],
        ['renamed', null],
        ['unlabeled', 'ready'],
        ['closed', null],
        ['reopened', null],
        ['other', null],
      ],
    );
    assert.deepEqual(read?.edits, [{ at: minutes(3), editor: 'someone' }]);
    assert.equal(readTicket(base), null);
  });

  test('what closed an issue: a merged pull request’s merge commit, a commit, or nothing', () => {
    const closedBy = (closer: Json) =>
      closingCommit(readTicket(ticket([event('ClosedEvent', 5, { closer })]))?.timeline ?? []);

    assert.deepEqual(
      closedBy({ __typename: 'PullRequest', merged: true, mergeCommit: { oid: 'm1' } }),
      { commit: 'm1', at: minutes(5) },
    );
    assert.deepEqual(closedBy({ __typename: 'Commit', oid: 'c1' }), {
      commit: 'c1',
      at: minutes(5),
    });
    assert.equal(closedBy({ __typename: 'PullRequest', merged: false, mergeCommit: null }), null);
    assert.equal(closedBy(null), null, 'closed by hand');
    assert.throws(() => closedBy({ __typename: 'PullRequest' }), Missing);
  });

  test('only the last close counts: merged, reopened, then closed by hand put nothing on main', () => {
    const timeline = readTicket(
      ticket([
        event('ClosedEvent', 5, {
          closer: { __typename: 'PullRequest', merged: true, mergeCommit: { oid: 'm1' } },
        }),
        event('ReopenedEvent', 6),
        event('ClosedEvent', 7, { closer: null }),
      ]),
    )?.timeline;

    assert.equal(closingCommit(timeline ?? []), null);
  });

  test('a merged pull request’s event carries its merge commit; Dependabot’s is marked', () => {
    const pr = readPullRequest(
      with_({
        pullRequest: pullRequest({
          author: { login: 'dependabot' },
          timeline: [event('MergedEvent', 9, { commit: { oid: 'm9' } })],
        }),
      }),
    );

    assert.deepEqual(pr?.timeline[0]?.commit, { known: true, value: 'm9' });
    assert.equal(pr?.dependabot, true);
    assert.equal(readPullRequest(with_({ pullRequest: pullRequest() }))?.dependabot, false);
  });

  test('mergeability is one of GitHub’s three values', () => {
    assert.equal(readMergeable(with_({ pullRequest: pullRequest() })), 'MERGEABLE');
    assert.throws(
      () => readMergeable(with_({ pullRequest: pullRequest({ mergeable: 'MAYBE' }) })),
      /pullRequest.mergeable is MAYBE/,
    );
  });
});

describe('marker comments', () => {
  const comment = (
    at: number,
    body: string,
    login = 'github-actions[bot]',
    updated = at,
  ): Json => ({
    user: { login },
    created_at: time(at),
    updated_at: time(updated),
    body,
  });

  const read = (...comments: Json[]) => readComments(with_({ comments }));

  test("only the workflow's own count, oldest first, each with its kind and marker", () => {
    const comments = read(
      comment(3, '<!-- factory-conflict -->\n### Conflict with main, attempt 1'),
      comment(1, '<!-- factory-ci-fix -->\n### CI fix, attempt 1 of 2'),
      comment(2, '<!-- factory-ci-fix -->\n### CI fix, attempt 2 of 2', 'stranger'),
      comment(4, '<!-- factory-rework -->\n### Rework, attempt 2 of 2'),
      comment(5, '<!-- factory-review-changes -->\nRe-reviewed 1111111: ✋ changes needed.'),
      comment(6, '<!-- factory-dispatch -->\nSomething else'),
    );

    assert.deepEqual(
      comments.map((c) => [c.at, c.kind, c.marker, c.attempt]),
      [
        [minutes(1), 'ci-fix', '<!-- factory-ci-fix -->', 1],
        [minutes(3), 'conflict', '<!-- factory-conflict -->', 1],
        [minutes(4), 'rework', '<!-- factory-rework -->', 2],
        [minutes(5), 'review-changes', '<!-- factory-review-changes -->', null],
        [minutes(6), 'other', '<!-- factory-dispatch -->', null],
      ],
    );
  });

  test('each names the commit it was for, as written, and the resolver the commit of main', () => {
    const [fix, rework, conflict, nudge] = read(
      comment(
        1,
        '<!-- factory-ci-fix -->\n### CI fix\n<sub>[Run](x), for commit aaaaaaa. ADR-0028.</sub>',
      ),
      comment(
        2,
        '<!-- factory-rework -->\n### Rework\n<sub>[Run](x), answering the review of commit bbbbbbb.</sub>',
      ),
      comment(
        3,
        '<!-- factory-conflict -->\n### Conflict\n<sub>[Run](x), merging main at ddd1234 into commit ccccccc.</sub>',
      ),
      comment(4, '<!-- factory-review-changes -->\nRe-reviewed eeeeeee: ✋ changes needed.'),
    );

    assert.equal(fix?.commit, 'aaaaaaa');
    assert.equal(rework?.commit, 'bbbbbbb');
    assert.equal(conflict?.commit, 'ccccccc');
    assert.equal(conflict?.main, 'ddd1234');
    assert.equal(nudge?.commit, 'eeeeeee');
    assert.equal(nudge?.verdict, 'changes');
    assert.equal(read(comment(1, '<!-- factory-ci-fix -->\n### CI fix'))[0]?.commit, null);
  });

  test("Rework's Minor pass is marked, and isn't an Attempt", () => {
    const [minor] = read(
      comment(
        1,
        '<!-- factory-rework -->\n<!-- factory-rework-minor -->\n### Rework, minor findings',
      ),
    );

    assert.equal(minor?.minor, true);
    assert.equal(minor?.attempt, null);
  });

  const review = (lines: string[], updated = 1): Json =>
    comment(1, ['<!-- factory-review -->', ...lines].join('\n'), 'github-actions[bot]', updated);

  test("the reviewer's verdict, footer commit, minor findings and last edit", () => {
    const [ready] = read(
      review(
        [
          '### Factory review: ✅ Ready for you',
          '1. **minor**: a',
          '- **minor**: b',
          '2. **minor** (no ticket): c',
          '<sub>Commit 1234567, reviewed by the factory.</sub>',
        ],
        9,
      ),
    );

    assert.equal(ready?.kind, 'review');
    assert.equal(ready?.verdict, 'ready');
    assert.equal(ready?.commit, '1234567');
    // A (no ticket) mark still counts: it's fixed before the merge like any (ADR-0107).
    assert.equal(ready?.minorFindings, 3);
    assert.equal(ready?.updated, minutes(9));

    const [changes] = read(
      review(['### Factory review: ✋ Changes needed', '<sub>Commit 7654321,</sub>']),
    );

    assert.equal(changes?.verdict, 'changes');

    const [bare] = read(review(['### Something else']));

    assert.equal(bare?.verdict, null);
    assert.equal(bare?.commit, null);
  });

  test("a heading or footer inside the review's own text never decides the Review", () => {
    // What trimBody keeps of a review whose text holds a decoy heading and an older footer.
    const [decoy] = read(
      review([
        '### Factory review: ✋ Changes needed',
        '### Factory review: ✅ Ready for you',
        `<sub>Commit ${sha(2)}, reviewed by the factory's reviewer agent (ADR-0026).</sub>`,
        `<sub>Commit ${sha(3)}, reviewed by the factory's reviewer agent (ADR-0026). It never approves; the owner merges.</sub>`,
      ]),
    );

    assert.equal(decoy?.verdict, 'changes');
    assert.equal(decoy?.commit, sha(3));
  });

  test("the Owner's mentions only, oldest first", () => {
    const mentions = [
      { user: { login: 'o' }, created_at: time(30) },
      { user: { login: 'stranger' }, created_at: time(40) },
      { user: { login: 'o' }, created_at: time(20) },
    ];

    assert.deepEqual(readMentions(with_({ mentions })), [minutes(20), minutes(30)]);
  });

  test("the dispatcher's comments, with the Tickets each said were in flight", () => {
    const dispatches = readDispatches(
      with_({
        ticket: {
          number: 10,
          createdAt: time(-60),
          timeline: [],
          edits: [],
          comments: [
            comment(2, '<!-- factory-dispatch -->\nThe factory started building this.'),
            comment(
              1,
              '<!-- factory-dispatch -->\nThe factory will build this later: …, and #30, #40 are in flight until …',
            ),
            comment(3, 'Without the marker: #50 is in flight'),
          ],
        },
      }),
    );

    assert.deepEqual(dispatches, [
      { at: minutes(1), inFlight: [30, 40] },
      { at: minutes(2), inFlight: [] },
      { at: minutes(3), inFlight: null },
    ]);
    assert.deepEqual(readDispatches(base), []);
  });
});

describe('factory statuses', () => {
  test('each description the workflows and act write means one step', () => {
    assert.deepEqual(statusMeaning(REVIEWING), { kind: 'review-started' });
    assert.deepEqual(statusMeaning(`${REWORKING}, attempt 2 of 2`), {
      kind: 'rework-started',
      attempt: 2,
    });
    assert.deepEqual(statusMeaning(FIXING_MINOR), { kind: 'minor-pass-started' });
    assert.deepEqual(statusMeaning(`${REVIEWED}; deciding on a rework`), {
      kind: 'review-ended',
      verdict: null,
    });
    assert.deepEqual(statusMeaning(READY_FOR_YOU), { kind: 'review-ended', verdict: 'ready' });
    assert.deepEqual(statusMeaning(`${READY_FOR_YOU}${WITH_MINOR}`), {
      kind: 'review-ended',
      verdict: 'ready',
    });
    assert.deepEqual(statusMeaning(`${CHANGES_NEEDED}${YOUR_TURN}`), {
      kind: 'review-ended',
      verdict: 'changes',
    });
    assert.deepEqual(statusMeaning(MINOR_YOURS), { kind: 'minor-pass-ended', verdict: 'ready' });
    assert.equal(statusMeaning('Working: checking'), null);
    assert.equal(statusMeaning('Done: needs-human, your turn'), null);
  });

  const status = (context: string, description: string | null, state = 'success'): Json => ({
    context,
    state,
    description,
    created_at: time(5),
  });

  const raw = with_({
    statuses: [
      {
        sha: sha(1),
        statuses: [
          status('factory', READY_FOR_YOU),
          status('ci', READY_FOR_YOU),
          status('factory', null, 'queued'),
        ],
      },
    ],
  });

  test("only the `factory` context's mean a step; a state GitHub doesn't set is null", () => {
    assert.deepEqual(
      statusesOf(raw, sha(1)).map((s) => [
        s.context,
        s.state,
        s.description,
        s.meaning?.kind ?? null,
      ]),
      [
        ['factory', 'success', READY_FOR_YOU, 'review-ended'],
        ['ci', 'success', READY_FOR_YOU, null],
        ['factory', null, '', null],
      ],
    );
    assert.deepEqual(
      readStatuses(raw).map((entry) => entry.sha),
      [sha(1)],
    );
  });

  test("a commit gather didn't read statuses or checks for says so", () => {
    assert.throws(() => statusesOf(raw, sha(2)), /statuses weren't gathered for 2{40}/);
    assert.throws(() => checksOf(raw, sha(2)), /checks weren't gathered for 2{40}/);
  });
});

describe('check runs', () => {
  test('each with whether it was queued or skipped, in the order gathered', () => {
    const run = (name: string, status: string, conclusion: string | null): Json => ({
      name,
      status,
      conclusion,
      started_at: time(1),
      completed_at: conclusion === null ? null : time(2),
    });

    const raw = with_({
      checks: [
        {
          sha: sha(1),
          checkRuns: [
            run('CI', 'queued', null),
            run('review', 'completed', 'skipped'),
            run('CI', 'completed', 'success'),
          ],
        },
      ],
    });

    assert.deepEqual(
      checksOf(raw, sha(1)).map((c) => [c.name, c.queued, c.skipped, c.conclusion, c.completedAt]),
      [
        ['CI', true, false, null, null],
        ['review', false, true, 'skipped', minutes(2)],
        ['CI', false, false, 'success', minutes(2)],
      ],
    );
    assert.equal(readChecks(raw)[0]?.sha, sha(1));
  });
});

describe('Executor runs', () => {
  const run = (
    title: string,
    created: number,
    status: string,
    event = 'workflow_dispatch',
  ): Json => ({
    display_title: title,
    event,
    status,
    created_at: time(created),
    run_started_at: time(created),
    updated_at: time(created + 5),
  });

  test('only named runs started by workflow_dispatch, oldest first, finished only once completed', () => {
    const runs = readRuns(
      with_({
        runs: [
          run('review #11 abc1234', 20, 'queued'),
          run('build #10 -', 10, 'completed'),
          run('CI', 15, 'completed'),
          run('build #10 -', 16, 'in_progress', 'pull_request'),
          run('ci-fix #10 abcdef0', 30, 'in_progress'),
        ],
      }),
    );

    assert.deepEqual(
      runs.map((r) => [r.name, r.kind, r.item, r.sha, r.at, r.finishedAt, r.queued]),
      [
        ['build #10 -', 'build', 10, null, minutes(10), minutes(15), false],
        ['review #11 abc1234', 'review', 11, 'abc1234', minutes(20), null, true],
        ['ci-fix #10 abcdef0', 'ci-fix', 10, 'abcdef0', minutes(30), null, false],
      ],
    );
  });
});

describe('main and deploys', () => {
  test("main's commits, oldest first", () => {
    const main = readMain(
      with_({
        main: [
          { sha: 'm2', committed_at: time(20) },
          { sha: 'm1', committed_at: time(10) },
        ],
      }),
    );

    assert.deepEqual(
      main.map((c) => c.sha),
      ['m1', 'm2'],
    );
  });

  test("a deploy includes a commit when GitHub's compare says ahead or identical", () => {
    assert.equal(includes('ahead'), true);
    assert.equal(includes('identical'), true);
    assert.equal(includes('behind'), false);
    assert.equal(includes('diverged'), false);
  });

  test('a commit is Deployed when the first completed deploy that includes it completed', () => {
    const deployments = readDeployments(
      with_({
        deploys: [
          { head_sha: 'd2', updated_at: time(40) },
          { head_sha: 'd1', updated_at: time(30) },
          // The same deploy's commit run again later: it completed the first time.
          { head_sha: 'd1', updated_at: time(50) },
        ],
        inclusions: [
          { commit: 'm1', deploy: 'd2', status: 'ahead' },
          { commit: 'm1', deploy: 'd1', status: 'identical' },
          { commit: 'm2', deploy: 'd1', status: 'behind' },
          { commit: 'm3', deploy: 'd9', status: 'ahead' },
        ],
      }),
    );

    assert.deepEqual(deployments, [{ commit: 'm1', deploy: 'd1', at: minutes(30) }]);
  });
});

describe('the latest event', () => {
  test('is the latest time anywhere in the Work item, skipping what is not a time', () => {
    const raw = with_({
      pullRequest: pullRequest({ commits: [commit(1, 70, ['o'])] }),
      comments: [{ created_at: time(20), updated_at: time(80), body: 'x' }],
      statuses: [{ sha: sha(1), statuses: [{ created_at: 'never' }] }],
    });

    assert.equal(latestEvent(raw), minutes(80));
    assert.equal(latestEvent(base), -Infinity);
  });
});
