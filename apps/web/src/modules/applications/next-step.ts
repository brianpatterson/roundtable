// The Next step (GLOSSARY.md, roadmap Phase 4 step 10): the one thing to do now on an
// Application's page. `nextStep` decides which step it is from what the page has loaded and the
// time; the page (`NextStep.tsx`) decides only what each step shows. Rows are tried in order, and
// each needs only what it names, so a read that failed hides a step only when a row can't be
// decided without it.
import {
  dayOf,
  isInferredOutcome,
  type Application,
  type ApplicationDocument,
  type ApplicationStatus,
  type Round,
} from '@roundtable/contract';

/**
 * One read the page made, as the step sees it: its data, or that it's still loading, or failed. A
 * read that failed but still holds earlier data hasn't failed: it's `ready` with that data.
 */
export type Read<T> =
  | { readonly state: 'ready'; readonly data: T }
  | { readonly state: 'loading' }
  | { readonly state: 'failed'; readonly error: Error };

/** A TanStack query's result as a `Read`: its data whenever it has some. */
export function readOf<T>(query: {
  readonly data: T | undefined;
  readonly error: Error | null;
}): Read<T> {
  if (query.data !== undefined) return { state: 'ready', data: query.data };

  return query.error ? { state: 'failed', error: query.error } : { state: 'loading' };
}

/**
 * The quieter actions a step offers beside its main one, in the order they show. Submit's Tailor
 * with Claude is `askClaudeAgain` once the resume has a Fork, `tailorWithClaude` before: the same
 * action, worded for each.
 */
export type QuietAction =
  | 'askClaudeAgain'
  | 'tailorWithClaude'
  | 'pasteDescription'
  | 'tailorYourself'
  | 'submitWithoutTailoring'
  | 'alreadyApplied'
  | 'gotOffer'
  | 'rejected'
  | 'decline';

/** Which step it is; each carries what its main action needs, and its quieter actions. */
export type Step = { readonly quiet: readonly QuietAction[] } & (
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly error: Error }
  | { readonly kind: 'pickPersona' }
  | { readonly kind: 'writeResume'; readonly personaId: string }
  | { readonly kind: 'review' }
  | { readonly kind: 'submit' }
  | { readonly kind: 'connectClaude' }
  | { readonly kind: 'addJobLink' }
  | { readonly kind: 'tailor' }
  | { readonly kind: 'rate'; readonly round: Round; readonly upcoming: Round | undefined }
  | { readonly kind: 'prepare'; readonly round: Round }
  | { readonly kind: 'addRound' }
  | { readonly kind: 'offer' }
);

/** What the page has loaded, and the time, as `nextStep` reads them. */
export interface StepInput {
  readonly application: Pick<Application, 'status' | 'personaId' | 'jobUrl'>;
  /**
   * What the Application sends (`listDocuments`). A list from before a change of its status or
   * Persona is `loading`: the page says so.
   */
  readonly documents: Read<readonly ApplicationDocument[]>;
  readonly connectedApps: Read<readonly unknown[]>;
  readonly jobDescription: Read<{ readonly text: string | null }>;
  /** Its Rounds, in Round order. */
  readonly rounds: Read<readonly Round[]>;
  /** Whether the user chose Submit without tailoring on this page, for this Application. */
  readonly skipTailoring: boolean;
  readonly now: Date;
  readonly timeZone: string;
}

const MS_PER_MINUTE = 60_000;

/** `2026-12-01` → `2026-12-02`, by the calendar. */
const nextDay = (date: string) => {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number);

  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
};

/**
 * Whether a Round is finished (GLOSSARY.md) at `now`: once its end has passed (its start, without
 * a duration), or a take-home once the day after its due day has begun in `timeZone`. One not
 * scheduled yet never is.
 */
export function isFinished(
  round: Pick<Round, 'startsAt' | 'durationMinutes' | 'dueOn'>,
  now: Date,
  timeZone: string,
) {
  if (round.startsAt) {
    const end = round.startsAt.getTime() + (round.durationMinutes ?? 0) * MS_PER_MINUTE;

    return end < now.getTime();
  }

  return round.dueOn !== null && dayOf(now, timeZone) >= nextDay(round.dueOn);
}

/** Whether a Round has a Self-rating: a score or a note, as its own Rate button reads it. */
const isRated = (round: Pick<Round, 'selfRating' | 'ratingNote'>) =>
  round.selfRating !== null || round.ratingNote !== null;

/** The last Round, in Round order, that's finished at `now`: the only one a step asks about. */
const lastFinished = (rounds: readonly Round[], now: Date, timeZone: string) =>
  rounds.filter((round) => isFinished(round, now, timeZone)).at(-1);

/** The Round still to come: the first that isn't finished and whose Outcome is pending. */
const stillToCome = (rounds: readonly Round[], now: Date, timeZone: string) =>
  rounds.find((round) => !isFinished(round, now, timeZone) && round.outcome === 'pending');

/**
 * Whether the user likely has something to do in `round` now, so the list shows it open: the Round
 * still to come, which they prepare for, and the last finished one until it has both an Outcome
 * and a Self-rating. So is the next dated Round when its Outcome is only inferred: adding a later
 * Round passes it before it has happened (ADR-0061). None of an Application that ended.
 */
export function isCurrentRound(
  round: Round,
  rounds: readonly Round[],
  status: ApplicationStatus,
  now: Date,
  timeZone: string,
) {
  if (status === 'accepted' || status === 'rejected' || status === 'withdrawn') return false;

  if (round === stillToCome(rounds, now, timeZone)) return true;

  const nextDated = rounds.find(
    (each) => (each.startsAt ?? each.dueOn) !== null && !isFinished(each, now, timeZone),
  );

  if (round === nextDated && isInferredOutcome(round)) return true;

  return (
    round === lastFinished(rounds, now, timeZone) &&
    (round.outcome === 'pending' || !isRated(round))
  );
}

/** A row's answer: it applies (with its step), it doesn't, or it needs a read it hasn't got. */
type Answer = Step | 'no' | { readonly waitingFor: Read<unknown> };

interface Row {
  /** Everything the row's step offers, main action included, for a step that can't be decided. */
  readonly offers: readonly QuietAction[];
  readonly answer: () => Answer;
}

/** The answer of a row that needs `read`, from its data once it's there. */
const needs = <T>(read: Read<T>, decide: (data: T) => Step | 'no'): Answer =>
  read.state === 'ready' ? decide(read.data) : { waitingFor: read };

const QUIET_ORDER: readonly QuietAction[] = [
  'askClaudeAgain',
  'tailorWithClaude',
  'pasteDescription',
  'tailorYourself',
  'submitWithoutTailoring',
  'alreadyApplied',
  'gotOffer',
  'rejected',
  'decline',
];

/**
 * The first row that applies. When one can't be decided, the step is that read's loading or
 * failure, with the quieter actions the undecided row and every row after it, up to the first that
 * surely applies, all offer.
 */
function firstOf(rows: readonly Row[]): Step {
  for (const [i, row] of rows.entries()) {
    const answer = row.answer();

    if (answer === 'no') continue;

    if (!('waitingFor' in answer)) return answer;

    const possible = [row];

    for (const later of rows.slice(i + 1)) {
      const laterAnswer = later.answer();

      if (laterAnswer === 'no') continue;

      possible.push(later);

      if (!('waitingFor' in laterAnswer)) break;
    }

    const quiet = QUIET_ORDER.filter((action) =>
      possible.every((each) => each.offers.includes(action)),
    );

    const read = answer.waitingFor;

    return read.state === 'failed'
      ? { kind: 'failed', error: read.error, quiet }
      : { kind: 'loading', quiet };
  }

  // Stryker disable next-line ObjectLiteral: every list of rows ends with one that always applies
  return { kind: 'loading', quiet: [] };
}

/** A saved Application's rows: from picking a Persona to sending it. */
function savedRows(input: StepInput): Row[] {
  const { application, documents } = input;
  const personaId = application.personaId;

  const resumeOf = (list: readonly ApplicationDocument[]) =>
    list.find((document) => document.kind === 'resume');

  const forkOf = (list: readonly ApplicationDocument[]) => {
    const resume = resumeOf(list);

    return resume?.source === 'fork' ? resume.fork : undefined;
  };

  return [
    {
      offers: ['alreadyApplied'],
      answer: () =>
        personaId === null ? { kind: 'pickPersona', quiet: ['alreadyApplied'] } : 'no',
    },
    {
      offers: ['alreadyApplied'],
      answer: () =>
        needs(documents, (list) =>
          personaId !== null && resumeOf(list)?.source === 'none'
            ? { kind: 'writeResume', personaId, quiet: ['alreadyApplied'] }
            : 'no',
        ),
    },
    {
      offers: ['alreadyApplied'],
      answer: () =>
        needs(documents, (list) =>
          (forkOf(list)?.pendingSuggestions ?? 0) > 0
            ? { kind: 'review', quiet: ['alreadyApplied'] }
            : 'no',
        ),
    },
    {
      offers: ['askClaudeAgain', 'tailorWithClaude', 'tailorYourself', 'alreadyApplied'],
      answer: () => {
        // Tailor with Claude only with a Connected app; a read of them that failed, or is still
        // loading, never holds Submit back: it's left out until there's one.
        const connected =
          input.connectedApps.state === 'ready' && input.connectedApps.data.length > 0;

        const submit = (hasFork: boolean): Step => ({
          kind: 'submit',
          quiet: hasFork
            ? [...(connected ? (['askClaudeAgain'] as const) : []), 'alreadyApplied']
            : [
                ...(connected ? (['tailorWithClaude'] as const) : []),
                'tailorYourself',
                'alreadyApplied',
              ],
        });

        return needs(documents, (list) => {
          const hasFork = forkOf(list) !== undefined;

          return hasFork || input.skipTailoring ? submit(hasFork) : 'no';
        });
      },
    },
    {
      offers: ['tailorYourself', 'submitWithoutTailoring', 'alreadyApplied'],
      answer: () =>
        needs(input.connectedApps, (apps) =>
          apps.length === 0
            ? {
                kind: 'connectClaude',
                quiet: ['tailorYourself', 'submitWithoutTailoring', 'alreadyApplied'],
              }
            : 'no',
        ),
    },
    {
      offers: ['pasteDescription', 'tailorYourself', 'submitWithoutTailoring', 'alreadyApplied'],
      answer: () =>
        application.jobUrl === null
          ? needs(input.jobDescription, ({ text }) =>
              text === null
                ? {
                    kind: 'addJobLink',
                    quiet: [
                      'pasteDescription',
                      'tailorYourself',
                      'submitWithoutTailoring',
                      'alreadyApplied',
                    ],
                  }
                : 'no',
            )
          : 'no',
    },
    {
      // Its main action is Tailor with Claude.
      offers: ['tailorYourself', 'submitWithoutTailoring', 'alreadyApplied'],
      answer: () => ({
        kind: 'tailor',
        quiet: ['tailorYourself', 'submitWithoutTailoring', 'alreadyApplied'],
      }),
    },
  ];
}

/** An applied or interviewing Application's rows: rate, prepare, or add a Round. */
function interviewingRows({ rounds, now, timeZone }: StepInput): Row[] {
  const quiet: QuietAction[] = ['gotOffer', 'rejected'];

  const toRate = (list: readonly Round[]) => {
    const finished = lastFinished(list, now, timeZone);

    return finished && !isRated(finished) ? finished : undefined;
  };

  const upcoming = (list: readonly Round[]) => stillToCome(list, now, timeZone);

  return [
    {
      offers: quiet,
      answer: () =>
        needs(rounds, (list) => {
          const round = toRate(list);

          return round ? { kind: 'rate', round, upcoming: upcoming(list), quiet } : 'no';
        }),
    },
    {
      offers: quiet,
      answer: () =>
        needs(rounds, (list) => {
          const round = upcoming(list);

          return round ? { kind: 'prepare', round, quiet } : 'no';
        }),
    },
    { offers: quiet, answer: () => ({ kind: 'addRound', quiet }) },
  ];
}

/**
 * The Next step for what the page has loaded at `now`, or null where none shows: an accepted,
 * rejected or withdrawn Application. A cover letter is never the Next step.
 */
export function nextStep(input: StepInput): Step | null {
  switch (input.application.status) {
    case 'saved':
      return firstOf(savedRows(input));
    case 'applied':
    case 'interviewing':
      return firstOf(interviewingRows(input));
    case 'offer':
      return { kind: 'offer', quiet: ['decline'] };
    case 'accepted':
    case 'rejected':
    case 'withdrawn':
      return null;
  }
}

/**
 * A step's identity: the same step, for the same Round, has the same key. The page moves focus to
 * its heading when an action changes it.
 */
export const stepKey = (step: Step | null) => {
  if (step === null) return 'none';

  return step.kind === 'rate' || step.kind === 'prepare'
    ? `${step.kind}:${step.round.id}`
    : step.kind;
};
