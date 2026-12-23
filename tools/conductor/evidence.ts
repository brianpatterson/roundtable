// Evidence (docs/factory/GLOSSARY.md): what a Work item's past shows on GitHub, read from `gather`'s
// raw answers into typed, dated events: commits and whether a human wrote them, timeline events,
// the factory's marker comments and `factory` statuses with what each means, named Executor runs,
// and when each merge was Deployed. Pure, and the one place that knows GitHub's shapes and parses
// the words the factory leaves there (`markers.ts` names them).
//
// Each reader returns every event of its kind, whatever the time: `observe` cuts them at `at` to
// build the state, and `record` walks them all to say what came next. A reader throws `Missing` for
// what it can't read, so `observe` makes only the part of the state that needs it `unknown`.

import { type Json, Missing, Read } from './json.ts';
import {
  BATCH_MERGED,
  BATCH_UPDATE,
  CHANGES_NEEDED,
  CI_FIX,
  CONFLICT,
  DISPATCH,
  FIXING_MINOR,
  MINOR_FINDING,
  MINOR_YOURS,
  READY_FOR_YOU,
  REVIEW,
  REVIEW_CHANGES,
  REVIEWED,
  REVIEWING,
  REWORK,
  REWORK_MINOR,
  REWORKING,
  STATE,
} from './markers.ts';
import { type RawWorkItem, closerCommit, isExecutorRun } from './raw.ts';
import { type RunKind, parseRunName } from './run-name.ts';
import type { CommitStatus, Fact } from './state.ts';

/**
 * A part that may not read, or `unknown` with what stopped it, without stopping the rest: of an
 * event here, of the state in `observe`.
 */
export function fact<T>(read: () => T): Fact<T> {
  try {
    return { known: true, value: read() };
  } catch (error) {
    return { known: false, missing: error instanceof Error ? error.message : String(error) };
  }
}

/** Sorted by time, oldest first; events at the same time stay in the order GitHub gave them. */
const byTime = <T extends { readonly at: number }>(events: T[]): T[] =>
  events.sort((a, b) => a.at - b.at);

/** GraphQL's login for the workflow's token (`github-actions`), where REST says `github-actions[bot]`. */
export const WORKFLOW = 'github-actions';

/** The workflow's login on a REST comment: only its comments are the factory's evidence. */
const WORKFLOW_BOT = 'github-actions[bot]';

/**
 * A human author has a GitHub login that isn't a bot's (`attempt.sh`): an author without one isn't
 * a person on GitHub, like merge-main.sh's `factory` commit or a `Co-Authored-By: Claude`.
 */
export const isHuman = (login: string | null): boolean =>
  login !== null && login !== '' && !/^(claude|dependabot)|\[bot\]$/.test(login);

const isDependabot = (login: string | null): boolean => login?.startsWith('dependabot') ?? false;

// Issues and pull requests.

/** One timeline event of an issue or a pull request. */
export interface TimelineEvent {
  readonly kind: 'labeled' | 'unlabeled' | 'renamed' | 'closed' | 'reopened' | 'merged' | 'other';
  readonly at: number;
  readonly actor: string | null;
  /** The label a `labeled` or `unlabeled` event added or removed. */
  readonly label: string | null;
  /**
   * What closed it, on a `closed` event: the commit that put on `main` (`null` for a pull request
   * closed without merging). `null` itself when nothing did: closed by hand.
   */
  readonly closer: Fact<string | null> | null;
  /** The merge commit, on a `merged` event. */
  readonly commit: Fact<string> | null;
}

/** GraphQL's `__typename` for each kind of event `gather` reads. */
const KINDS = [
  ['LabeledEvent', 'labeled'],
  ['UnlabeledEvent', 'unlabeled'],
  ['RenamedTitleEvent', 'renamed'],
  ['ClosedEvent', 'closed'],
  ['ReopenedEvent', 'reopened'],
  ['MergedEvent', 'merged'],
] as const;

const kindOf = (typename: string): TimelineEvent['kind'] =>
  KINDS.find(([name]) => name === typename)?.[1] ?? 'other';

/** An issue's or a pull request's timeline events, oldest first. */
export function readTimeline(timeline: Read): TimelineEvent[] {
  return byTime(
    timeline.items().map((read) => {
      const kind = kindOf(read.field('__typename').text());
      const closer = read.field('closer');

      return {
        kind,
        at: read.field('createdAt').time(),
        actor: read.field('actor').field('login').optionalText(),
        label: read.field('label').absent() ? null : read.field('label').field('name').text(),
        closer: kind !== 'closed' || closer.absent() ? null : fact(() => closerCommit(closer)),
        commit: kind === 'merged' ? fact(() => read.field('commit').field('oid').text()) : null,
      };
    }),
  );
}

/**
 * The commit an issue's last close put on `main`, and when it closed: `null` when it was never
 * closed, closed by hand, or closed by a pull request that didn't merge. What a deploy must include.
 */
export function closingCommit(
  timeline: readonly TimelineEvent[],
): { readonly commit: string; readonly at: number } | null {
  const closed = timeline.filter((event) => event.kind === 'closed').at(-1);

  if (closed === undefined || closed.closer === null) return null;

  if (!closed.closer.known) throw new Missing(closed.closer.missing);

  return closed.closer.value === null ? null : { commit: closed.closer.value, at: closed.at };
}

/** An edit of an issue's description. */
export interface Edit {
  readonly at: number;
  readonly editor: string | null;
}

export interface Issue {
  readonly number: number;
  readonly createdAt: number;
  readonly author: string | null;
  /**
   * How many sub-issues it has, as GitHub shows it now. Absent from fixtures recorded before it was
   * read, which read as none.
   */
  readonly subIssues: number;
  readonly timeline: readonly TimelineEvent[];
  readonly edits: readonly Edit[];
  /** The batch merger's latest comment closing it merged into its Batch branch; `null` without one. */
  readonly batchMerge: BatchMerge | null;
}

/** A Ticket merged into its Batch branch, as the batch merger's closing comment says (ADR-0082). */
export interface BatchMerge {
  readonly spec: number;
  /** The squash commit on the Batch branch, which is Deployed once a deploy includes it. */
  readonly commit: string;
  readonly at: number;
}

/**
 * The batch merger's latest closing comment among an issue's comments (`batch-merge.sh`), or `null`.
 * `gather` keeps only the workflow's own comments, cut to the marker and the line after it.
 */
function readBatchMerge(issue: Read): BatchMerge | null {
  const comments = issue.field('comments');

  return comments.absent() ? null : readBatchMergeComments(comments);
}

/** The same, from the comments themselves (`gather` reads the commit's deploys with it). */
export function readBatchMergeComments(comments: Read): BatchMerge | null {
  const merges = comments.items().flatMap((comment): BatchMerge[] => {
    const [marker, line = ''] = comment.field('body').text().split('\n');

    if (marker !== BATCH_MERGED) return [];

    const said = /^Merged into batch\/([1-9][0-9]*) as ([0-9a-f]{40})\b/.exec(line);

    if (said?.[1] === undefined || said[2] === undefined)
      throw new Missing(`${comment.path}.body doesn't name a Batch and a commit`);

    return [{ spec: Number(said[1]), commit: said[2], at: comment.field('created_at').time() }];
  });

  return byTime(merges).at(-1) ?? null;
}

/** One of the workflow's own comments on a Batch's Spec. */
export interface SpecComment {
  readonly at: number;
  /**
   * `batch-update`'s hand-over, the Conductor's state comment, which holds nothing, or any `other`,
   * which may be another hand-over.
   */
  readonly kind: 'batch-update' | 'state' | 'other';
}

/** The workflow's comments on a Batch's Spec, oldest first, from `gather`'s `batch.comments`. */
export function readSpecComments(comments: Read): SpecComment[] {
  return byTime(
    comments.items().map((comment): SpecComment => {
      const body = comment.field('body').text();

      return {
        at: comment.field('created_at').time(),
        kind: body.startsWith(BATCH_UPDATE)
          ? 'batch-update'
          : body.startsWith(STATE)
            ? 'state'
            : 'other',
      };
    }),
  );
}

function readIssue(issue: Read, withEdits: boolean): Issue {
  const subIssues = issue.field('subIssues');

  return {
    subIssues: subIssues.absent() ? 0 : subIssues.number(),
    batchMerge: readBatchMerge(issue),
    number: issue.field('number').number(),
    createdAt: issue.field('createdAt').time(),
    author: issue.field('author').field('login').optionalText(),
    timeline: readTimeline(issue.field('timeline')),
    edits: withEdits
      ? byTime(
          issue
            .field('edits')
            .items()
            .map((edit) => ({
              at: edit.field('editedAt').time(),
              editor: edit.field('editor').field('login').optionalText(),
            })),
        )
      : [],
  };
}

/** The Ticket, or `null` for a Work item without one. */
export function readTicket(raw: RawWorkItem): Issue | null {
  const ticket = new Read(raw.ticket, 'ticket');

  return ticket.absent() ? null : readIssue(ticket, true);
}

/** The Ticket's Blockers, in the order GitHub lists them. */
export function readBlockers(raw: RawWorkItem): Issue[] {
  return new Read(raw.blockers, 'blockers').items().map((blocker) => readIssue(blocker, false));
}

/** One of the dispatcher's comments on the Ticket (`dispatch.sh`, ADR-0047). */
export interface DispatchComment {
  readonly at: number;
  /**
   * The Tickets it said were in flight (`…, and #30, #40 is in flight …`): none when it names none,
   * `null` for a comment without the dispatcher's marker.
   */
  readonly inFlight: readonly number[] | null;
}

/** The dispatcher's comments on the Ticket; none without a Ticket. */
export function readDispatches(raw: RawWorkItem): DispatchComment[] {
  const ticket = new Read(raw.ticket, 'ticket');
  const comments = ticket.field('comments');

  if (ticket.absent() || comments.absent()) return [];

  return byTime(
    comments.items().map((comment) => {
      const body = comment.field('body').text();
      const refs = /, and (#[0-9]+(?:, #[0-9]+)*) (?:is|are) in flight/.exec(body)?.[1];

      return {
        at: comment.field('created_at').time(),
        inFlight: !body.startsWith(DISPATCH)
          ? null
          : refs === undefined
            ? []
            : refs.split(', ').map((ref) => Number(ref.slice(1))),
      };
    }),
  );
}

export interface PullRequest {
  readonly number: number;
  readonly createdAt: number;
  readonly author: string | null;
  /** Whether Dependabot opened it. */
  readonly dependabot: boolean;
  readonly timeline: readonly TimelineEvent[];
}

/** The pull request, or `null` before there is one. Its commits are `readCommits`'s. */
export function readPullRequest(raw: RawWorkItem): PullRequest | null {
  const pr = new Read(raw.pullRequest, 'pullRequest');

  if (pr.absent()) return null;

  const author = pr.field('author').field('login').optionalText();

  return {
    number: pr.field('number').number(),
    createdAt: pr.field('createdAt').time(),
    author,
    dependabot: isDependabot(author),
    timeline: readTimeline(pr.field('timeline')),
  };
}

/** The branch the pull request merges into; `main` in a fixture recorded before it was read. */
export function readBase(raw: RawWorkItem): string {
  return new Read(raw.pullRequest, 'pullRequest').field('baseRefName').optionalText() ?? 'main';
}

const MERGEABLE = ['MERGEABLE', 'CONFLICTING', 'UNKNOWN'] as const;

/** Whether the pull request merges cleanly, as GitHub shows it now. */
export function readMergeable(raw: RawWorkItem): (typeof MERGEABLE)[number] {
  const value = new Read(raw.pullRequest, 'pullRequest').field('mergeable').text();
  const known = MERGEABLE.find((candidate) => candidate === value);

  if (known === undefined) throw new Missing(`pullRequest.mergeable is ${value}`);

  return known;
}

// Commits.

/** A commit of the pull request: when it was committed, and who wrote it. */
export interface Commit {
  readonly sha: string;
  readonly at: number;
  /** Its authors' logins; `null` for an author without one. */
  readonly authors: readonly (string | null)[];
  /** Whether a human wrote it (`isHuman`): the Attempts count again from it. */
  readonly human: boolean;
  /** Whether Dependabot alone wrote it. */
  readonly dependabot: boolean;
}

/** The pull request's commits, oldest committed first; none before there is a pull request. */
export function readCommits(raw: RawWorkItem): Commit[] {
  const pr = new Read(raw.pullRequest, 'pullRequest');

  if (pr.absent()) return [];

  return byTime(
    pr
      .field('commits')
      .items()
      .map((node) => node.field('commit'))
      .map((commit) => {
        const authors = commit
          .field('authors')
          .field('nodes')
          .items()
          .map((author) =>
            author.field('user').absent()
              ? null
              : author.field('user').field('login').optionalText(),
          );

        return {
          sha: commit.field('oid').text(),
          at: commit.field('committedDate').time(),
          authors,
          human: authors.some(isHuman),
          dependabot: authors.every(isDependabot),
        };
      }),
  );
}

/**
 * The head at `when`: the latest commit committed by then. GitHub doesn't say when a commit was
 * pushed, so a rebase or a force push makes a past head approximate (README.md).
 */
export const headAt = (commits: readonly Commit[], when: number): Commit | null =>
  commits.filter((commit) => commit.at <= when).at(-1) ?? null;

/** The head just before `when`: the latest commit committed before it. */
export const headBefore = (commits: readonly Commit[], when: number): Commit | null =>
  commits.filter((commit) => commit.at < when).at(-1) ?? null;

/** A commit's full sha from its first characters, when the pull request has it. */
export const fullSha = (commits: readonly Commit[], sha: string): string =>
  commits.find((commit) => commit.sha.startsWith(sha))?.sha ?? sha;

// The factory's marker comments.

/** A Review's verdict, from the reviewer's heading or a re-review's changes comment. */
export type Verdict = 'ready' | 'changes';

/** One of the workflow's own marker comments on the pull request (`markers.ts`). */
export interface MarkerComment {
  readonly kind: 'ci-fix' | 'rework' | 'conflict' | 'review' | 'review-changes' | 'other';
  readonly at: number;
  /** When it was last edited: the reviewer's comment is edited in place on every re-review. */
  readonly updated: number;
  /** Its first line: the marker. */
  readonly marker: string;
  /** The Attempt its heading names (`CI fix, attempt 1 of 2`), or `null`. */
  readonly attempt: number | null;
  /** Whether it is Rework's Minor pass, which isn't an Attempt (ADR-0053). */
  readonly minor: boolean;
  /**
   * The commit it names, as written (often 7 characters): the CI fixer's `for commit`, Rework's
   * `review of commit`, the resolver's `into commit`, a re-review's `Re-reviewed`, or the reviewer's
   * footer. `null` when it names none.
   */
  readonly commit: string | null;
  /** The commit of `main` the conflict resolver merged (`merging main at`), or `null`. */
  readonly main: string | null;
  /**
   * The reviewer's verdict from its heading, or `changes` for a re-review asking for them; `null`
   * for any other comment, or a reviewer's comment without a verdict heading.
   */
  readonly verdict: Verdict | null;
  /** The reviewer's minor findings, as `post-review.sh` counts them. */
  readonly minorFindings: number;
}

const SHA = '([0-9a-f]{7,40})';

/** What each kind of comment names its commit with. */
const COMMIT_IN: Readonly<Partial<Record<MarkerComment['kind'], RegExp>>> = {
  'ci-fix': new RegExp(`for commit ${SHA}`),
  rework: new RegExp(`review of commit ${SHA}`),
  conflict: new RegExp(`into commit ${SHA}`),
  'review-changes': new RegExp(`Re-reviewed ${SHA}`),
};

function commentKind(body: string): MarkerComment['kind'] {
  if (body.startsWith(REVIEW)) return 'review';

  if (body.startsWith(CI_FIX)) return 'ci-fix';

  if (body.startsWith(REWORK)) return 'rework';

  if (body.startsWith(CONFLICT)) return 'conflict';

  if (body.startsWith(REVIEW_CHANGES)) return 'review-changes';

  return 'other';
}

/** The reviewer's comment: its verdict heading, its footer's commit and its minor findings. */
function readReview(body: string): Pick<MarkerComment, 'commit' | 'verdict' | 'minorFindings'> {
  // `post-review.sh` writes the heading right after the marker and its footer last; the review
  // between them is the reviewer's own text, which could hold a line like either.
  const lines = body.split('\n');
  const heading = lines[1] ?? '';
  const footer = lines.filter((line) => line.startsWith('<sub>Commit ')).at(-1) ?? '';

  return {
    commit: new RegExp(`^<sub>Commit ${SHA},`).exec(footer)?.[1] ?? null,
    verdict: heading.startsWith('### Factory review: ✅ Ready for you')
      ? 'ready'
      : heading.startsWith('### Factory review: ✋ Changes needed')
        ? 'changes'
        : null,
    // `1. **minor**:`, as `post-review.sh` counts them.
    minorFindings: lines.filter((line) => MINOR_FINDING.test(line)).length,
  };
}

/** The workflow's own marker comments on the pull request, oldest first. */
export function readComments(raw: RawWorkItem): MarkerComment[] {
  return byTime(
    new Read(raw.comments, 'comments').items().flatMap((comment) => {
      // Only the workflow's own: anyone can comment on a public pull request.
      if (comment.field('user').field('login').optionalText() !== WORKFLOW_BOT) return [];

      const body = comment.field('body').text();
      const at = comment.field('created_at').time();
      const kind = commentKind(body);
      const attempt = /attempt ([0-9]+)/.exec(body)?.[1];
      const pattern = COMMIT_IN[kind];

      const named: Pick<MarkerComment, 'commit' | 'verdict' | 'minorFindings'> =
        kind === 'review'
          ? readReview(body)
          : {
              commit: pattern === undefined ? null : (pattern.exec(body)?.[1] ?? null),
              verdict:
                kind === 'review-changes' && new RegExp(`Re-reviewed ${SHA}: ✋`).test(body)
                  ? 'changes'
                  : null,
              minorFindings: 0,
            };

      return [
        {
          kind,
          at,
          updated: comment.field('updated_at').optionalTime() ?? at,
          marker: body.split('\n')[0] ?? '',
          attempt: attempt === undefined ? null : Number(attempt),
          minor: kind === 'rework' && body.includes(REWORK_MINOR),
          main:
            kind === 'conflict' ? (/merging main at ([0-9a-f]+)/.exec(body)?.[1] ?? null) : null,
          ...named,
        },
      ];
    }),
  );
}

/** The Owner's comments on the pull request that mention `@claude`: when each was made, oldest first. */
export function readMentions(raw: RawWorkItem): number[] {
  return (
    new Read(raw.mentions, 'mentions')
      .items()
      // Only the Owner's: anyone can comment on a public pull request.
      .filter((comment) => comment.field('user').field('login').optionalText() === raw.owner)
      .map((comment) => comment.field('created_at').time())
      .sort((a, b) => a - b)
  );
}

// Checks and statuses, per commit. GitHub promises no order for either, so they stay in the order
// gathered (a fixture sorts them by content).

export interface CheckRun {
  readonly name: string;
  /** Whether GitHub said it was queued; otherwise, until it completed, it was in progress. */
  readonly queued: boolean;
  readonly conclusion: string | null;
  /** A workflow some other event started whose job didn't apply: it ran nothing. */
  readonly skipped: boolean;
  readonly startedAt: number | null;
  readonly completedAt: number | null;
}

export interface PerCommit<T> {
  readonly sha: string;
  readonly events: readonly T[];
}

/**
 * The relay's job (`pull-request-event.yml`, ADR-0116): it runs on every pull request event to wake
 * the Conductor, so its check run says nothing about CI. Counted, a finished relay would read as
 * "CI passed" on a head where CI never started, and each event's run as a rerun in the history.
 * Left out here, so `observe` and `record` both read without it. `test-conductor-wiring.sh` keeps the
 * job's name and this one in step.
 */
export const RELAY_CHECK = 'relay';

function readCheckRuns(entry: Read): CheckRun[] {
  return entry
    .field('checkRuns')
    .items()
    .filter((run) => run.field('name').text() !== RELAY_CHECK)
    .map((run) => {
      const conclusion = run.field('conclusion').optionalText();

      return {
        name: run.field('name').text(),
        queued: run.field('status').text() === 'queued',
        conclusion,
        skipped: conclusion === 'skipped',
        startedAt: run.field('started_at').optionalTime(),
        completedAt: run.field('completed_at').optionalTime(),
      };
    });
}

/** The raw entry for one commit in `checks` or `statuses`. */
function forCommit(list: Json, name: string, sha: string): Read {
  const entry = new Read(list, name).items().find((item) => item.field('sha').text() === sha);

  if (entry === undefined) throw new Missing(`${name} weren't gathered for ${sha}`);

  return entry;
}

/** Every commit's check runs. */
export function readChecks(raw: RawWorkItem): PerCommit<CheckRun>[] {
  return new Read(raw.checks, 'checks').items().map((entry) => ({
    sha: entry.field('sha').text(),
    events: readCheckRuns(entry),
  }));
}

/** One commit's check runs. Throws `Missing` when `gather` didn't read them. */
export const checksOf = (raw: RawWorkItem, sha: string): CheckRun[] =>
  readCheckRuns(forCommit(raw.checks, 'checks', sha));

/** What a `factory` status says the factory did (ADR-0063). */
export type StatusMeaning =
  | { readonly kind: 'review-started' }
  | { readonly kind: 'rework-started'; readonly attempt: number | null }
  | { readonly kind: 'minor-pass-started' }
  /** A Review ended, with its verdict, or `null` while Rework decides (`Working: reviewed`). */
  | { readonly kind: 'review-ended'; readonly verdict: Verdict | null }
  /** Rework's Minor pass ended, leaving the ready Review and its minor findings to the Owner. */
  | { readonly kind: 'minor-pass-ended'; readonly verdict: 'ready' };

/** What a `factory` status's description means, or `null` for one that shows no step. */
export function statusMeaning(description: string): StatusMeaning | null {
  if (description.startsWith(REVIEWING)) return { kind: 'review-started' };

  if (description.startsWith(REWORKING)) {
    const attempt = /attempt ([0-9]+)/.exec(description)?.[1];

    return { kind: 'rework-started', attempt: attempt === undefined ? null : Number(attempt) };
  }

  if (description.startsWith(FIXING_MINOR)) return { kind: 'minor-pass-started' };

  if (description.startsWith(MINOR_YOURS)) return { kind: 'minor-pass-ended', verdict: 'ready' };

  if (description.startsWith(REVIEWED)) return { kind: 'review-ended', verdict: null };

  if (description.startsWith(READY_FOR_YOU)) return { kind: 'review-ended', verdict: 'ready' };

  if (description.startsWith(CHANGES_NEEDED)) return { kind: 'review-ended', verdict: 'changes' };

  return null;
}

export interface Status {
  readonly context: string;
  /** GitHub's state, or `null` for one it doesn't set. */
  readonly state: CommitStatus['state'] | null;
  readonly description: string;
  readonly at: number;
  /** What it says the factory did, for the `factory` context only. */
  readonly meaning: StatusMeaning | null;
}

const STATUS_STATES = ['error', 'failure', 'pending', 'success'] as const;

function readStatusList(entry: Read): Status[] {
  return entry
    .field('statuses')
    .items()
    .map((read) => {
      const context = read.field('context').text();
      const state = read.field('state').text();
      const description = read.field('description').optionalText() ?? '';

      return {
        context,
        state: STATUS_STATES.find((candidate) => candidate === state) ?? null,
        description,
        at: read.field('created_at').time(),
        meaning: context === 'factory' ? statusMeaning(description) : null,
      };
    });
}

/** Every commit's statuses. */
export function readStatuses(raw: RawWorkItem): PerCommit<Status>[] {
  return new Read(raw.statuses, 'statuses').items().map((entry) => ({
    sha: entry.field('sha').text(),
    events: readStatusList(entry),
  }));
}

/** One commit's statuses. Throws `Missing` when `gather` didn't read them. */
export const statusesOf = (raw: RawWorkItem, sha: string): Status[] =>
  readStatusList(forCommit(raw.statuses, 'statuses', sha));

// Executor runs, `main` and deploys.

/** A run started by `workflow_dispatch` and named as an Executor's (`run-name.ts`). */
export interface ExecutorRun {
  readonly name: string;
  readonly kind: RunKind;
  /** The Work item it was started for. */
  readonly item: number;
  /** The first characters of the head it was started for, or `null` before a pull request. */
  readonly sha: string | null;
  /** When it was asked for. */
  readonly at: number;
  readonly startedAt: number | null;
  /** When it finished, or `null` while it hasn't. */
  readonly finishedAt: number | null;
  /** Whether GitHub says it's still waiting to start. */
  readonly queued: boolean;
}

const WAITING = ['queued', 'waiting', 'pending', 'requested'];

/** Every Executor run `gather` listed, every Work item's, oldest first. */
export function readRuns(raw: RawWorkItem): ExecutorRun[] {
  return byTime(
    new Read(raw.runs, 'runs').items().flatMap((run) => {
      // Only a collaborator can start a `workflow_dispatch` run: anyone can title a pull request, and
      // so its CI runs, like an Executor run.
      if (!isExecutorRun(run)) return [];

      const name = run.field('display_title').optionalText() ?? '';
      const parsed = parseRunName(name);

      if (parsed === null) return [];

      const status = run.field('status').text();

      return [
        {
          name,
          ...parsed,
          at: run.field('created_at').time(),
          startedAt: run.field('run_started_at').optionalTime(),
          finishedAt: status === 'completed' ? run.field('updated_at').time() : null,
          queued: WAITING.includes(status),
        },
      ];
    }),
  );
}

/** The latest commits of `main`, oldest committed first. */
export function readMain(raw: RawWorkItem): { readonly sha: string; readonly at: number }[] {
  return byTime(
    new Read(raw.main, 'main').items().map((commit) => ({
      sha: commit.field('sha').text(),
      at: commit.field('committed_at').time(),
    })),
  );
}

/** One CI run on a push to `main`. */
export interface MainCiRun {
  readonly sha: string;
  readonly createdAt: number;
  /** When it finished, or `null` while it's queued or running. */
  readonly completedAt: number | null;
  readonly passed: boolean;
}

/** CI's runs on pushes to `main`, oldest first, or `null` from a fixture recorded without them. */
export function readMainCi(raw: RawWorkItem): MainCiRun[] | null {
  if (raw.mainCi === undefined) return null;

  return new Read(raw.mainCi, 'mainCi')
    .items()
    .map((run) => {
      const completed = run.field('status').text() === 'completed';

      return {
        sha: run.field('head_sha').text(),
        createdAt: run.field('created_at').time(),
        completedAt: completed ? run.field('updated_at').time() : null,
        passed: completed && run.field('conclusion').optionalText() === 'success',
      };
    })
    .sort((a, b) => a.createdAt - b.createdAt);
}

/** Whether GitHub's compare status of a deploy with a commit says the deploy includes it. */
export const includes = (status: string): boolean => status === 'ahead' || status === 'identical';

/** A commit Deployed: the first successful deploy that includes it completed `at`. */
export interface Deployment {
  readonly commit: string;
  readonly deploy: string;
  readonly at: number;
}

/** Each commit some completed deploy includes, with the first such deploy. */
export function readDeployments(raw: RawWorkItem): Deployment[] {
  const completed = new Map<string, number>();

  for (const deploy of new Read(raw.deploys, 'deploys').items()) {
    const sha = deploy.field('head_sha').text();
    const at = deploy.field('updated_at').time();

    completed.set(sha, Math.min(at, completed.get(sha) ?? at));
  }

  const included = new Map<string, { at: number; deploy: string }>();

  for (const inclusion of new Read(raw.inclusions, 'inclusions').items()) {
    const commit = inclusion.field('commit').text();
    const deploy = inclusion.field('deploy').text();
    const status = inclusion.field('status').text();
    const at = completed.get(deploy);

    if (!includes(status) || at === undefined) continue;

    const previous = included.get(commit);

    if (previous === undefined || at < previous.at) included.set(commit, { at, deploy });
  }

  return [...included].map(([commit, { at, deploy }]) => ({ commit, deploy, at }));
}

// The Work item's latest event.

const TIME_KEYS = [
  'createdAt',
  'editedAt',
  'committedDate',
  'created_at',
  'updated_at',
  'started_at',
  'completed_at',
];

/** The latest timestamp anywhere in a raw part. Never throws: what isn't a time is skipped. */
function latestIn(value: Json | undefined): number {
  const read = new Read(value, '');

  if (read.absent()) return -Infinity;

  if (Array.isArray(value))
    return Math.max(-Infinity, ...read.items().map((item) => latestIn(item.value)));

  if (!(value instanceof Object)) return -Infinity;

  let latest = -Infinity;

  for (const [key, child] of Object.entries(value)) {
    if (TIME_KEYS.includes(key)) {
      const time = Date.parse(String(child));

      if (!Number.isNaN(time)) latest = Math.max(latest, time);
    } else {
      latest = Math.max(latest, latestIn(child));
    }
  }

  return latest;
}

/**
 * The Work item's latest event: before it, what GitHub shows only as it is now (mergeability, the
 * reviewer's comment) is unknown. Never throws.
 */
export const latestEvent = (raw: RawWorkItem): number =>
  Math.max(
    latestIn(raw.ticket),
    latestIn(raw.pullRequest),
    latestIn(raw.comments),
    latestIn(raw.checks),
    latestIn(raw.statuses),
  );
