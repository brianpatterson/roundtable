// The recorder's derivation (ADR-0075, ADR-0076): from what `gather` read about one Work item, every
// event in its life as a checkpoint, each with the step the factory took next. Pure: the raw answers
// are its only input, so the same raw always gives the same checkpoints. `fixture.ts` saves them.

import type { Action } from './decide.ts';
import {
  type Commit,
  type DispatchComment,
  type Issue,
  type MarkerComment,
  type PullRequest,
  fullSha,
  headAt,
  headBefore,
  isHuman,
  readBlockers,
  readChecks,
  readComments,
  readCommits,
  readDeployments,
  readDispatches,
  readMentions,
  readPullRequest,
  readRuns,
  readStatuses,
  readTicket,
} from './evidence.ts';
import type { RawWorkItem } from './raw.ts';
import type { RunKind } from './run-name.ts';

export type StartAction = Extract<Action, { readonly type: 'start' }>;

/**
 * The step the factory took after a checkpoint: `decide`'s own action, with the evidence that shows
 * it; or `unknown`, with why the events don't settle it, which the history test skips.
 */
export type Next =
  { readonly action: Action; readonly evidence: string } | { readonly unknown: string };

export interface Checkpoint {
  /** When the event happened, as an ISO timestamp: what `observe(raw, at)` is run with. */
  readonly at: string;
  /** What happened then, in a few words each. */
  readonly events: readonly string[];
  /**
   * Other Work items the dispatcher said were in flight then (its `<!-- factory-dispatch -->`
   * comment on the Ticket), so `decide` sees the queue the dispatcher did.
   */
  readonly building: readonly number[];
  readonly next: Next;
}

/** What the factory or the Owner did, as the events show it. */
type Evidence =
  /** An Executor started: a run named for it, a `factory` status, or the dispatcher's `building`. */
  | { readonly kind: 'start'; readonly action: StartAction }
  /**
   * An Executor's own work, whose start the events don't show: its marker comment or the end of its
   * Review (`end`), or what it did on the way there (a push, a `needs-human` before its comment).
   * `action` is `null` for a factory commit no Executor's comment claims.
   */
  | { readonly kind: 'done'; readonly action: StartAction | null; readonly end: boolean }
  | { readonly kind: 'hand-over' }
  | { readonly kind: 'withdraw' }
  | { readonly kind: 'rerun'; readonly head: string; readonly checks: readonly string[] }
  | { readonly kind: 'owner' };

interface Happening {
  readonly at: number;
  /** What happened, for the checkpoint's `events`; `null` for what isn't an event in its life. */
  readonly what: string | null;
  evidence: Evidence | null;
}

/** A named Executor run of this Work item: what `decide` itself sees as queued or running. */
interface NamedRun {
  readonly name: string;
  readonly kind: RunKind;
  readonly from: number;
  readonly to: number;
}

const iso = (time: number): string => new Date(time).toISOString();

const short = (sha: string): string => sha.slice(0, 7);

const MENTIONED = 'comment: the Owner mentioned `@claude`';

/** How long before its comment an Executor's `needs-human` is still its own (`attempt.sh` labels, then comments). */
const OWN_LABEL_MS = 5 * 60_000;

/** Reruns of a commit's checks started this close together are one rerun. */
const RERUN_GROUP_MS = 10 * 60_000;

/** A rerun this close to a CI fixer's comment is the CI fixer's ("re-ran the failed jobs"). */
const FIXER_RERUN_MS = 30 * 60_000;

/** The Work item's Evidence that every part of the recorder reads, read once. */
interface Item {
  readonly raw: RawWorkItem;
  readonly ticket: Issue | null;
  readonly pr: PullRequest | null;
  /** The pull request's commits, oldest committed first. */
  readonly commits: readonly Commit[];
  readonly dispatches: readonly DispatchComment[];
}

const start = (
  item: Item,
  executor: RunKind,
  head: string | null,
  attempt: number | null,
  minor = false,
): StartAction => ({
  type: 'start',
  executor,
  item: item.raw.number,
  head,
  attempt,
  minor,
});

/** The Executor a factory marker comment ends, and what it was started for. */
function commentAction(item: Item, comment: MarkerComment): StartAction | null {
  // A comment that names no commit was about the head before it, as `observe` reads a head.
  const commit =
    comment.commit === null
      ? (headBefore(item.commits, comment.at)?.sha ?? null)
      : fullSha(item.commits, comment.commit);

  if (comment.kind === 'ci-fix') return start(item, 'ci-fix', commit, comment.attempt);

  if (comment.kind === 'rework') {
    return comment.minor
      ? start(item, 'rework', commit, null, true)
      : start(item, 'rework', commit, comment.attempt);
  }

  if (comment.kind === 'conflict') return start(item, 'conflict', commit, comment.attempt);

  if (comment.kind === 'review-changes') return start(item, 'review', commit, null);

  return null;
}

/** The Ticket's events: its labels, title, description, closing, and the dispatcher's comments. */
function ticketHappenings(item: Item, owner: string): Happening[] {
  if (item.ticket === null) return [];

  const happenings: Happening[] = [];
  const timeline = item.ticket.timeline;

  const factoryLabeled = (name: string, at: number): boolean =>
    timeline.some(
      (event) =>
        event.kind === 'labeled' &&
        event.label === name &&
        event.actor !== owner &&
        Math.abs(event.at - at) <= 60_000,
    );

  for (const event of timeline) {
    const { at, actor, label } = event;
    const byOwner = actor === owner;

    if (event.kind === 'labeled' || event.kind === 'unlabeled') {
      const added = event.kind === 'labeled';
      let evidence: Evidence | null = byOwner ? { kind: 'owner' } : null;

      if (!byOwner && added && label === 'building')
        evidence = { kind: 'start', action: start(item, 'build', null, 1) };

      if (!byOwner && added && label === 'needs-human') evidence = { kind: 'hand-over' };

      if (!byOwner && added && label === 'needs-info')
        evidence = { kind: 'done', action: start(item, 'build', null, 1), end: true };

      // The build swaps `ready` for `needs-info` when it stops with questions: that isn't a withdrawal.
      if (!byOwner && !added && label === 'ready' && !factoryLabeled('needs-info', at))
        evidence = { kind: 'withdraw' };

      happenings.push({
        at,
        what: `Ticket: \`${label ?? ''}\` ${added ? 'added' : 'removed'} by ${actor ?? 'someone'}`,
        evidence,
      });
    } else if (event.kind === 'renamed') {
      happenings.push({
        at,
        what: `Ticket: title edited by ${actor ?? 'someone'}`,
        evidence: byOwner ? { kind: 'owner' } : null,
      });
    } else if (event.kind === 'closed') {
      // Closed by what merged is the merge's doing; closed by hand is the Owner's.
      happenings.push({
        at,
        what: 'Ticket: closed',
        evidence: event.closer !== null ? null : { kind: 'owner' },
      });
    } else if (event.kind === 'reopened') {
      happenings.push({ at, what: 'Ticket: reopened', evidence: { kind: 'owner' } });
    }
  }

  for (const edit of item.ticket.edits) {
    happenings.push({
      at: edit.at,
      what: `Ticket: description edited by ${edit.editor ?? 'someone'}`,
      evidence: edit.editor === owner ? { kind: 'owner' } : null,
    });
  }

  for (const comment of item.dispatches) {
    happenings.push({ at: comment.at, what: 'Ticket: the dispatcher commented', evidence: null });
  }

  return happenings;
}

/** The pull request's events: opened, labels, pushes, checks, comments, mentions, merge. */
function pullRequestHappenings(item: Item, owner: string): Happening[] {
  const pr = item.pr;

  if (pr === null) return [];

  const happenings: Happening[] = [];

  happenings.push({
    at: pr.createdAt,
    what: `pull request #${pr.number} opened by ${pr.author ?? 'someone'}`,
    // The implementer opens the factory's pull requests as the end of its build.
    evidence: isHuman(pr.author)
      ? { kind: 'owner' }
      : item.ticket === null
        ? null
        : { kind: 'done', action: start(item, 'build', null, 1), end: true },
  });

  for (const event of pr.timeline) {
    const { at, actor, label } = event;

    if (event.kind === 'labeled' || event.kind === 'unlabeled') {
      const added = event.kind === 'labeled';
      let evidence: Evidence | null = actor === owner ? { kind: 'owner' } : null;

      if (actor !== owner && added && label === 'needs-human') evidence = { kind: 'hand-over' };

      happenings.push({
        at,
        what: `pull request: \`${label ?? ''}\` ${added ? 'added' : 'removed'} by ${actor ?? 'someone'}`,
        evidence,
      });
    } else if (event.kind === 'merged') {
      happenings.push({ at, what: 'pull request: merged', evidence: { kind: 'owner' } });
    } else if (event.kind === 'closed') {
      happenings.push({ at, what: 'pull request: closed', evidence: null });
    } else if (event.kind === 'reopened') {
      happenings.push({ at, what: 'pull request: reopened', evidence: { kind: 'owner' } });
    }
  }

  // Pushes, by when each commit was committed: GitHub doesn't say when a commit was pushed.
  for (const commit of item.commits) {
    happenings.push({
      at: commit.at,
      what: `push: ${short(commit.sha)} by ${commit.authors.map((login) => login ?? 'no login').join(', ')}`,
      // A factory commit: whose, the Executor comment that follows it says (below).
      evidence: commit.human
        ? { kind: 'owner' }
        : commit.dependabot
          ? null
          : { kind: 'done', action: null, end: false },
    });
  }

  for (const { sha, events } of readChecks(item.raw)) {
    for (const run of events) {
      if (run.completedAt === null) continue;

      happenings.push({
        at: run.completedAt,
        what: `check: ${run.name} ended ${run.conclusion ?? 'without a conclusion'} on ${short(sha)}`,
        evidence: null,
      });
    }
  }

  for (const comment of readComments(item.raw)) {
    const { at, updated, marker } = comment;

    if (comment.kind === 'review') {
      const head = headAt(item.commits, at)?.sha ?? null;

      happenings.push({
        at,
        what: `comment: ${marker}`,
        evidence: { kind: 'done', action: start(item, 'review', head, null), end: true },
      });

      if (updated !== at) {
        // The comment shows only its latest Review: its footer names the commit of that one.
        const reviewed =
          comment.commit === null
            ? (headAt(item.commits, updated)?.sha ?? null)
            : fullSha(item.commits, comment.commit);

        happenings.push({
          at: updated,
          what: `comment: ${marker} edited`,
          evidence: { kind: 'done', action: start(item, 'review', reviewed, null), end: true },
        });
      }

      continue;
    }

    const action = commentAction(item, comment);

    happenings.push({
      at,
      what: `comment: ${marker}`,
      evidence: action === null ? null : { kind: 'done', action, end: true },
    });
  }

  for (const at of readMentions(item.raw)) {
    happenings.push({ at, what: MENTIONED, evidence: { kind: 'owner' } });
  }

  return happenings;
}

/** The `factory` statuses that show a Review or a Rework starting or ending (ADR-0063). Not events. */
function statusHappenings(item: Item): Happening[] {
  const happenings: Happening[] = [];

  for (const { sha, events } of readStatuses(item.raw)) {
    for (const { at, meaning } of events) {
      let evidence: Evidence | null = null;

      if (meaning?.kind === 'review-started') {
        evidence = { kind: 'start', action: start(item, 'review', sha, null) };
      } else if (meaning?.kind === 'rework-started') {
        evidence = { kind: 'start', action: start(item, 'rework', sha, meaning.attempt) };
      } else if (meaning?.kind === 'minor-pass-started') {
        evidence = { kind: 'start', action: start(item, 'rework', sha, null, true) };
      } else if (meaning?.kind === 'review-ended') {
        // The end of the Minor pass (`minor-pass-ended`) is Rework's, not a Review's.
        evidence = { kind: 'done', action: start(item, 'review', sha, null), end: true };
      }

      if (evidence !== null) happenings.push({ at, what: null, evidence });
    }
  }

  return happenings;
}

/** Checks run again on the same commit, not skipped: the sweeper's rerun, unless the CI fixer's. */
function rerunHappenings(item: Item, fixerComments: readonly number[]): Happening[] {
  const happenings: Happening[] = [];

  for (const { sha, events } of readChecks(item.raw)) {
    const byName = new Map<string, number[]>();

    for (const run of events) {
      // A skipped run is a workflow some other event started, whose job didn't apply: a label
      // added several times in seconds starts Review that many times. Nothing reran it.
      if (run.startedAt === null || run.skipped) continue;

      byName.set(run.name, [...(byName.get(run.name) ?? []), run.startedAt]);
    }

    const reruns = [...byName]
      .flatMap(([name, starts]) =>
        starts
          .sort((a, b) => a - b)
          .slice(1)
          .map((at) => ({ name, at })),
      )
      .filter(
        ({ at }) => !fixerComments.some((comment) => Math.abs(comment - at) <= FIXER_RERUN_MS),
      )
      .sort((a, b) => a.at - b.at || a.name.localeCompare(b.name));

    let group: { at: number; names: Set<string> } | null = null;

    const flush = (): void => {
      if (group === null) return;

      happenings.push({
        at: group.at,
        what: null,
        evidence: { kind: 'rerun', head: sha, checks: [...group.names].sort() },
      });
    };

    for (const rerun of reruns) {
      if (group !== null && rerun.at - group.at <= RERUN_GROUP_MS) {
        group.names.add(rerun.name);
      } else {
        flush();
        group = { at: rerun.at, names: new Set([rerun.name]) };
      }
    }

    flush();
  }

  return happenings;
}

/** The deploys that included a merge, and the Blockers' closing: events the Ticket waits on. */
function deployHappenings(item: Item): Happening[] {
  const happenings: Happening[] = readDeployments(item.raw).map(({ commit, deploy, at }) => ({
    at,
    what: `deploy: ${short(deploy)} includes ${short(commit)}`,
    evidence: null,
  }));

  for (const blocker of readBlockers(item.raw)) {
    for (const event of blocker.timeline) {
      if (event.kind !== 'closed') continue;

      happenings.push({ at: event.at, what: `Blocker #${blocker.number}: closed`, evidence: null });
    }
  }

  return happenings;
}

interface NamedRuns {
  readonly runs: NamedRun[];
  readonly happenings: Happening[];
}

/** This Work item's named Executor runs, and the start each shows. */
function namedRuns(item: Item): NamedRuns {
  const runs: NamedRun[] = [];
  const happenings: Happening[] = [];
  const builds: number[] = [];

  for (const run of readRuns(item.raw)) {
    if (run.item !== item.raw.number) continue;

    const from = run.at;

    runs.push({ name: run.name, kind: run.kind, from, to: run.finishedAt ?? Infinity });

    const head = run.sha === null ? null : fullSha(item.commits, run.sha);
    let attempt: number | null = null;

    if (run.kind === 'build') {
      builds.push(from);
      attempt = builds.length;
    }

    happenings.push({
      at: from,
      what: null,
      evidence: { kind: 'start', action: start(item, run.kind, head, attempt) },
    });
  }

  return { runs, happenings };
}

/**
 * A `needs-human` the factory added just before an Executor's comment, with nothing between, is
 * that Executor's own (`attempt.sh` labels and then comments): part of its run, not a Hand-over of
 * its own. A factory commit belongs to the Executor whose comment comes next, or to the build before
 * the pull request.
 */
function attribute(item: Item, happenings: readonly Happening[]): void {
  const opened = item.pr?.createdAt ?? Infinity;

  happenings.forEach((happening, index) => {
    const evidence = happening.evidence;

    if (evidence === null) return;

    const later = happenings.slice(index + 1);
    const end = later.find((other) => other.evidence?.kind === 'done' && other.evidence.end);

    if (evidence.kind === 'hand-over' && end?.evidence?.kind === 'done') {
      const between = later.slice(0, later.indexOf(end)).some((other) => other.what !== null);

      if (!between && end.at - happening.at <= OWN_LABEL_MS) {
        happening.evidence = { kind: 'done', action: end.evidence.action, end: false };
      }
    }

    if (evidence.kind === 'done' && evidence.action === null) {
      if (happening.at <= opened && item.ticket !== null) {
        happening.evidence = { kind: 'done', action: start(item, 'build', null, 1), end: false };
      } else if (end?.evidence?.kind === 'done' && end.evidence.action !== null) {
        happening.evidence = { kind: 'done', action: end.evidence.action, end: false };
      }
    }
  });
}

/** An Executor's end this soon after its last, with no start between, is the same run's (a comment and its status). */
const REPEAT_MS = 10 * 60_000;

/** Drops the evidence of an end that repeats the one before it: one run, not a second. */
function dropRepeats(happenings: readonly Happening[]): void {
  const lastEnd = new Map<RunKind, number>();
  const started = new Set<RunKind>();

  for (const happening of happenings) {
    const evidence = happening.evidence;

    if (evidence?.kind === 'start') started.add(evidence.action.executor);

    if (evidence?.kind !== 'done' || evidence.action === null) continue;

    const executor = evidence.action.executor;

    if (!evidence.end) {
      started.add(executor);
      continue;
    }

    const previous = lastEnd.get(executor);

    if (!started.has(executor) && previous !== undefined && happening.at - previous <= REPEAT_MS) {
      happening.evidence = null;
      continue;
    }

    started.delete(executor);
    lastEnd.set(executor, happening.at);
  }
}

/** When an Executor ran, as far as its start and its end show: between them it was running. */
interface Span {
  readonly executor: RunKind;
  readonly from: number;
  readonly to: number;
}

function spans(happenings: readonly Happening[]): Span[] {
  const found: Span[] = [];
  const lastEnd = new Map<RunKind, number>();

  for (const happening of happenings) {
    const evidence = happening.evidence;

    if (evidence?.kind !== 'done' || !evidence.end || evidence.action === null) continue;

    const executor = evidence.action.executor;
    const after = lastEnd.get(executor) ?? -Infinity;

    const starts = happenings.filter(
      (other) =>
        other.at > after &&
        other.at <= happening.at &&
        other !== happening &&
        ((other.evidence?.kind === 'start' && other.evidence.action.executor === executor) ||
          (other.evidence?.kind === 'done' &&
            !other.evidence.end &&
            other.evidence.action?.executor === executor)),
    );

    const from = starts[0]?.at;

    if (from !== undefined) found.push({ executor, from, to: happening.at });

    lastEnd.set(executor, happening.at);
  }

  return found;
}

const NAMES: Readonly<Record<RunKind, string>> = {
  build: 'build',
  'ci-fix': 'CI fixer',
  review: 'reviewer',
  rework: 'Rework',
  conflict: 'conflict resolver',
  mention: 'mention',
  'batch-open': 'batch merger',
  'batch-merge': 'batch merger',
  'batch-update': 'batch merger',
  'batch-pr': 'batch merger',
};

/** The Tickets the dispatcher last said were in flight, by `when`. */
function queueAt(item: Item, when: number): readonly number[] {
  const latest = item.dispatches
    .filter((comment) => comment.inFlight !== null && comment.at <= when)
    .at(-1);

  return latest?.inFlight ?? [];
}

function describe(happening: Happening): string {
  return `${happening.what ?? 'the factory'} at ${iso(happening.at)}`;
}

/** What the factory did after `when`, from the happenings after it. */
function nextAfter(
  when: number,
  happenings: readonly Happening[],
  runs: readonly NamedRun[],
  running: readonly Span[],
): Next {
  const named = runs.find((run) => run.from <= when && when < run.to);

  if (named !== undefined) {
    return {
      action: { type: 'nothing' },
      evidence: `Its run ${named.name} was queued or running then, and decide sees it.`,
    };
  }

  const span = running.find((candidate) => candidate.from <= when && when < candidate.to);

  if (span !== undefined) {
    return {
      unknown: `The ${NAMES[span.executor]} was running then (from ${iso(span.from)} to ${iso(span.to)}), and no Executor run recorded shows it to decide.`,
    };
  }

  const later = happenings.filter((happening) => happening.at > when);
  const first = later.find((happening) => happening.evidence !== null);

  if (first === undefined || first.evidence === null) {
    return {
      action: { type: 'nothing' },
      evidence: 'Nothing the factory or the Owner did followed, by the time it was recorded.',
    };
  }

  const between = later.filter((happening) => happening.at < first.at && happening.what !== null);
  const evidence = first.evidence;

  if (evidence.kind === 'owner') {
    return {
      action: { type: 'nothing' },
      evidence: `The factory did nothing until the Owner acted: ${describe(first)}.`,
    };
  }

  if (evidence.kind === 'done') {
    if (evidence.action === null) {
      return { unknown: `A factory commit (${describe(first)}) no Executor's comment claims.` };
    }

    if (between[0] !== undefined) {
      return {
        unknown: `The ${NAMES[evidence.action.executor]}'s work (${describe(first)}) came after ${describe(between[0])}, and when it started isn't recorded.`,
      };
    }

    return { action: evidence.action, evidence: `Its work: ${describe(first)}.` };
  }

  if (between[0] !== undefined) {
    return {
      action: { type: 'nothing' },
      evidence: `The factory took no step before ${describe(between[0])}.`,
    };
  }

  if (evidence.kind === 'start') {
    return { action: evidence.action, evidence: `It started: ${describe(first)}.` };
  }

  if (evidence.kind === 'rerun') {
    return {
      action: { type: 'rerun', head: evidence.head, checks: evidence.checks },
      evidence: `Checks ran again on ${short(evidence.head)} at ${iso(first.at)}.`,
    };
  }

  const reason = describe(first);

  return evidence.kind === 'hand-over'
    ? { action: { type: 'hand-over', reason }, evidence: reason }
    : { action: { type: 'withdraw', reason }, evidence: reason };
}

/**
 * Every event in the Work item's life, oldest first, each with the step the factory took next.
 * Events at the same moment are one checkpoint.
 */
export function checkpoints(rawItem: RawWorkItem): Checkpoint[] {
  const item: Item = {
    raw: rawItem,
    ticket: readTicket(rawItem),
    pr: readPullRequest(rawItem),
    commits: readCommits(rawItem),
    dispatches: readDispatches(rawItem),
  };

  const owner = rawItem.owner;
  const life = [...ticketHappenings(item, owner), ...pullRequestHappenings(item, owner)];

  const fixerComments = life.flatMap((happening) =>
    happening.evidence?.kind === 'done' &&
    happening.evidence.end &&
    happening.evidence.action?.executor === 'ci-fix'
      ? [happening.at]
      : [],
  );

  const named = namedRuns(item);

  const happenings = [
    ...life,
    ...deployHappenings(item),
    ...statusHappenings(item),
    ...rerunHappenings(item, fixerComments),
    ...named.happenings,
  ]
    // Stable: at one moment, what's an event in its life first, in the order read.
    .map((happening, index) => ({ happening, index }))
    .sort((a, b) => a.happening.at - b.happening.at || a.index - b.index)
    .map(({ happening }) => happening);

  attribute(item, happenings);
  dropRepeats(happenings);

  const running = spans(happenings);
  const moments = new Map<number, string[]>();

  for (const happening of happenings) {
    if (happening.what === null) continue;

    moments.set(happening.at, [...(moments.get(happening.at) ?? []), happening.what]);
  }

  return [...moments].map(([at, events]) => ({
    at: iso(at),
    events,
    building: queueAt(item, at).filter((number) => number !== rawItem.number),
    // The mention Executor answers without a marker comment: only its named run shows it, and
    // another Executor's run after the mention isn't its answer.
    next:
      events.includes(MENTIONED) &&
      !named.runs.some((run) => run.kind === 'mention' && run.from >= at)
        ? {
            unknown:
              "The Owner's `@claude` is answered by a mention run, which leaves no comment the recorder can read, and no mention run is recorded after it.",
          }
        : nextAfter(at, happenings, named.runs, running),
  }));
}
