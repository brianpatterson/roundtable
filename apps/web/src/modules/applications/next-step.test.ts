import { describe, expect, it } from 'vitest';
import type { ApplicationDocument, Round } from '@roundtable/contract';
import { documentsList } from './documents-list';
import { isFinished, nextStep, readOf, stepKey, type Read, type StepInput } from './next-step';

// Each row of the roadmap's table ("The Next step (04)", Phase 4 step 10) is a test here.

const NOW = new Date('2026-12-10T15:00:00Z');
const TZ = 'UTC';

const ready = <T>(data: T): Read<T> => ({ state: 'ready', data });
const loading: Read<never> = { state: 'loading' };
const failed: Read<never> = { state: 'failed', error: new Error('It broke') };

/** The Documents list of `documents`, read. */
const list = (documents: readonly ApplicationDocument[]) => ready(documentsList(documents));

const draft: ApplicationDocument = {
  kind: 'resume',
  source: 'draft',
  personaId: 'p1',
  versionNumber: 1,
  unchanged: false,
};

const fork = (pendingSuggestions = 0): ApplicationDocument => ({
  kind: 'resume',
  source: 'fork',
  fork: {
    id: 'f1',
    versionId: 'v1',
    versionNumber: 1,
    sentAt: null,
    updatedAt: NOW,
    pendingSuggestions,
  },
});

const none: ApplicationDocument = { kind: 'resume', source: 'none' };

const coverLetterFork: ApplicationDocument = {
  kind: 'cover-letter',
  source: 'fork',
  fork: {
    id: 'f2',
    versionId: 'v2',
    versionNumber: 1,
    sentAt: null,
    updatedAt: NOW,
    pendingSuggestions: 3,
  },
};

const saved = (overrides: Partial<StepInput> = {}): StepInput => ({
  application: { status: 'saved', personaId: 'p1', jobUrl: 'https://jobs.example.com/1' },
  documents: list([draft]),
  connectedApps: ready([{ id: 'app' }]),
  jobDescription: ready({ text: null }),
  rounds: ready([]),
  skipTailoring: false,
  now: NOW,
  timeZone: TZ,
  ...overrides,
});

let roundCount = 0;

const round = (fields: Partial<Round> = {}): Round => {
  roundCount += 1;

  return {
    id: `r${roundCount}`,
    applicationId: 'a1',
    interviewType: 'coding',
    tags: [],
    startsAt: null,
    durationMinutes: null,
    dueOn: null,
    selfRating: null,
    ratingNote: null,
    outcome: 'pending',
    outcomeSetByUser: false,
    prepTasks: [],
    prepNotes: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...fields,
  };
};

const past = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000);

const interviewing = (rounds: Read<readonly Round[]>): StepInput =>
  saved({
    application: { status: 'interviewing', personaId: 'p1', jobUrl: null },
    rounds,
  });

describe('nextStep for a saved Application', () => {
  it('asks for a Persona when it has none', () => {
    expect(
      nextStep(saved({ application: { status: 'saved', personaId: null, jobUrl: null } })),
    ).toEqual({ kind: 'pickPersona', quiet: ['alreadyApplied'] });
  });

  it('asks for the resume when the Documents list has none', () => {
    expect(nextStep(saved({ documents: list([none]) }))).toEqual({
      kind: 'writeResume',
      personaId: 'p1',
      quiet: ['alreadyApplied'],
    });
  });

  it('asks to review the resume Fork’s pending Suggestions', () => {
    expect(nextStep(saved({ documents: list([fork(2)]) }))).toEqual({
      kind: 'review',
      quiet: ['alreadyApplied'],
    });
  });

  it('is Submit with a Fork, with Ask Claude again and without Tailor it yourself', () => {
    expect(nextStep(saved({ documents: list([fork()]) }))).toEqual({
      kind: 'submit',
      quiet: ['askClaudeAgain', 'alreadyApplied'],
    });
  });

  it('is Submit once the user chose Submit without tailoring, with Tailor it yourself', () => {
    expect(nextStep(saved({ skipTailoring: true, connectedApps: ready([]) }))).toEqual({
      kind: 'submit',
      quiet: ['tailorYourself', 'alreadyApplied'],
    });
  });

  it('offers Tailor with Claude from Submit without a Fork, with a Connected app', () => {
    expect(nextStep(saved({ skipTailoring: true }))).toEqual({
      kind: 'submit',
      quiet: ['tailorWithClaude', 'tailorYourself', 'alreadyApplied'],
    });
  });

  it.each([
    ['none', ready([])],
    ['loading', loading],
    ['failed', failed],
  ])('offers no Claude from Submit when the Connected apps are %s', (_, connectedApps) => {
    expect(nextStep(saved({ connectedApps, documents: list([fork()]) }))).toEqual({
      kind: 'submit',
      quiet: ['alreadyApplied'],
    });
  });

  it('asks to connect Claude without a Connected app', () => {
    expect(nextStep(saved({ connectedApps: ready([]) }))).toEqual({
      kind: 'connectClaude',
      quiet: ['tailorYourself', 'submitWithoutTailoring', 'alreadyApplied'],
    });
  });

  it('asks for the job link with neither a link nor a Job description', () => {
    expect(
      nextStep(saved({ application: { status: 'saved', personaId: 'p1', jobUrl: null } })),
    ).toEqual({
      kind: 'addJobLink',
      quiet: ['pasteDescription', 'tailorYourself', 'submitWithoutTailoring', 'alreadyApplied'],
    });
  });

  it('is Tailor with Claude otherwise: with a link, or with a Job description', () => {
    const tailor = {
      kind: 'tailor',
      quiet: ['tailorYourself', 'submitWithoutTailoring', 'alreadyApplied'],
    };

    expect(nextStep(saved())).toEqual(tailor);
    expect(
      nextStep(
        saved({
          application: { status: 'saved', personaId: 'p1', jobUrl: null },
          jobDescription: ready({ text: 'We want you' }),
        }),
      ),
    ).toEqual(tailor);
  });

  it('never makes a cover letter the step', () => {
    expect(nextStep(saved({ documents: list([draft, coverLetterFork]) }))).toMatchObject({
      kind: 'tailor',
    });
  });
});

describe('nextStep while a read can’t decide a row', () => {
  it('is Loading… while the Documents load, with I already applied', () => {
    expect(nextStep(saved({ documents: loading }))).toEqual({
      kind: 'loading',
      quiet: ['alreadyApplied'],
    });
  });

  it('is the error when the Documents failed', () => {
    expect(nextStep(saved({ documents: failed }))).toEqual({
      kind: 'failed',
      error: new Error('It broke'),
      quiet: ['alreadyApplied'],
    });
  });

  it('keeps Tailor it yourself and Submit without tailoring when the Connected apps failed', () => {
    expect(nextStep(saved({ connectedApps: failed }))).toEqual({
      kind: 'failed',
      error: new Error('It broke'),
      quiet: ['tailorYourself', 'submitWithoutTailoring', 'alreadyApplied'],
    });
  });

  it('keeps them when the Job description is loading', () => {
    expect(
      nextStep(
        saved({
          application: { status: 'saved', personaId: 'p1', jobUrl: null },
          jobDescription: loading,
        }),
      ),
    ).toEqual({
      kind: 'loading',
      quiet: ['tailorYourself', 'submitWithoutTailoring', 'alreadyApplied'],
    });
  });

  it('is still Submit when the Connected apps failed and the resume has a Fork', () => {
    expect(nextStep(saved({ connectedApps: failed, documents: list([fork()]) }))).toMatchObject({
      kind: 'submit',
    });
  });

  it('needs no Job description with a job link', () => {
    expect(nextStep(saved({ jobDescription: failed }))).toMatchObject({ kind: 'tailor' });
  });

  it('needs nothing loaded to ask for a Persona', () => {
    expect(
      nextStep(
        saved({
          application: { status: 'saved', personaId: null, jobUrl: null },
          documents: loading,
          connectedApps: failed,
        }),
      ),
    ).toMatchObject({ kind: 'pickPersona' });
  });

  it('is Loading… while the Rounds load, with the offer and the rejection', () => {
    expect(nextStep(interviewing(loading))).toEqual({
      kind: 'loading',
      quiet: ['gotOffer', 'rejected'],
    });
  });
});

describe('nextStep for an applied or interviewing Application', () => {
  it('rates the latest finished Round with no Self-rating, however long ago', () => {
    const old = round({ startsAt: past(24 * 400) });

    expect(nextStep(interviewing(ready([old])))).toEqual({
      kind: 'rate',
      round: old,
      upcoming: undefined,
      quiet: ['gotOffer', 'rejected'],
    });
  });

  it('asks only about the latest finished Round: an older unrated one is rated in the list', () => {
    const older = round({ startsAt: past(48) });
    const latest = round({ startsAt: past(24), selfRating: 4 });

    expect(nextStep(interviewing(ready([older, latest])))).toMatchObject({ kind: 'addRound' });
  });

  it('counts a note alone as a Self-rating', () => {
    const noted = round({ startsAt: past(2), ratingNote: 'Ran out of time' });

    expect(nextStep(interviewing(ready([noted])))).toMatchObject({ kind: 'addRound' });
  });

  it('prepares for the first Round still to come whose Outcome is pending', () => {
    const passed = round({ startsAt: new Date(NOW.getTime() + 3_600_000), outcome: 'passed' });
    const next = round({ startsAt: new Date(NOW.getTime() + 7_200_000) });
    const later = round({});

    expect(nextStep(interviewing(ready([passed, next, later])))).toEqual({
      kind: 'prepare',
      round: next,
      quiet: ['gotOffer', 'rejected'],
    });
  });

  it('rates first, naming the Round still to come', () => {
    const done = round({ startsAt: past(3), durationMinutes: 60 });
    const next = round({ dueOn: '2026-12-12' });

    expect(nextStep(interviewing(ready([done, next])))).toEqual({
      kind: 'rate',
      round: done,
      upcoming: next,
      quiet: ['gotOffer', 'rejected'],
    });
  });

  it('adds a Round otherwise', () => {
    expect(nextStep(interviewing(ready([])))).toEqual({
      kind: 'addRound',
      quiet: ['gotOffer', 'rejected'],
    });
    expect(
      nextStep({
        ...interviewing(ready([])),
        application: { status: 'applied', personaId: null, jobUrl: null },
      }),
    ).toMatchObject({ kind: 'addRound' });
  });

  it('moves on as time passes: a Round once finished is rated', () => {
    const soon = round({ startsAt: new Date(NOW.getTime() + 30 * 60_000), durationMinutes: 30 });
    const input = interviewing(ready([soon]));

    expect(nextStep(input)).toMatchObject({ kind: 'prepare' });
    expect(nextStep({ ...input, now: new Date(NOW.getTime() + 61 * 60_000) })).toMatchObject({
      kind: 'rate',
    });
  });
});

describe('nextStep for an offer, and a closed Application', () => {
  it('is Accept, with Decline', () => {
    expect(
      nextStep(saved({ application: { status: 'offer', personaId: null, jobUrl: null } })),
    ).toEqual({ kind: 'offer', quiet: ['decline'] });
  });

  it.each(['accepted', 'rejected', 'withdrawn'] as const)('is none when %s', (status) => {
    expect(nextStep(saved({ application: { status, personaId: null, jobUrl: null } }))).toBeNull();
  });
});

describe('isFinished', () => {
  it('is finished once its end has passed, its start without a duration', () => {
    expect(isFinished(round({ startsAt: past(1), durationMinutes: 30 }), NOW, TZ)).toBe(true);
    expect(isFinished(round({ startsAt: past(1), durationMinutes: 90 }), NOW, TZ)).toBe(false);
    expect(isFinished(round({ startsAt: past(0.01) }), NOW, TZ)).toBe(true);
    expect(isFinished(round({ startsAt: NOW }), NOW, TZ)).toBe(false);
  });

  it('is finished the day after a take-home’s due day, in the user’s time zone', () => {
    expect(isFinished(round({ dueOn: '2026-12-09' }), NOW, TZ)).toBe(true);
    expect(isFinished(round({ dueOn: '2026-12-10' }), NOW, TZ)).toBe(false);
    // 15:00 UTC on the 10th is 00:00 on the 11th in Tokyo (+09:00).
    expect(isFinished(round({ dueOn: '2026-12-10' }), NOW, 'Asia/Tokyo')).toBe(true);
    expect(isFinished(round({ dueOn: '2026-12-31' }), new Date('2027-01-01T00:00Z'), TZ)).toBe(
      true,
    );
  });

  it('never is when it isn’t scheduled', () => {
    expect(isFinished(round(), NOW, TZ)).toBe(false);
  });
});

describe('readOf', () => {
  it('is ready with data, even after a failed refresh', () => {
    expect(readOf({ data: [1], error: new Error('later') })).toEqual(ready([1]));
  });

  it('is failed without data, and loading otherwise', () => {
    expect(readOf({ data: undefined, error: new Error('It broke') })).toEqual(failed);
    expect(readOf({ data: undefined, error: null })).toEqual(loading);
  });
});

describe('stepKey', () => {
  it('names a Round’s step by the Round', () => {
    const one = round();

    expect(stepKey({ kind: 'prepare', round: one, quiet: [] })).toBe(`prepare:${one.id}`);
    expect(stepKey({ kind: 'tailor', quiet: [] })).toBe('tailor');
    expect(stepKey(null)).toBe('none');
  });
});
