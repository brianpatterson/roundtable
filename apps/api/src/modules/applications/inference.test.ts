import { describe, expect, it } from 'vitest';
import { failedByRejection, passedByNewRound, type InferenceRound } from './inference.js';

// The pure inference rules, with no database: the Round lifecycle's HTTP tests in rounds.test.ts
// keep one case per behaviour, and the day and order rules are pinned here.

/** A Round named `id`, pending and not set by the user unless `outcome` says otherwise. */
const round = (
  id: string,
  schedule: { startsAt?: string; durationMinutes?: number; dueOn?: string } = {},
  outcome: Partial<Pick<InferenceRound, 'outcome' | 'outcomeSetByUser'>> = {},
): InferenceRound => ({
  id,
  startsAt: schedule.startsAt === undefined ? null : new Date(schedule.startsAt),
  durationMinutes: schedule.durationMinutes ?? null,
  dueOn: schedule.dueOn ?? null,
  outcome: 'pending',
  outcomeSetByUser: false,
  ...outcome,
});

// Noon on 30 November, then 10:00, a take-home and 20:00 on 1 December, in New York. The evening
// Round is already 2 December in UTC.
const newYorkDay = [
  round('dayBefore', { startsAt: '2026-11-30T17:00:00Z' }),
  round('morning', { startsAt: '2026-12-01T15:00:00Z' }),
  round('takeHome', { dueOn: '2026-12-01' }),
  round('evening', { startsAt: '2026-12-02T01:00:00Z' }),
];

// 19:00 on 1 December, then 01:00 and 19:00 on 2 December, in Tokyo. The 01:00 Round is still
// 1 December in UTC.
const tokyoDay = [
  round('evening', { startsAt: '2026-12-01T10:00:00Z' }),
  round('night', { startsAt: '2026-12-01T16:00:00Z' }),
  round('nextEvening', { startsAt: '2026-12-02T10:00:00Z' }),
];

describe('the Rounds a rejection fails', () => {
  it.each<{
    name: string;
    rounds: InferenceRound[];
    timeZone: string;
    failed: string[];
  }>([
    { name: 'none, without Rounds', rounds: [], timeZone: 'UTC', failed: [] },
    {
      name: 'the latest, leaving the earlier ones',
      rounds: [
        round('later', { startsAt: '2026-12-03T17:00:00Z' }),
        round('earlier', { startsAt: '2026-12-01T17:00:00Z' }),
      ],
      timeZone: 'UTC',
      failed: ['later'],
    },
    {
      name: 'every one on the latest day, west of UTC',
      rounds: newYorkDay,
      timeZone: 'America/New_York',
      // In Round order: a take-home from the start of its due day.
      failed: ['takeHome', 'morning', 'evening'],
    },
    {
      name: 'only the one on UTC’s latest day, for the same Rounds in UTC',
      rounds: newYorkDay,
      timeZone: 'UTC',
      failed: ['evening'],
    },
    {
      name: 'every one on the latest day, east of UTC',
      rounds: tokyoDay,
      timeZone: 'Asia/Tokyo',
      failed: ['night', 'nextEvening'],
    },
    {
      name: 'only the one on UTC’s latest day, for the same Rounds in UTC',
      rounds: tokyoDay,
      timeZone: 'UTC',
      failed: ['nextEvening'],
    },
    {
      name: 'a take-home due on the latest day, by its date in any time zone',
      rounds: [
        round('takeHome', { dueOn: '2026-12-02' }),
        round('night', { startsAt: '2026-12-01T16:00:00Z' }),
      ],
      timeZone: 'Asia/Tokyo',
      failed: ['takeHome', 'night'],
    },
    {
      name: 'only the last added of the unscheduled ones, which come after the dated',
      rounds: [
        round('firstUnscheduled'),
        round('dated', { startsAt: '2026-12-01T17:00:00Z' }),
        round('lastUnscheduled'),
      ],
      timeZone: 'UTC',
      failed: ['lastUnscheduled'],
    },
    {
      name: 'the latest dated one once the unscheduled ones are set by the user',
      rounds: [
        round('dated', { startsAt: '2026-12-01T17:00:00Z' }),
        round('unscheduled', {}, { outcomeSetByUser: true }),
      ],
      timeZone: 'UTC',
      failed: ['dated'],
    },
    {
      name: 'the latest the user hasn’t set, passing over theirs, pending included',
      rounds: [
        round('earlier', { startsAt: '2026-12-01T17:00:00Z' }),
        round('setPending', { startsAt: '2026-12-03T17:00:00Z' }, { outcomeSetByUser: true }),
        round(
          'setPassed',
          { startsAt: '2026-12-03T19:00:00Z' },
          { outcome: 'passed', outcomeSetByUser: true },
        ),
      ],
      timeZone: 'UTC',
      failed: ['earlier'],
    },
    {
      name: 'only those on the latest one’s day, when the user set one on the same day',
      rounds: [
        round('earlier', { startsAt: '2026-12-01T17:00:00Z' }),
        round('morning', { startsAt: '2026-12-03T09:00:00Z' }),
        round(
          'setFailed',
          { startsAt: '2026-12-03T19:00:00Z' },
          {
            outcome: 'failed',
            outcomeSetByUser: true,
          },
        ),
      ],
      timeZone: 'UTC',
      failed: ['morning'],
    },
    {
      name: 'none, when every Round already has an Outcome',
      rounds: [
        round('passed', { startsAt: '2026-12-01T17:00:00Z' }, { outcome: 'passed' }),
        round('unknown', { startsAt: '2026-12-03T17:00:00Z' }, { outcome: 'unknown' }),
      ],
      timeZone: 'UTC',
      failed: [],
    },
  ])('fails $name', ({ rounds, timeZone, failed }) => {
    expect(failedByRejection(rounds, timeZone)).toEqual(failed);
  });
});

describe('the Rounds a new Round passes', () => {
  // Every dated Round below is finished by then, unless a case says when the new one is added.
  const LATER = '2027-01-01T00:00:00Z';

  it.each<{
    name: string;
    earlier: InferenceRound[];
    added: InferenceRound;
    timeZone: string;
    now?: string;
    passed: string[];
  }>([
    {
      name: 'none, without earlier Rounds',
      earlier: [],
      added: round('added', { startsAt: '2026-12-05T17:00:00Z' }),
      timeZone: 'UTC',
      passed: [],
    },
    {
      name: 'the ones dated before it, leaving the later ones',
      earlier: [
        round('later', { startsAt: '2026-12-10T17:00:00Z' }),
        round('before', { startsAt: '2026-12-01T17:00:00Z' }),
        round('takeHome', { dueOn: '2026-12-03' }),
      ],
      added: round('added', { startsAt: '2026-12-05T17:00:00Z' }),
      timeZone: 'UTC',
      passed: ['before', 'takeHome'],
    },
    {
      name: 'the unscheduled ones, though they’re listed after it',
      earlier: [round('unscheduled'), round('later', { startsAt: '2026-12-10T17:00:00Z' })],
      added: round('added', { startsAt: '2026-12-05T17:00:00Z' }),
      timeZone: 'UTC',
      passed: ['unscheduled'],
    },
    {
      name: 'every one, when it isn’t scheduled',
      earlier: [round('later', { startsAt: '2026-12-10T17:00:00Z' }), round('unscheduled')],
      added: round('added'),
      timeZone: 'UTC',
      passed: ['later', 'unscheduled'],
    },
    {
      name: 'the ones on the same date: a take-home due that day, or a start at the same time',
      earlier: [
        round('takeHome', { dueOn: '2026-12-05' }),
        round('sameStart', { startsAt: '2026-12-05T00:00:00Z' }),
        round('laterThatDay', { startsAt: '2026-12-05T17:00:00Z' }),
      ],
      added: round('added', { dueOn: '2026-12-05' }),
      timeZone: 'UTC',
      passed: ['takeHome', 'sameStart'],
    },
    {
      // 01:00 on 2 December in Tokyo, still 1 December in UTC.
      name: 'not a Round already on its due day, east of UTC',
      earlier: [round('night', { startsAt: '2026-12-01T16:00:00Z' })],
      added: round('takeHome', { dueOn: '2026-12-02' }),
      timeZone: 'Asia/Tokyo',
      passed: [],
    },
    {
      name: 'the same Round, the day before the due day in UTC',
      earlier: [round('night', { startsAt: '2026-12-01T16:00:00Z' })],
      added: round('takeHome', { dueOn: '2026-12-02' }),
      timeZone: 'UTC',
      passed: ['night'],
    },
    {
      // 20:00 on 1 December in New York, already 2 December in UTC.
      name: 'a Round the day before its due day, west of UTC',
      earlier: [round('evening', { startsAt: '2026-12-02T01:00:00Z' })],
      added: round('takeHome', { dueOn: '2026-12-02' }),
      timeZone: 'America/New_York',
      passed: ['evening'],
    },
    {
      name: 'not the same Round, already on the due day in UTC',
      earlier: [round('evening', { startsAt: '2026-12-02T01:00:00Z' })],
      added: round('takeHome', { dueOn: '2026-12-02' }),
      timeZone: 'UTC',
      passed: [],
    },
    {
      name: 'only the pending ones the user hasn’t set, passing over theirs, pending included',
      earlier: [
        round('setPending', {}, { outcomeSetByUser: true }),
        round('setFailed', {}, { outcome: 'failed', outcomeSetByUser: true }),
        round('inferredFailed', {}, { outcome: 'failed' }),
        round('unknown', {}, { outcome: 'unknown' }),
        round('pending'),
      ],
      added: round('added'),
      timeZone: 'UTC',
      passed: ['pending'],
    },
    {
      name: 'the finished and unscheduled ones, not one still to come or in progress',
      earlier: [
        round('finished', { startsAt: '2026-12-01T15:00:00Z', durationMinutes: 60 }),
        round('inProgress', { startsAt: '2026-12-01T16:30:00Z', durationMinutes: 60 }),
        round('toCome', { startsAt: '2026-12-02T17:00:00Z' }),
        round('unscheduled'),
      ],
      added: round('added', { startsAt: '2026-12-05T17:00:00Z' }),
      timeZone: 'UTC',
      now: '2026-12-01T17:00:00Z',
      passed: ['finished', 'unscheduled'],
    },
    {
      name: 'none still to come, when it isn’t scheduled',
      earlier: [round('toCome', { startsAt: '2026-12-02T17:00:00Z' })],
      added: round('added'),
      timeZone: 'UTC',
      now: '2026-12-01T17:00:00Z',
      passed: [],
    },
    {
      // 20:00 on 1 December in New York, already 2 December in UTC.
      name: 'a take-home due yesterday, not one due today, in the user’s time zone',
      earlier: [
        round('dueYesterday', { dueOn: '2026-11-30' }),
        round('dueToday', { dueOn: '2026-12-01' }),
      ],
      added: round('added', { startsAt: '2026-12-05T17:00:00Z' }),
      timeZone: 'America/New_York',
      now: '2026-12-02T01:00:00Z',
      passed: ['dueYesterday'],
    },
  ])('passes $name', ({ earlier, added, timeZone, now = LATER, passed }) => {
    expect(passedByNewRound(earlier, added, timeZone, new Date(now))).toEqual(passed);
  });
});
