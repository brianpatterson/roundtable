// Builds a Work item's state as it was at time `at` from its Evidence (`evidence.ts`), keeping only
// events at or before `at`. Pure: the same raw and `at` always give the same state, and it never
// throws: a part it can't read is `unknown`, with what was missing.

import {
  type Commit,
  type Deployment,
  type Issue,
  type MarkerComment,
  type SpecComment,
  type Status,
  type StatusMeaning,
  type TimelineEvent,
  type Verdict,
  WORKFLOW,
  checksOf,
  closingCommit,
  fact,
  headAt,
  latestEvent,
  readBlockers,
  readComments,
  readCommits,
  readDeployments,
  readMain,
  readMainCi,
  readMentions,
  readBase,
  readMergeable,
  readPullRequest,
  readRuns,
  readSpecComments,
  readStatuses,
  readTicket,
  readTimeline,
  statusesOf,
} from './evidence.ts';
import { Missing, Read } from './json.ts';
import type { RawWorkItem } from './raw.ts';
import type {
  ActiveRun,
  Attempts,
  BatchState,
  BlockerState,
  CheckState,
  Closure,
  CommitStatus,
  Fact,
  FinishedRun,
  Held,
  MainCi,
  PullRequestState,
  Ready,
  Review,
  RunsState,
  TicketBatch,
  TicketState,
  WorkItemState,
} from './state.ts';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const iso = (time: number): string => new Date(time).toISOString();

/** The events at or before `when`. */
const until = <T extends { readonly at: number }>(events: readonly T[], when: number): T[] =>
  events.filter((event) => event.at <= when);

/** The labels after the labeled and unlabeled events, in the order they were added. */
function labelsAfter(events: readonly TimelineEvent[]): string[] {
  const labels = new Set<string>();

  for (const event of events) {
    if (event.label === null) continue;

    if (event.kind === 'labeled') labels.add(event.label);

    if (event.kind === 'unlabeled') labels.delete(event.label);
  }

  return [...labels];
}

/** Whether an issue is open after its closed and reopened events. */
function openAfter(events: readonly TimelineEvent[]): boolean {
  let open = true;

  for (const event of events) {
    if (event.kind === 'closed' || event.kind === 'merged') open = false;

    if (event.kind === 'reopened') open = true;
  }

  return open;
}

function heldBy(labels: readonly string[], answered: boolean): Held | null {
  if (labels.includes('needs-human')) return 'needs-human';

  if (labels.includes('needs-info') && !answered) return 'needs-info';

  return null;
}

/** Whether a successful deploy that completed at or before `when` includes `commit`. */
function deployedAt(
  deployments: Fact<readonly Deployment[]>,
  commit: string,
  when: number,
): Fact<boolean> {
  if (!deployments.known) return deployments;

  return {
    known: true,
    value: deployments.value.some(
      (deployment) => deployment.commit === commit && deployment.at <= when,
    ),
  };
}

/** How an issue was closed the last time by `when`, from its closed events. */
function closureOf(
  events: readonly TimelineEvent[],
  deployments: Fact<readonly Deployment[]>,
  when: number,
): Closure {
  const closing = closingCommit(events);

  if (closing === null) {
    const closed = events.filter((event) => event.kind === 'closed').at(-1);

    return {
      merged: false,
      commit: null,
      at: iso(closed?.at ?? when),
      deployed: { known: true, value: false },
    };
  }

  return {
    merged: true,
    commit: closing.commit,
    at: iso(closing.at),
    deployed: deployedAt(deployments, closing.commit, when),
  };
}

function blockerAt(
  blocker: Issue,
  deployments: Fact<readonly Deployment[]>,
  when: number,
): BlockerState | null {
  // An issue opened after `when` blocked nothing then.
  if (blocker.createdAt > when) return null;

  const events = until(blocker.timeline, when);
  const labels = labelsAfter(events);
  const number = blocker.number;
  const held = heldBy(labels, false);

  if (openAfter(events)) {
    return {
      number,
      status: 'open',
      deployed: { known: true, value: false },
      held,
      labels,
      batch: null,
    };
  }

  const closure = closureOf(events, deployments, when);

  if (closure.merged)
    return { number, status: 'merged', deployed: closure.deployed, held, labels, batch: null };

  // Closed by the batch merger, which names the squash commit it merged as (ADR-0082).
  const merge = blocker.batchMerge;

  if (merge !== null && merge.at <= when) {
    return {
      number,
      status: 'merged',
      deployed: deployedAt(deployments, merge.commit, when),
      held,
      labels,
      batch: merge.spec,
    };
  }

  return {
    number,
    status: 'unmerged',
    deployed: { known: true, value: false },
    held,
    labels,
    batch: null,
  };
}

/** The Ticket's latest `ready` label at `when`, read by `dispatch.sh`'s rules. */
function readyAt(
  ticket: Issue,
  events: readonly TimelineEvent[],
  labels: readonly string[],
  owner: string,
  when: number,
): Ready | null {
  const ready = events
    .filter((event) => event.kind === 'labeled' && event.label === 'ready')
    .at(-1);

  if (ready === undefined || !labels.includes('ready')) return null;

  // A Mutation ticket the nightly run opened is approved by that workflow's own label (ADR-0051).
  const nightly = labels.includes('mutation') && ticket.author === WORKFLOW;

  const approver = (login: string | null): boolean =>
    login === owner || (nightly && login === WORKFLOW);

  // When the Approval began: the `ready` events in order, restarting after the workflow removes it.
  let since: number | null = null;

  for (const event of events) {
    if (event.label !== 'ready') continue;

    if (event.kind === 'unlabeled' && event.actor !== owner) since = null;
    else if (event.kind === 'labeled' && since === null && approver(event.actor)) since = event.at;
  }

  const from = since ?? ready.at;

  const editedAfter = ticket.edits.some(
    (edit) => edit.at > from && edit.at <= when && edit.editor !== owner,
  );

  const renamedAfter = events.some(
    (event) => event.kind === 'renamed' && event.at > from && event.actor !== owner,
  );

  return {
    by: ready.actor ?? '',
    at: iso(ready.at),
    approved: approver(ready.actor),
    nightly: nightly && ready.actor === WORKFLOW,
    since: since === null ? null : iso(since),
    voided: editedAfter || renamedAfter,
  };
}

/** When `needs-human` was last removed, handing the Work item back to the factory; `null` if never. */
function handedBackAt(events: readonly TimelineEvent[]): string | null {
  const back = events
    .filter((event) => event.kind === 'unlabeled' && event.label === 'needs-human')
    .at(-1);

  return back === undefined ? null : iso(back.at);
}

/**
 * Whether only `batch-update` holds a Batch's Spec (ADR-0128), as `hand-over.sh`'s
 * `held_by_batch_update` reads it: `needs-human` was last put on by the workflow, whose comments
 * since are all `batch-update`'s hand-over, at least one, but for the state comment. Labeling what is
 * already labeled leaves no event, so a second hand-over shows only as its comment.
 */
function heldByUpdate(events: readonly TimelineEvent[], comments: readonly SpecComment[]): boolean {
  const on = events
    .filter((event) => event.kind === 'labeled' || event.kind === 'unlabeled')
    .filter((event) => event.label === 'needs-human')
    .at(-1);

  if (on?.kind !== 'labeled' || on.actor !== WORKFLOW) return false;

  const since = comments.filter((comment) => comment.at >= on.at && comment.kind !== 'state');

  return since.length > 0 && since.every((comment) => comment.kind === 'batch-update');
}

function ticketAt(
  raw: RawWorkItem,
  deployments: Fact<readonly Deployment[]>,
  when: number,
): TicketState | null {
  const ticket = readTicket(raw);

  if (ticket === null || ticket.createdAt > when) return null;

  const events = until(ticket.timeline, when);
  const labels = labelsAfter(events);

  const lastLabeled = (name: string) =>
    events.filter((event) => event.kind === 'labeled' && event.label === name).at(-1);

  const ready = lastLabeled('ready');
  const info = lastLabeled('needs-info');
  const building = lastLabeled('building');
  const answered = info !== undefined && ready !== undefined && ready.at > info.at;
  const open = openAfter(events);

  return {
    number: ticket.number,
    open,
    closed: open ? null : closureOf(events, deployments, when),
    labels,
    spec: ticket.subIssues > 0 && !labels.includes('retro'),
    ready: readyAt(ticket, events, labels, raw.owner, when),
    nightlyRun:
      labels.includes('mutation') && ticket.author === WORKFLOW && ready?.actor === WORKFLOW,
    held: heldBy(labels, answered),
    handedBack: handedBackAt(events),
    answered: labels.includes('needs-info') && answered,
    building:
      labels.includes('building') && building !== undefined ? { since: iso(building.at) } : null,
    blockers: fact(() =>
      readBlockers(raw)
        .map((blocker) => blockerAt(blocker, deployments, when))
        .filter((blocker): blocker is BlockerState => blocker !== null),
    ),
    batch: ticketBatch(raw),
  };
}

/**
 * The Batch a Ticket is in, as `gather` read it now (ADR-0082). A fixture recorded without it, or a
 * Ticket outside one, is in none. Throws `Missing` when it can't be read.
 */
function ticketBatch(raw: RawWorkItem): TicketBatch | null {
  const batch = new Read(raw.batch ?? null, 'batch');

  if (batch.absent() || batch.field('kind').text() !== 'ticket') return null;

  const branch = batch.field('branch');

  return {
    spec: batch.field('spec').number(),
    branch: branch.absent() ? null : branch.field('sha').text(),
  };
}

/** GitHub's compare statuses of `main`'s head with a branch that contains it. */
const CONTAINS = ['ahead', 'identical'];

/**
 * A Batch's own Work item's state, as `gather` read it now (ADR-0082); `null` for any other Work
 * item. Throws `Missing` when it can't be read.
 */
function batchAt(raw: RawWorkItem, when: number): BatchState | null {
  const batch = new Read(raw.batch ?? null, 'batch');

  if (batch.absent() || batch.field('kind').text() !== 'batch') return null;

  const spec = batch.field('issue');
  const events = until(readTimeline(spec.field('timeline')), when);
  const branch = batch.field('branch');
  const compare = branch.absent() ? null : branch.field('compare').optionalText();

  // Unreadable, the hold stands: nothing fails open.
  const byUpdate = fact(() =>
    heldByUpdate(events, until(readSpecComments(batch.field('comments')), when)),
  );

  return {
    spec: batch.field('spec').number(),
    specOpen: openAfter(events),
    held: labelsAfter(events).includes('needs-human'),
    heldByUpdate: byUpdate.known && byUpdate.value,
    handedBack: handedBackAt(events),
    tickets: batch
      .field('subIssues')
      .items()
      .map((ticket) => ({
        number: ticket.field('number').number(),
        open: ticket.field('state').text() === 'OPEN',
        labels: ticket
          .field('labels')
          .items()
          .map((label) => label.text()),
      })),
    branch: branch.absent()
      ? null
      : {
          head: branch.field('sha').text(),
          containsMain:
            compare === null
              ? { known: false, missing: "whether it contains main's head wasn't read" }
              : { known: true, value: CONTAINS.includes(compare) },
        },
  };
}

function checksAt(raw: RawWorkItem, head: string, when: number): CheckState[] {
  const latest = new Map<string, { started: number; check: CheckState }>();
  const counts = new Map<string, number>();

  for (const run of checksOf(raw, head)) {
    const started = run.startedAt;

    if (started === null || started > when) continue;

    const completed = run.completedAt;
    const name = run.name;

    counts.set(name, (counts.get(name) ?? 0) + 1);

    const check: CheckState =
      completed !== null && completed <= when
        ? {
            name,
            status: 'completed',
            conclusion: run.conclusion,
            startedAt: iso(started),
            completedAt: iso(completed),
            runs: 0,
          }
        : {
            name,
            status: run.queued ? 'queued' : 'in_progress',
            conclusion: null,
            startedAt: iso(started),
            completedAt: null,
            runs: 0,
          };

    const previous = latest.get(name);

    if (previous === undefined || previous.started <= started) latest.set(name, { started, check });
  }

  return [...latest.values()].map((entry) => ({
    ...entry.check,
    runs: counts.get(entry.check.name) ?? 1,
  }));
}

/** A commit's status as the state holds it, with when it was set and what it means. */
interface LatestStatus {
  readonly status: CommitStatus;
  readonly time: number;
  readonly meaning: StatusMeaning | null;
}

/** A commit's latest status per context set by `when`. */
function latestStatuses(statuses: readonly Status[], when: number): LatestStatus[] {
  const latest = new Map<string, LatestStatus>();

  for (const { context, state, description, at, meaning } of statuses) {
    if (at > when) continue;

    const previous = latest.get(context);

    if (previous !== undefined && previous.time > at) continue;

    if (state === null)
      throw new Missing(`the ${context} status at ${iso(at)} has no commit status state`);

    latest.set(context, {
      status: { context, state, description, at: iso(at) },
      time: at,
      meaning,
    });
  }

  return [...latest.values()];
}

/** The Attempts made by `when`, counted as `attempt.sh` counts them. */
function attemptsAt(commits: readonly Commit[], comments: readonly MarkerComment[]): Attempts {
  const human = commits.flatMap((commit) => (commit.human ? [commit.at] : []));
  const since = human.length === 0 ? null : Math.max(...human);
  const sinceHuman = comments.filter((comment) => since === null || comment.at > since);
  const rework = sinceHuman.filter((comment) => comment.kind === 'rework');
  const conflict = new Map<string, number>();

  for (const comment of comments) {
    if (comment.kind !== 'conflict' || comment.main === null) continue;

    conflict.set(comment.main, (conflict.get(comment.main) ?? 0) + 1);
  }

  return {
    since: since === null ? null : iso(since),
    ciFix: sinceHuman.filter((comment) => comment.kind === 'ci-fix').length,
    rework: rework.filter((comment) => !comment.minor).length,
    minorPasses: rework.filter((comment) => comment.minor).length,
    conflict: [...conflict].map(([main, count]) => ({ main, count })),
  };
}

const reviewerComment = (comments: readonly MarkerComment[]): MarkerComment | undefined =>
  comments.filter((comment) => comment.kind === 'review').at(-1);

/** The Review as the reviewer's comment shows it now. */
function reviewNow(comments: readonly MarkerComment[]): Review | null {
  const comment = reviewerComment(comments);

  if (comment === undefined) return null;

  if (comment.commit === null) throw new Missing("the reviewer's comment names no commit");

  if (comment.verdict === null) throw new Missing("the reviewer's comment has no verdict heading");

  return {
    verdict: comment.verdict,
    commit: comment.commit,
    at: iso(comment.updated),
    minor: comment.minorFindings,
  };
}

/** The verdict a `factory` status shows a Review ended with, or `null`. */
const verdictOf = (meaning: StatusMeaning | null): Verdict | null =>
  meaning?.kind === 'review-ended' || meaning?.kind === 'minor-pass-ended' ? meaning.verdict : null;

/**
 * The Review of `head` at a past moment. Without the reviewer's comment by then there was none. A
 * comment not edited since showed then what it shows now. Otherwise it comes from what has
 * timestamps: the `factory` status set after each review (ADR-0063) and the comment a re-review
 * asking for changes posts (ADR-0046).
 */
function reviewThen(
  raw: RawWorkItem,
  comments: readonly MarkerComment[],
  head: string,
  when: number,
): Review | null {
  const reviewer = reviewerComment(comments);

  if (reviewer === undefined) return null;

  if (reviewer.updated <= when) return reviewNow(comments);

  const onHead = latestStatuses(statusesOf(raw, head), when).filter(
    (latest) => latest.status.context === 'factory',
  );

  const signals: { at: number; verdict: Verdict }[] = [];

  for (const { time, meaning } of onHead) {
    const verdict = verdictOf(meaning);

    if (verdict !== null) signals.push({ at: time, verdict });
  }

  for (const comment of comments) {
    // A re-review names the commit by its first 7 characters.
    const ofHead = comment.commit === head.slice(0, 7);

    if (comment.kind === 'review-changes' && comment.verdict === 'changes' && ofHead) {
      signals.push({ at: comment.at, verdict: 'changes' });
    }
  }

  const latest = signals.sort((a, b) => a.at - b.at).at(-1);

  // Since ADR-0063 the reviewer sets the `factory` status on the commit it starts on: once the
  // pull request has one anywhere, a head without one was never reviewed.
  const statusSince = readStatuses(raw).some((entry) =>
    latestStatuses(entry.events, when).some((latest) => latest.status.context === 'factory'),
  );

  if (latest === undefined && statusSince && onHead.length === 0) return null;

  if (latest === undefined) {
    throw new Missing(
      "the reviewer's comment shows only today's Review, and no factory status or changes comment says what it was then",
    );
  }

  // The minor findings were in the comment's text then, which only shows today's.
  return { verdict: latest.verdict, commit: head, at: iso(latest.at), minor: null };
}

/**
 * The Owner's latest `@claude` on the pull request in the 24 hours before `when`: older ones are
 * past the Executor runs `gather` reads, so whether they were answered can't be told.
 */
function mentionAt(raw: RawWorkItem, when: number): string | null {
  const times = readMentions(raw).filter((at) => at <= when && at > when - DAY);

  return times.length === 0 ? null : iso(Math.max(...times));
}

/** CI on the head of `main` at `when`: its latest run on that commit created by then. */
function mainCiAt(raw: RawWorkItem, when: number): MainCi {
  const runs = readMainCi(raw);

  if (runs === null) throw new Missing('CI on main was not read');

  const head = mainAt(raw, when);
  const latest = runs.filter((run) => run.sha === head && run.createdAt <= when).at(-1);

  if (latest === undefined)
    throw new Missing(`no run of CI on main at ${head.slice(0, 7)} was read`);

  if (latest.completedAt === null || latest.completedAt > when) return 'running';

  return latest.passed ? 'passed' : 'failed';
}

/** The head of `main` at `when`: its latest commit committed by then. */
function mainAt(raw: RawWorkItem, when: number): string {
  const latest = until(readMain(raw), when).at(-1);

  if (latest === undefined) throw new Missing('no commit of main was committed by then');

  return latest.sha;
}

function pullRequestAt(
  raw: RawWorkItem,
  deployments: Fact<readonly Deployment[]>,
  when: number,
  now: boolean,
): PullRequestState | null {
  const pr = readPullRequest(raw);

  if (pr === null || pr.createdAt > when) return null;

  const events = until(pr.timeline, when);
  const mergedEvent = events.find((event) => event.kind === 'merged');
  const merged = mergedEvent?.commit ?? null;
  const commits = fact(() => until(readCommits(raw), when));

  const last: Fact<Commit> = commits.known
    ? fact(() => {
        const commit = headAt(commits.value, when);

        if (commit === null)
          throw new Missing('no commit of the pull request was committed by then');

        return commit;
      })
    : commits;

  const head: Fact<string> = last.known ? { known: true, value: last.value.sha } : last;
  const headTime: Fact<string> = last.known ? { known: true, value: iso(last.value.at) } : last;
  const comments = fact(() => until(readComments(raw), when));

  const onHead = <T>(read: (sha: string) => T): Fact<T> =>
    head.known ? fact(() => read(head.value)) : head;

  return {
    number: pr.number,
    author: pr.author ?? '',
    status: mergedEvent !== undefined ? 'merged' : openAfter(events) ? 'open' : 'closed',
    base: readBase(raw),
    merged:
      mergedEvent === undefined || merged === null
        ? null
        : {
            at: iso(mergedEvent.at),
            commit: merged.known ? merged.value : '',
            deployed: merged.known ? deployedAt(deployments, merged.value, when) : merged,
          },
    labels: labelsAfter(events),
    handedBack: handedBackAt(events),
    head,
    headAt: headTime,
    // As `review.yml` tells: Dependabot opened it, and nobody else wrote any of its commits. One whose
    // commits can't be read isn't, so the reviewer still reads it.
    dependabotOnly:
      pr.dependabot && commits.known && commits.value.every((commit) => commit.dependabot),
    mention: fact(() => mentionAt(raw, when)),
    mergeable: fact(() => {
      if (!now) throw new Missing('GitHub shows mergeability only as it is now');

      return readMergeable(raw);
    }),
    checks: onHead((sha) => checksAt(raw, sha, when)),
    statuses: onHead((sha) =>
      latestStatuses(statusesOf(raw, sha), when).map((latest) => latest.status),
    ),
    attempts: !comments.known
      ? comments
      : !commits.known
        ? commits
        : { known: true, value: attemptsAt(commits.value, comments.value) },
    review: !comments.known
      ? comments
      : now
        ? fact(() => reviewNow(comments.value))
        : onHead((sha) => reviewThen(raw, comments.value, sha, when)),
  };
}

/**
 * The runs before `when`, counted as the guard counts them (ADR-0093): the Work item's since it was
 * last handed back (`handedBack`, the latest of the Work item's and its pull request's), and the
 * factory's since the last stop ended.
 */
function runsAt(raw: RawWorkItem, when: number, handedBack: number | null): RunsState {
  const active: ActiveRun[] = [];
  const finishedRuns: FinishedRun[] = [];
  const stopEnded = stopEndedAt(raw, when);
  const sinceHandBack = (at: number) => handedBack === null || at >= handedBack;
  const sinceStop = (at: number) => stopEnded === null || at >= stopEnded;
  const names = new Map<string, number>();
  let item = 0;
  let hour = 0;
  let day = 0;

  for (const run of readRuns(raw)) {
    if (run.at > when) continue;

    const mine = run.item === raw.number;
    const lastDay = run.at > when - DAY;

    if (lastDay && sinceStop(run.at)) day += 1;

    if (lastDay && mine && sinceHandBack(run.at)) {
      item += 1;

      // A mention, or a run named before there's a commit, repeats its name in normal work.
      if (run.kind !== 'mention' && run.sha !== null) {
        names.set(run.name, (names.get(run.name) ?? 0) + 1);
      }
    }

    if (run.at > when - HOUR && sinceStop(run.at)) hour += 1;

    const finished = run.finishedAt !== null && run.finishedAt <= when;

    if (mine && !finished) {
      // A run that hadn't started by `at` was queued then, whatever it is now.
      const queued = run.queued || run.startedAt === null || run.startedAt > when;

      active.push({
        name: run.name,
        kind: run.kind,
        sha: run.sha,
        status: queued ? 'queued' : 'in_progress',
      });
    }

    if (mine && finished && lastDay) {
      finishedRuns.push({ name: run.name, kind: run.kind, sha: run.sha, createdAt: iso(run.at) });
    }
  }

  let repeat: { name: string; count: number } | null = null;

  for (const [name, count] of names) {
    if (repeat === null || count > repeat.count) repeat = { name, count };
  }

  return { active, finished: finishedRuns, started: { item, hour, day, repeat } };
}

/** When the last `factory-stopped` issue closed by `when`, where the factory's counts restart. */
function stopEndedAt(raw: RawWorkItem, when: number): number | null {
  if (raw.stops === undefined) return null;

  const ends = new Read(raw.stops, 'stops')
    .items()
    .map((issue) => issue.field('closed_at').optionalTime())
    .filter((closed): closed is number => closed !== null && closed <= when);

  return ends.length === 0 ? null : Math.max(...ends);
}

/** The latest of the times a Work item, its pull request or its Batch's Spec was handed back. */
function latestHandBack(
  ...facts: Fact<{ readonly handedBack: string | null } | null>[]
): number | null {
  const times = facts.flatMap((f) =>
    f.known && f.value !== null && f.value.handedBack !== null
      ? [Date.parse(f.value.handedBack)]
      : [],
  );

  return times.length === 0 ? null : Math.max(...times);
}

/**
 * The `factory-stopped` issue open at `when` (ADR-0093), or `null`. A fixture recorded before stops
 * were read has none: there were none then.
 */
function stoppedAt(raw: RawWorkItem, when: number): number | null {
  if (raw.stops === undefined) return null;

  const open = new Read(raw.stops, 'stops').items().find((issue) => {
    const closedAt = issue.field('closed_at').optionalTime();

    return issue.field('created_at').time() <= when && (closedAt === null || closedAt > when);
  });

  return open === undefined ? null : open.field('number').number();
}

/** The Work item's state as it was at `at`, from events at or before it only. */
export function observe(raw: RawWorkItem, at: Date): WorkItemState {
  const when = at.getTime();

  if (Number.isNaN(when)) {
    const missing: Fact<never> = { known: false, missing: '`at` is not a time' };

    return {
      number: raw.number,
      at: 'Invalid Date',
      ticket: missing,
      pullRequest: missing,
      runs: missing,
      main: missing,
      mainCi: missing,
      batch: missing,
      stopped: missing,
    };
  }

  const deployments = fact(() => readDeployments(raw));
  const now = when >= latestEvent(raw);

  const ticket = fact(() => ticketAt(raw, deployments, when));
  const pullRequest = fact(() => pullRequestAt(raw, deployments, when, now));
  const batch = fact(() => batchAt(raw, when));

  return {
    number: raw.number,
    at: iso(when),
    ticket,
    pullRequest,
    runs: fact(() => runsAt(raw, when, latestHandBack(ticket, pullRequest, batch))),
    main: fact(() => mainAt(raw, when)),
    mainCi: fact(() => mainCiAt(raw, when)),
    batch,
    stopped: fact(() => stoppedAt(raw, when)),
  };
}
