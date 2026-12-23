// What `gather` returns for one Work item: GitHub's answers, trimmed to the fields `observe` reads
// (tools/conductor/README.md lists them), and nothing parsed yet. A history fixture is one of these
// saved as JSON, so `observe` reads every part as untrusted.

import type { Json, Read } from './json.ts';

/**
 * The commit a closed event's `closer` put on `main`: a merged pull request's merge commit, or the
 * commit itself. `null` for a pull request closed without merging. `gather` compares these with
 * the deploys and `observe` looks them up, so both read the closer here.
 */
export function closerCommit(closer: Read): string | null {
  if (closer.field('__typename').text() !== 'PullRequest') return closer.field('oid').text();

  return closer.field('merged').boolean() ? closer.field('mergeCommit').field('oid').text() : null;
}

/**
 * Whether a workflow run can be an Executor run: started by `workflow_dispatch`, which only a
 * collaborator can do. A pull request's CI runs carry its title, which anyone can make look like an
 * Executor run's name.
 */
export const isExecutorRun = (run: Read): boolean =>
  run.field('event').optionalText() === 'workflow_dispatch';

/** The Work items, as `gather` lists them before reading each one. */
export interface WorkItemRef {
  /** The Ticket's number, or the pull request's when there's no Ticket. */
  readonly number: number;
  readonly ticket: number | null;
  readonly pullRequest: number | null;
  /**
   * Set for a Ticket listed because a merged pull request closed it, until its merge is Deployed:
   * whether it's labeled `building`, which keeps it listed once Deployed until `act` takes it off.
   * `null` for an open Work item, and for one recorded as a history fixture.
   */
  readonly merged: { readonly building: boolean } | null;
  /**
   * The Batch (ADR-0082): on a Ticket whose parent issue is a Spec, its Spec and the head of
   * `batch/<spec>` (`null` while that doesn't exist); on a Batch's own Work item, which has no
   * Ticket and is numbered as its Spec, the same. Absent otherwise.
   */
  readonly batch?: { readonly spec: number; readonly branch: string | null };
}

export interface RawWorkItem {
  readonly number: number;
  /** The repository owner's login: the Owner, whose labels count as Approval. */
  readonly owner: string;
  /**
   * The Ticket, or `null`: `{number, createdAt, author: {login}, subIssues, timeline: [...],
   * edits: [...], comments: [...]}`, where `subIssues` is how many it has (absent from fixtures
   * recorded before it was read), the timeline holds its labeled, unlabeled, renamed, closed and reopened
   * events, edits its description's `userContentEdits`, and comments the dispatcher's
   * (`<!-- factory-dispatch -->`) as `{user, created_at, body}`, cut to the marker and one line.
   */
  readonly ticket: Json;
  /** The Ticket's Blockers: `[{number, createdAt, timeline: [...]}]`, the same events. */
  readonly blockers: Json;
  /**
   * The pull request, or `null`: `{number, createdAt, author, mergeable, mergeCommit, commits,
   * timeline}`, with its commits' authors and its labeled, unlabeled, closed, reopened and merged
   * events.
   */
  readonly pullRequest: Json;
  /** Check runs per commit: `[{sha, checkRuns: [{name, status, conclusion, started_at, completed_at}]}]`. */
  readonly checks: Json;
  /** Commit statuses per commit: `[{sha, statuses: [{context, state, description, created_at}]}]`. */
  readonly statuses: Json;
  /** The factory's marker comments on the pull request: `[{user, created_at, updated_at, body}]`. */
  readonly comments: Json;
  /**
   * The Owner's comments on the pull request that mention `@claude`: `[{user, created_at}]`,
   * without their text.
   */
  readonly mentions: Json;
  /** The latest commits of `main`: `[{sha, committed_at}]`. */
  readonly main: Json;
  /** Successful deploys: `[{head_sha, updated_at}]`. */
  readonly deploys: Json;
  /**
   * CI's latest runs on pushes to `main`: `[{head_sha, status, conclusion, created_at, updated_at}]`.
   * Absent from fixtures recorded before it was read, which `observe` reads as unknown.
   */
  readonly mainCi?: Json;
  /** Whether a deploy includes a commit: `[{commit, deploy, status}]`, GitHub's compare status. */
  readonly inclusions: Json;
  /**
   * Executor runs, every Work item's, started by `workflow_dispatch`:
   * `[{display_title, event, status, created_at, run_started_at, updated_at}]`.
   */
  readonly runs: Json;
  /**
   * The Batch, as GitHub shows it now (ADR-0082), or absent outside one (and in every history
   * fixture so far): `{kind, spec, branch}`, where `kind` is `ticket` for a Ticket in the Batch and
   * `batch` for the Batch's own Work item, and `branch` is `{sha, compare}` (GitHub's compare status
   * of `main`'s head with the branch's) or `null`. A Batch's adds `issue`, its Spec as the Ticket
   * is read (number, createdAt, author, timeline), and `subIssues`, its Tickets as
   * `[{number, state, labels: [name]}]`, and `comments`, the workflow's own on the Spec as
   * `[{user, created_at, body}]`, each body cut to the marker that opens it, or empty.
   */
  readonly batch?: Json;
  /**
   * The `factory-stopped` issues (ADR-0093), open and closed: `[{number, created_at, closed_at}]`.
   * Absent from fixtures recorded before they were read, which `observe` reads as none.
   */
  readonly stops?: Json;
}

/**
 * An open Work item as `gather` reads it for `run` and `why`: the raw answers `observe` reads, and
 * the `surface` `act` reads before it writes, as GitHub shows it now. A history fixture never holds
 * the surface: `observe` doesn't read it, and the recorder doesn't gather it.
 */
export interface OpenWorkItem extends RawWorkItem {
  /**
   * `{target, stateComment, said, checkRuns, runs}`: the issue or pull request `act` comments on
   * (the Ticket, or the pull request without one); the workflow's `<!-- factory-state -->` comment
   * on it as `{id, body}`, or `null`; the body of the workflow's latest `<!-- factory-conductor -->`
   * comment on it, or `null`; the head's check runs as `{name, started_at, run}`, where `run` is the
   * Actions run that made it, or `null`; and this Work item's finished Executor runs as
   * `{display_title, id, conclusion, created_at}`.
   */
  readonly surface: Json;
}

export type GatheredOpenWorkItem = OpenWorkItem | UnreadableWorkItem;

/** A Work item GitHub failed or refused to answer about, and why. */
export interface UnreadableWorkItem {
  readonly number: number;
  readonly unreadable: string;
}

export type GatheredWorkItem = RawWorkItem | UnreadableWorkItem;
