// gather against a stand-in fetch that answers like GitHub. The repository is o/r.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { readSurface } from './act.ts';
import { type GitHub, gather, listWorkItems } from './gather.ts';
import { type Json, type JsonObject, Read, parseJson } from './json.ts';
import { observe } from './observe.ts';
import type { GatheredOpenWorkItem, OpenWorkItem } from './raw.ts';

const time = (minutes: number): string =>
  new Date(Date.UTC(2026, 10, 20, 10, minutes)).toISOString();

const page = (nodes: Json[], next: string | null = null): Json => ({
  pageInfo: { hasNextPage: next !== null, endCursor: next },
  nodes,
});

const labeled = (minutes: number, name: string): Json => ({
  __typename: 'LabeledEvent',
  createdAt: time(minutes),
  label: { name },
  actor: { login: 'o' },
});

// #10's timeline is 150 events long, over two pages: the label added last is the one that counts.
const timeline10 = [
  ...Array.from({ length: 149 }, (_, i) => labeled(i - 200, i % 2 === 0 ? 'enhancement' : 'bug')),
  labeled(0, 'ready'),
];

const pullRequestOpen = (
  number: number,
  labels: string[],
  author: string,
  closes: number[] = [],
): JsonObject => ({
  number,
  author: { login: author },
  labels: { nodes: labels.map((name) => ({ name })) },
  closingIssuesReferences: { nodes: closes.map((n) => ({ number: n })) },
});

const closedBy = (pr: number, merged: boolean): Json => ({
  __typename: 'PullRequest',
  number: pr,
  merged,
  mergeCommit: merged ? { oid: `m${pr}` } : null,
});

/**
 * The closed Tickets, by number: when each closed, its labels, and what closed it. A deploy at
 * time(-10) includes #33's and #35's merges, not #31's.
 */
const CLOSED: ReadonlyMap<number, { at: number; labels: string[]; closer: Json }> = new Map([
  // Merged, not Deployed.
  [30, { at: -60, labels: ['ready', 'building'], closer: closedBy(31, true) }],
  // Merged and Deployed, still labeled `building` for act to take off.
  [32, { at: -60, labels: ['ready', 'building'], closer: closedBy(33, true) }],
  // Merged and Deployed, `building` already off.
  [34, { at: -60, labels: ['ready'], closer: closedBy(35, true) }],
  // Closed by a pull request that didn't merge.
  [36, { at: -60, labels: ['ready', 'building'], closer: closedBy(37, false) }],
  // Merged before the window.
  [38, { at: -300, labels: ['ready', 'building'], closer: closedBy(39, true) }],
  // Closed by hand.
  [40, { at: -60, labels: ['ready', 'building'], closer: null }],
]);

/** The closed Tickets' pull requests, by number, with the Ticket each closed. */
const CLOSERS: ReadonlyMap<number, number> = new Map([
  [31, 30],
  [33, 32],
  [35, 34],
  [37, 36],
  [39, 38],
]);

/**
 * A Batch (ADR-0082) the stand-in GitHub shows besides the rest, or none: its Spec, the open
 * Tickets that are its sub-issues among the listed ones, its other Tickets (closed), its branch's
 * head, whether that contains main's head, its open pull requests and those merged into it.
 */
interface BatchWorld {
  readonly spec: number;
  /** A parent labeled `retro` is no Batch. */
  readonly retro?: boolean;
  readonly tickets: readonly number[];
  readonly closed: readonly number[];
  readonly branch: string | null;
  readonly compare?: string;
  /** Open pull requests into the branch, by number, with the Ticket each is built for. */
  readonly open?: ReadonlyMap<number, number>;
  /** Pull requests merged into the branch, by number, with the Ticket each was built for. */
  readonly merged?: ReadonlyMap<number, number>;
  /** Its Batch pull request, open, or closed and how. */
  readonly batchPullRequest?: {
    readonly number: number;
    readonly state: 'OPEN' | 'MERGED' | 'CLOSED';
    readonly mergedAt?: number;
  };
}

interface Answer {
  readonly status?: number;
  readonly body: Json;
  readonly link?: string;
}

/** What the stand-in GitHub answers to each GraphQL query, by what it asks for and the variables. */
function answerGraphql(
  query: string,
  variables: Read,
  refuse: ReadonlySet<number>,
  world: BatchWorld | null,
): Answer {
  const number = variables.field('number').absent() ? 0 : variables.field('number').number();
  const cursor = variables.field('cursor').optionalText();
  const repository = (data: Json): Answer => ({ body: { data: { repository: data } } });

  if (refuse.has(number))
    return { body: { errors: [{ message: `Could not resolve to an issue #${number}` }] } };

  // GitHub lists every closed issue updated since `$since`, however long ago it closed.
  if (query.includes('issues(states: CLOSED')) {
    return repository({
      issues: page(
        [...CLOSED].map(([closed, { at, labels, closer }]) => ({
          number: closed,
          closedAt: time(at),
          labels: { nodes: labels.map((name) => ({ name })) },
          timelineItems: { nodes: [{ closer }] },
        })),
      ),
    });
  }

  if (query.includes('issues(states')) {
    const parent = (ticket: number): Json =>
      world !== null && world.tickets.includes(ticket)
        ? {
            number: world.spec,
            labels: { nodes: world.retro === true ? [{ name: 'retro' }] : [] },
          }
        : null;

    return repository({
      issues: page([
        { number: 10, parent: parent(10) },
        { number: 20, parent: parent(20) },
      ]),
    });
  }

  if (query.includes('baseRefName: $base')) {
    return repository({
      pullRequests: page(
        [...(world?.merged ?? [])].map(([pr, ticket]) => ({
          number: pr,
          headRefName: `claude/issue-${ticket}-x`,
        })),
      ),
    });
  }

  if (query.includes('states: [MERGED, CLOSED]')) {
    const batch = world?.batchPullRequest;

    return repository({
      pullRequests: {
        nodes:
          batch === undefined || batch.state === 'OPEN'
            ? []
            : [
                {
                  number: batch.number,
                  headRefName: `batch/${world?.spec ?? 0}`,
                  merged: batch.state === 'MERGED',
                  mergedAt: batch.mergedAt === undefined ? null : time(batch.mergedAt),
                },
              ],
      },
    });
  }

  if (query.includes('subIssues(')) {
    return repository({
      issue: {
        subIssues: page([
          ...(world?.tickets ?? []).map((ticket) => ({
            number: ticket,
            state: 'OPEN',
            labels: { nodes: [{ name: 'ready' }] },
          })),
          ...(world?.closed ?? []).map((ticket) => ({
            number: ticket,
            state: 'CLOSED',
            labels: { nodes: [] },
          })),
        ]),
      },
    });
  }

  if (query.includes('pullRequests(states')) {
    const batchOpen =
      world?.batchPullRequest?.state === 'OPEN'
        ? [
            {
              ...pullRequestOpen(world.batchPullRequest.number, ['batch'], 'o'),
              headRefName: `batch/${world.spec}`,
              baseRefName: 'main',
            },
          ]
        : [];

    const intoBatch = [...(world?.open ?? [])].map(([pr, ticket]) => ({
      ...pullRequestOpen(pr, ['factory'], 'claude'),
      headRefName: `claude/issue-${ticket}-x`,
      baseRefName: `batch/${world?.spec ?? 0}`,
    }));

    return repository({
      pullRequests:
        cursor === null
          ? page(
              [
                pullRequestOpen(11, ['factory'], 'claude', [10]),
                pullRequestOpen(12, [], 'dependabot'),
              ],
              'p2',
            )
          : page([
              pullRequestOpen(13, ['autofix'], 'o'),
              pullRequestOpen(14, ['enhancement'], 'someone'),
              pullRequestOpen(15, ['factory'], 'claude', [99]),
              ...batchOpen,
              ...intoBatch,
            ]),
    });
  }

  if (query.includes('userContentEdits')) {
    return repository({
      issue: { userContentEdits: page([{ editedAt: time(-300), editor: { login: 'o' } }]) },
    });
  }

  if (query.includes('blockedBy'))
    return repository({ issue: { blockedBy: page(number === 10 ? [{ number: 3 }] : []) } });

  if (query.includes('issue(number') && query.includes('timelineItems')) {
    if (number === 3) {
      return repository({
        issue: {
          timelineItems: page([
            {
              __typename: 'ClosedEvent',
              createdAt: time(-30),
              closer: { __typename: 'PullRequest', merged: true, mergeCommit: { oid: 'm3' } },
            },
          ]),
        },
      });
    }

    const closed = CLOSED.get(number);

    if (closed !== undefined) {
      return repository({
        issue: {
          timelineItems: page([
            ...closed.labels.map((label, i) => labeled(closed.at - 20 + i, label)),
            { __typename: 'ClosedEvent', createdAt: time(closed.at), closer: closed.closer },
          ]),
        },
      });
    }

    const nodes = cursor === null ? timeline10.slice(0, 100) : timeline10.slice(100);

    return repository({ issue: { timelineItems: page(nodes, cursor === null ? 't2' : null) } });
  }

  if (query.includes('issue(number')) {
    // #20 is a Spec: it has sub-issues.
    return repository({
      issue: {
        number,
        createdAt: time(-400),
        author: { login: 'o' },
        subIssues: { totalCount: number === 20 ? 4 : 0 },
      },
    });
  }

  if (query.includes('commits(')) {
    return repository({
      pullRequest: {
        commits: page([
          {
            commit: {
              oid: `g${number}`,
              committedDate: time(4),
              authors: { nodes: [{ user: { login: 'claude' } }] },
            },
          },
          {
            commit: {
              oid: `h${number}`,
              committedDate: time(5),
              authors: { nodes: [{ user: { login: 'claude' } }] },
            },
          },
        ]),
      },
    });
  }

  // A closed Ticket's pull request merged when the Ticket closed, if it merged.
  const closes = CLOSED.get(CLOSERS.get(number) ?? 0);
  const mergedAs = closes === undefined ? null : new Read(closes.closer, 'closer');

  const merge =
    mergedAs !== null && closes !== undefined && mergedAs.field('merged').boolean()
      ? { at: closes.at, oid: `m${number}` }
      : null;

  if (query.includes('pullRequest(number') && query.includes('timelineItems')) {
    return repository({
      pullRequest: {
        timelineItems: page([
          labeled(closes === undefined ? 4 : -200, 'factory'),
          ...(merge === null
            ? []
            : [
                {
                  __typename: 'MergedEvent',
                  createdAt: time(merge.at),
                  commit: { oid: merge.oid },
                },
              ]),
        ]),
      },
    });
  }

  if (query.includes('pullRequest(number')) {
    return repository({
      pullRequest: {
        number,
        createdAt: time(closes === undefined ? 4 : -200),
        author: { login: 'claude' },
        baseRefName: [...(world?.open ?? []), ...(world?.merged ?? [])].some(
          ([pr]) => pr === number,
        )
          ? `batch/${world?.spec ?? 0}`
          : 'main',
        headRefOid: `h${number}`,
        mergeable: merge === null ? 'MERGEABLE' : 'UNKNOWN',
        mergeCommit: merge === null ? null : { oid: merge.oid },
      },
    });
  }

  return { status: 404, body: { message: 'Not Found' } };
}

function answerRest(path: string, search: URLSearchParams, world: BatchWorld | null): Answer {
  if (path === '/repos/o/r/git/matching-refs/heads/batch/') {
    return {
      body:
        world === null || world.branch === null
          ? []
          : [{ ref: `refs/heads/batch/${world.spec}`, object: { sha: world.branch } }],
    };
  }

  if (world?.branch !== null && path === `/repos/o/r/compare/main2...${world?.branch ?? ''}`)
    return { body: { status: world?.compare ?? 'ahead' } };

  if (path === '/repos/o/r/issues') return { body: [] };

  if (path === '/repos/o/r/actions/workflows/ci.yml/runs') {
    return {
      body: {
        workflow_runs: [
          {
            head_sha: 'm2',
            status: 'completed',
            conclusion: 'success',
            created_at: time(-30),
            updated_at: time(-20),
            name: 'CI',
          },
        ],
      },
    };
  }

  if (path === '/repos/o/r/actions/workflows/deploy.yml/runs') {
    return {
      body: { workflow_runs: [{ head_sha: 'd1', updated_at: time(-10), name: 'Deploy', id: 1 }] },
    };
  }

  if (path === '/repos/o/r/actions/runs') {
    return {
      body: {
        total_count: 3,
        workflow_runs: [
          {
            display_title: 'build #10 -',
            id: 501,
            event: 'workflow_dispatch',
            status: 'completed',
            conclusion: 'failure',
            created_at: time(-60),
            run_started_at: time(-60),
            updated_at: time(-50),
          },
          // A stranger's pull request titled like an Executor run: its CI runs carry the title.
          {
            display_title: 'build #10 -',
            event: 'pull_request',
            status: 'queued',
            created_at: time(-30),
            run_started_at: null,
            updated_at: time(-30),
          },
          {
            display_title: 'CI',
            event: 'workflow_dispatch',
            status: 'completed',
            created_at: time(-60),
            run_started_at: time(-60),
            updated_at: time(-50),
          },
        ],
      },
    };
  }

  if (path === '/repos/o/r/commits' && search.get('sha') === 'main') {
    return {
      body: [
        { sha: 'main2', commit: { committer: { date: time(-5) }, message: 'x' } },
        { sha: 'main1', commit: { committer: { date: time(-90) }, message: 'x' } },
      ],
    };
  }

  if (path === '/repos/o/r/compare/m3...d1') return { body: { status: 'ahead', files: [] } };

  // The deploy includes #33's and #35's merges; #31's came after it on main.
  if (path === '/repos/o/r/compare/m31...d1') return { body: { status: 'behind' } };

  if (/^\/repos\/o\/r\/compare\/m3[35]\.\.\.d1$/.test(path)) return { body: { status: 'ahead' } };

  if (/^\/repos\/o\/r\/commits\/[gh]\d+\/check-runs$/.test(path)) {
    // Two pages, linked the way GitHub links them.
    return search.get('page') === '2'
      ? {
          body: {
            check_runs: [
              {
                name: 'CodeQL',
                status: 'queued',
                conclusion: null,
                started_at: time(6),
                completed_at: null,
                output: {},
              },
            ],
          },
        }
      : {
          body: {
            check_runs: [
              {
                name: 'check',
                status: 'completed',
                conclusion: 'success',
                started_at: time(5),
                completed_at: time(6),
                details_url: 'https://github.com/o/r/actions/runs/700/job/7001',
                app: {},
              },
            ],
          },
          link: `<https://api.github.com${path}?per_page=100&page=2>; rel="next", <https://api.github.com${path}?per_page=100&page=2>; rel="last"`,
        };
  }

  if (/^\/repos\/o\/r\/commits\/[gh]\d+\/statuses$/.test(path)) {
    return {
      body: [
        {
          context: 'factory',
          state: 'pending',
          description: 'Working: reviewing',
          created_at: time(6),
          url: 'x',
        },
      ],
    };
  }

  if (/^\/repos\/o\/r\/issues\/\d+\/comments$/.test(path)) {
    return {
      body: [
        {
          user: { login: 'github-actions[bot]' },
          created_at: time(7),
          updated_at: time(8),
          body: '<!-- factory-ci-fix -->\n### CI fix, attempt 1 of 2: pushed a fix\n\nThe secret plan.\n\n<sub>[Run](x), for commit h11. ADR-0028.</sub>',
        },
        {
          user: { login: 'stranger' },
          created_at: time(7),
          updated_at: time(7),
          body: '<!-- factory-ci-fix -->',
        },
        {
          user: { login: 'github-actions[bot]' },
          created_at: time(7),
          updated_at: time(7),
          body: 'The sweeper reran CI once.',
        },
        {
          user: { login: 'github-actions[bot]' },
          created_at: time(8),
          updated_at: time(9),
          body: '<!-- factory-review -->\n### Factory review: ✅ Ready for you\n\n1. **minor**: the private detail.\n\n<sub>Commit abc1234, reviewed.</sub>',
        },
        {
          user: { login: 'o' },
          created_at: time(9),
          updated_at: time(9),
          body: '@claude what the Owner asked',
        },
        {
          id: 900,
          user: { login: 'github-actions[bot]' },
          created_at: time(1),
          updated_at: time(2),
          body: '<!-- factory-state -->\n**State:** `checking`',
        },
        {
          id: 901,
          user: { login: 'stranger' },
          created_at: time(2),
          updated_at: time(2),
          body: '<!-- factory-state -->\n**State:** `reviewed`',
        },
        {
          user: { login: 'github-actions[bot]' },
          created_at: time(3),
          updated_at: time(3),
          body: '<!-- factory-conductor -->\nThe second reason.',
        },
        {
          user: { login: 'github-actions[bot]' },
          created_at: time(1),
          updated_at: time(1),
          body: '<!-- factory-conductor -->\nThe first reason.',
        },
        {
          user: { login: 'stranger' },
          created_at: time(4),
          updated_at: time(4),
          body: '<!-- factory-conductor -->\nA stranger says.',
        },
        {
          user: { login: 'stranger' },
          created_at: time(9),
          updated_at: time(9),
          body: '@claude a stranger asks',
        },
      ],
    };
  }

  return { status: 404, body: { message: 'Not Found' } };
}

/** A stand-in GitHub, and every request it was sent. */
interface FakeGitHub {
  readonly github: GitHub;
  readonly requests: string[];
}

/** A stand-in fetch for GitHub, refusing every read about the numbers in `refuse`. */
function fakeGitHub(
  refuse: ReadonlySet<number> = new Set(),
  world: BatchWorld | null = null,
): FakeGitHub {
  const requests: string[] = [];

  const fakeFetch = async (
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : input);

    requests.push(`${init?.method ?? 'GET'} ${url.pathname}${url.search}`);

    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer token');

    let answer: Answer;

    if (url.pathname === '/graphql') {
      const request = new Read(parseJson(String(init?.body), 'request'), 'request');

      answer = answerGraphql(
        request.field('query').text(),
        request.field('variables'),
        refuse,
        world,
      );
    } else {
      const number = /\/issues\/(\d+)\//.exec(url.pathname)?.[1];

      answer =
        number !== undefined && refuse.has(Number(number))
          ? { status: 403, body: { message: 'Forbidden' } }
          : answerRest(url.pathname, url.searchParams, world);
    }

    return new Response(JSON.stringify(answer.body), {
      status: answer.status ?? 200,
      headers: answer.link === undefined ? {} : { link: answer.link },
    });
  };

  return { github: { fetch: fakeFetch, token: 'token', repository: 'o/r' }, requests };
}

// Every closed Ticket here closed before `mergedSince`, so only the open Work items are read.
const options = {
  since: new Date(time(-24 * 60)),
  until: null,
  commits: 'head',
  mergedSince: new Date(time(0)),
  batches: false,
} as const;

// Every closed Ticket here closed since `mergedSince` but #38.
const recent = { ...options, mergedSince: new Date(time(-200)) };

function readable(items: readonly GatheredOpenWorkItem[], number: number): OpenWorkItem {
  const item = items.find((candidate) => candidate.number === number);

  assert.ok(item !== undefined && !('unreadable' in item), `#${number} should be readable`);

  return item;
}

test("the Work items: tickets by label, and factory, autofix and Dependabot's pull requests, each with the Ticket it closes", async () => {
  assert.deepEqual(await listWorkItems(fakeGitHub().github, null), [
    { number: 10, ticket: 10, pullRequest: 11, merged: null },
    { number: 12, ticket: null, pullRequest: 12, merged: null },
    { number: 13, ticket: null, pullRequest: 13, merged: null },
    { number: 15, ticket: null, pullRequest: 15, merged: null },
    { number: 20, ticket: 20, pullRequest: null, merged: null },
  ]);
});

test('a Ticket a merged pull request closed within the window is listed with that pull request; closed unmerged, by hand or before it, not', async () => {
  const listed = await listWorkItems(fakeGitHub().github, new Date(time(-200)));

  assert.deepEqual(
    listed.filter((ref) => ref.merged !== null),
    [
      { number: 30, ticket: 30, pullRequest: 31, merged: { building: true } },
      { number: 32, ticket: 32, pullRequest: 33, merged: { building: true } },
      { number: 34, ticket: 34, pullRequest: 35, merged: { building: false } },
    ],
  );
  assert.deepEqual(
    listed.map((ref) => ref.number),
    [10, 12, 13, 15, 20, 30, 32, 34],
  );
});

test('a merged Ticket is gathered until its merge is Deployed and `building` is off it, and observe sees it merged, not Deployed', async () => {
  const items = await gather(fakeGitHub().github, recent);

  assert.deepEqual(
    items.map((item) => item.number),
    [10, 12, 13, 15, 20, 30, 32],
  );

  const undeployed = readable(items, 30);

  assert.equal(new Read(undeployed.pullRequest, 'pr').field('number').number(), 31);
  assert.equal(new Read(undeployed.surface, 'surface').field('target').number(), 30);

  const state = observe(undeployed, new Date(time(10)));

  assert.ok(state.ticket.known && state.ticket.value !== null);
  assert.equal(state.ticket.value.open, false);
  assert.ok(state.pullRequest.known && state.pullRequest.value !== null);
  assert.equal(state.pullRequest.value.status, 'merged');
  assert.deepEqual(state.pullRequest.value.merged, {
    commit: 'm31',
    at: time(-60),
    deployed: { known: true, value: false },
  });

  // Deployed, but still labeled `building`: gathered once more, so act can take the label off.
  const deployed = observe(readable(items, 32), new Date(time(10)));

  assert.ok(deployed.pullRequest.known);
  assert.deepEqual(deployed.pullRequest.value?.merged?.deployed, { known: true, value: true });
});

test("the listing follows the pull requests' pages", async () => {
  const { github, requests } = fakeGitHub();

  await listWorkItems(github, null);

  assert.equal(
    requests.filter((request) => request.startsWith('POST /graphql')).length,
    4,
    'one issue page, two pull request pages, and the closed Batch pull requests',
  );
});

describe('a Batch (ADR-0082)', () => {
  // Spec #50: #10 is its Ticket being built, with its pull request #52 into batch/50; #51 merged
  // into the branch as #53 and closed.
  const world: BatchWorld = {
    spec: 50,
    tickets: [10],
    closed: [51],
    branch: 'b50',
    compare: 'diverged',
    open: new Map([[52, 10]]),
    merged: new Map([[53, 51]]),
  };

  test("is listed by its branch as a Work item numbered as its Spec, and its Ticket's pull request by its branch's name", async () => {
    const { github } = fakeGitHub(new Set(), world);
    const listed = await listWorkItems(github, null);

    assert.deepEqual(
      listed.filter((ref) => ref.number === 10 || ref.number === 50),
      [
        {
          number: 10,
          ticket: 10,
          pullRequest: 52,
          merged: null,
          batch: { spec: 50, branch: 'b50' },
        },
        {
          number: 50,
          ticket: null,
          pullRequest: null,
          merged: null,
          batch: { spec: 50, branch: 'b50' },
        },
      ],
    );
    assert.ok(!listed.some((ref) => ref.number === 52), "the pull request is its Ticket's");
  });

  test('a Ticket whose pull request merged into the branch keeps it until the batch merger closes it', async () => {
    const { github } = fakeGitHub(new Set(), {
      ...world,
      open: new Map(),
      merged: new Map([[53, 10]]),
    });

    const ticket = (await listWorkItems(github, null)).find((ref) => ref.number === 10);

    assert.equal(ticket?.pullRequest, 53);
  });

  test("without a branch it's listed only once batches are on, and a Retro's findings are in none", async () => {
    const none = { ...world, branch: null, open: new Map(), merged: new Map() };

    for (const [batches, w, expected] of [
      [false, none, false],
      [true, none, true],
      [true, { ...none, retro: true }, false],
    ] as const) {
      const listed = await listWorkItems(fakeGitHub(new Set(), w).github, null, batches);

      assert.equal(
        listed.some((ref) => ref.number === 50),
        expected,
      );
      assert.equal(listed.find((ref) => ref.number === 10)?.batch !== undefined, expected);
    }
  });

  test("a Batch pull request closed without merging is its Batch's while the branch is left; a merged one until the window ends", async () => {
    const closed = { ...world, batchPullRequest: { number: 60, state: 'CLOSED' } } as const;
    const listed = await listWorkItems(fakeGitHub(new Set(), closed).github, null);

    assert.equal(listed.find((ref) => ref.number === 50)?.pullRequest, 60);

    const merged = {
      ...world,
      branch: null,
      open: new Map(),
      merged: new Map(),
      batchPullRequest: { number: 60, state: 'MERGED', mergedAt: -60 },
    } as const;

    const recent = await listWorkItems(fakeGitHub(new Set(), merged).github, new Date(time(-120)));

    assert.equal(recent.find((ref) => ref.number === 50)?.pullRequest, 60);

    const old = await listWorkItems(fakeGitHub(new Set(), merged).github, new Date(time(0)));

    assert.ok(!old.some((ref) => ref.number === 50));
  });

  test('observe reads the Batch: its Spec, Tickets and branch, and each Ticket its Batch and base', async () => {
    const items = await gather(fakeGitHub(new Set(), world).github, options);
    const at = new Date(time(30));
    const batch = observe(readable(items, 50), at);

    assert.deepEqual(batch.batch, {
      known: true,
      value: {
        spec: 50,
        specOpen: true,
        held: false,
        heldByUpdate: false,
        handedBack: null,
        tickets: [
          { number: 10, open: true, labels: ['ready'] },
          { number: 51, open: false, labels: [] },
        ],
        branch: { head: 'b50', containsMain: { known: true, value: false } },
      },
    });
    assert.deepEqual(batch.ticket, { known: true, value: null });

    // Who holds the Spec is read from the workflow's own comments, cut to their markers (ADR-0128).
    const comments = new Read(readable(items, 50).batch ?? null, 'batch')
      .field('comments')
      .items()
      .map((comment) => [
        comment.field('user').field('login').text(),
        comment.field('body').text(),
      ]);

    assert.ok(comments.every(([login]) => login === 'github-actions[bot]'));
    assert.deepEqual([...new Set(comments.map(([, body]) => body))].sort(), [
      '',
      '<!-- factory-ci-fix -->',
      '<!-- factory-conductor -->',
      '<!-- factory-review -->',
      '<!-- factory-state -->',
    ]);
    assert.equal(readSurface(readable(items, 50).surface).target, 50);

    const ticket = observe(readable(items, 10), at);

    assert.ok(ticket.ticket.known && ticket.pullRequest.known);
    assert.deepEqual(ticket.ticket.value?.batch, { spec: 50, branch: 'b50' });
    assert.equal(ticket.pullRequest.value?.base, 'batch/50');
    assert.deepEqual(ticket.batch, { known: true, value: null });
  });
});

test('one Work item is read whole, following every page, and trimmed to what observe reads', async () => {
  const items = await gather(fakeGitHub().github, options);
  const item = readable(items, 10);

  const raw = new Read(JSON.parse(JSON.stringify(item)), 'raw');

  assert.equal(raw.field('ticket').field('timeline').items().length, 150);
  assert.equal(raw.field('blockers').items()[0]?.field('number').number(), 3);
  assert.equal(raw.field('pullRequest').field('number').number(), 11);
  assert.deepEqual(
    raw
      .field('checks')
      .items()[0]
      ?.field('checkRuns')
      .items()
      .map((run) => run.field('name').text()),
    ['check', 'CodeQL'],
  );
  assert.deepEqual(raw.field('comments').json(), [
    {
      user: { login: 'github-actions[bot]' },
      created_at: time(7),
      updated_at: time(8),
      body: '<!-- factory-ci-fix -->\n### CI fix, attempt 1 of 2: pushed a fix\n<sub>[Run](x), for commit h11. ADR-0028.</sub>',
    },
    {
      user: { login: 'github-actions[bot]' },
      created_at: time(8),
      updated_at: time(9),
      body: '<!-- factory-review -->\n### Factory review: ✅ Ready for you\n1. **minor**\n<sub>Commit abc1234, reviewed.</sub>',
    },
  ]);
  // The Owner's @claude, without what it says; nobody else's.
  assert.deepEqual(raw.field('mentions').json(), [{ user: { login: 'o' }, created_at: time(9) }]);
  assert.deepEqual(raw.field('main').json(), [
    { sha: 'main2', committed_at: time(-5) },
    { sha: 'main1', committed_at: time(-90) },
  ]);
  assert.deepEqual(raw.field('inclusions').json(), [
    { commit: 'm3', deploy: 'd1', status: 'ahead' },
  ]);
  // Only runs a collaborator started: not a pull request's CI titled like an Executor run.
  assert.deepEqual(
    raw
      .field('runs')
      .items()
      .map((run) => [run.field('display_title').text(), run.field('event').text()]),
    [['build #10 -', 'workflow_dispatch']],
  );

  // Fields observe doesn't read are left out.
  assert.equal(JSON.stringify(item).includes('"app"'), false);
  assert.equal(JSON.stringify(item).includes('"url"'), false);
  assert.equal(JSON.stringify(item).includes('secret plan'), false);
  assert.equal(JSON.stringify(item).includes('private detail'), false);
  assert.equal(JSON.stringify(item).includes('what the Owner asked'), false);
});

test("the surface act reads: the workflow's own state comment and latest reason, the head's check runs with their Actions run, and finished Executor runs", async () => {
  const items = await gather(fakeGitHub().github, options);
  const item = readable(items, 10);

  assert.deepEqual(item.surface, {
    target: 10,
    stateComment: { id: 900, body: '<!-- factory-state -->\n**State:** `checking`' },
    said: '<!-- factory-conductor -->\nThe second reason.',
    checkRuns: [
      { name: 'check', started_at: time(5), run: 700 },
      { name: 'CodeQL', started_at: time(6), run: null },
    ],
    runs: [{ display_title: 'build #10 -', id: 501, conclusion: 'failure', created_at: time(-60) }],
  });

  // A pull request with no Ticket is its own target.
  const pr = readable(items, 13);

  assert.equal(new Read(pr.surface, 'surface').field('target').number(), 13);
  assert.deepEqual(new Read(pr.surface, 'surface').field('runs').json(), []);
});

test('what gather reads, observe reads', async () => {
  const state = observe(
    readable(await gather(fakeGitHub().github, options), 10),
    new Date(time(10)),
  );

  assert.ok(state.ticket.known && state.ticket.value?.ready?.approved === true);
  assert.ok(state.ticket.known && state.ticket.value?.blockers.known);
  assert.deepEqual(state.ticket.known && state.ticket.value?.blockers, {
    known: true,
    value: [
      {
        number: 3,
        status: 'merged',
        deployed: { known: true, value: true },
        held: null,
        labels: [],
        batch: null,
      },
    ],
  });
  // A Blocker's own comments are read for the batch merger's, and only the factory's markers kept.
  assert.deepEqual(
    new Read(readable(await gather(fakeGitHub().github, options), 10).blockers, 'blockers')
      .items()[0]
      ?.field('comments')
      .json(),
    [],
  );
  assert.ok(state.pullRequest.known && state.pullRequest.value?.checks.known);
  assert.deepEqual(state.pullRequest.known && state.pullRequest.value?.attempts, {
    known: true,
    value: { since: null, ciFix: 1, rework: 0, minorPasses: 0, conflict: [] },
  });
  assert.deepEqual(state.runs, {
    known: true,
    value: {
      active: [],
      finished: [{ name: 'build #10 -', kind: 'build', sha: null, createdAt: time(-60) }],
      started: { item: 1, hour: 0, day: 1, repeat: null },
    },
  });
  assert.deepEqual(state.main, { known: true, value: 'main2' });
  assert.ok(state.pullRequest.known);
  assert.deepEqual(state.pullRequest.value?.mention, { known: true, value: time(9) });
  assert.ok(state.pullRequest.value?.review.known);
  assert.equal(state.pullRequest.value.review.value?.minor, 1);
});

test("an issue's sub-issues are counted, so observe reads one that has them as a Spec", async () => {
  const items = await gather(fakeGitHub().github, options);
  const spec = readable(items, 20);
  const ticket = readable(items, 10);

  assert.equal(new Read(spec.ticket, 'ticket').field('subIssues').number(), 4);
  assert.equal(new Read(ticket.ticket, 'ticket').field('subIssues').number(), 0);

  const specState = observe(spec, new Date(time(10))).ticket;
  const ticketState = observe(ticket, new Date(time(10))).ticket;

  assert.ok(specState.known && ticketState.known);
  assert.equal(specState.value?.spec, true);
  assert.equal(ticketState.value?.spec, false);
});

test('a Work item GitHub refuses is unreadable, with the reason, and the rest are still gathered', async () => {
  const items = await gather(fakeGitHub(new Set([20, 13])).github, options);

  assert.deepEqual(
    items.map((item) => item.number),
    [10, 12, 13, 15, 20],
  );
  assert.deepEqual(
    items.find((item) => item.number === 20),
    {
      number: 20,
      unreadable: 'GitHub refused issue #20: Could not resolve to an issue #20',
    },
  );
  assert.deepEqual(
    items.find((item) => item.number === 13),
    {
      number: 13,
      unreadable: 'GitHub refused pull request #13: Could not resolve to an issue #13',
    },
  );
  readable(items, 10);
  readable(items, 12);
});

test('a REST refusal and a failed connection are unreadable too', async () => {
  const { github } = fakeGitHub();

  const failing: GitHub = {
    ...github,
    fetch: async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);

      if (url.includes('/issues/15/comments')) return new Response('{}', { status: 502 });

      if (url.includes('/issues/12/comments')) throw new TypeError('fetch failed');

      return github.fetch(input, init);
    },
  };

  const items = await gather(failing, options);

  assert.deepEqual(
    items.find((item) => item.number === 15),
    {
      number: 15,
      unreadable: 'GitHub answered 502 to GET /repos/o/r/issues/15/comments?per_page=100',
    },
  );
  assert.deepEqual(
    items.find((item) => item.number === 12),
    {
      number: 12,
      unreadable:
        "GitHub couldn't be reached for GET /repos/o/r/issues/12/comments?per_page=100: fetch failed",
    },
  );
  readable(items, 10);
});

test('every commit is read for a history fixture, only the head otherwise', async () => {
  const head = fakeGitHub();
  const all = fakeGitHub();

  await gather(head.github, options);
  await gather(all.github, { ...options, commits: 'all' });

  const commitsRead = (requests: string[]) =>
    [
      ...new Set(
        requests.flatMap((request) =>
          request.includes('/check-runs') ? [request.split('/')[5]] : [],
        ),
      ),
    ].sort();

  // Four pull requests of two commits each.
  assert.deepEqual(commitsRead(head.requests), ['h11', 'h12', 'h13', 'h15']);
  assert.deepEqual(commitsRead(all.requests), [
    'g11',
    'g12',
    'g13',
    'g15',
    'h11',
    'h12',
    'h13',
    'h15',
  ]);
});
