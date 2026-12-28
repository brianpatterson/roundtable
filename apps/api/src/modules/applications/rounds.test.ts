import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { Schema } from 'effect';
import {
  Application,
  INTERVIEW_TYPES,
  MAX_TAGS,
  OFFERED_INTERVIEW_TYPES,
  Round,
  RoundNotFound,
  TooManyTags,
} from '@roundtable/contract';
import { setupTestApp, signUp, type Json } from '#test/helpers';
import { rounds } from './schema.js';

const t = setupTestApp();
let cookie: string;

beforeAll(() => t.migrate());

beforeEach(async () => {
  await t.reset();
  ({ cookie } = await signUp(t));
});

afterAll(() => t.close());

// Responses as they arrive on the wire: dates are still ISO 8601 strings.
type ApplicationJson = typeof Application.Encoded;

type RoundJson = typeof Round.Encoded;

function request(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  url: string,
  payload?: Json,
  as = cookie,
) {
  return t.inject({ method, url, payload, headers: { cookie: as } });
}

async function createApplication(status = 'applied') {
  const res = await request('POST', '/api/applications', {
    company: 'Acme',
    jobTitle: 'SWE',
    status,
  });

  return res.json<ApplicationJson>();
}

const roundsOf = (applicationId: string) => `/api/applications/${applicationId}/rounds`;

async function addRound(applicationId: string, interviewType = 'coding', as = cookie) {
  return request('POST', roundsOf(applicationId), { interviewType }, as);
}

async function statusOf(applicationId: string) {
  const res = await request('GET', `/api/applications/${applicationId}`);

  return res.json<ApplicationJson>().status;
}

const MISSING_ID = '00000000-0000-4000-8000-000000000000';

describe('rounds API', () => {
  it('adds a Round of each offered interview type and lists them in the order they were added', async () => {
    const application = await createApplication();

    for (const interviewType of OFFERED_INTERVIEW_TYPES) {
      const res = await addRound(application.id, interviewType);

      expect(res.statusCode, interviewType).toBe(201);
      expect(res.json<RoundJson>()).toMatchObject({ applicationId: application.id, interviewType });
      expect(() => Schema.decodeUnknownSync(Round)(res.json())).not.toThrow();
    }

    const list = await request('GET', roundsOf(application.id));

    expect(list.statusCode).toBe(200);
    expect(list.json<RoundJson[]>().map((r) => r.interviewType)).toEqual([
      ...OFFERED_INTERVIEW_TYPES,
    ]);
    expect(() => Schema.decodeUnknownSync(Schema.Array(Round))(list.json())).not.toThrow();
  });

  it('lists a Round of an interview type that is read but not offered yet (ADR-0137)', async () => {
    const application = await createApplication();

    const unoffered = INTERVIEW_TYPES.filter(
      (type) => !OFFERED_INTERVIEW_TYPES.some((offered) => offered === type),
    );

    expect(unoffered).toEqual(['algorithms', 'low_level_design']);

    // One at a time: Rounds inserted together share a creation time, so their order would be a tie.
    for (const interviewType of unoffered) {
      await t.db.insert(rounds).values({ applicationId: application.id, interviewType });
    }

    const list = await request('GET', roundsOf(application.id));

    expect(list.statusCode).toBe(200);
    expect(list.json<RoundJson[]>().map((r) => r.interviewType)).toEqual(unoffered);
    expect(
      Schema.decodeUnknownSync(Schema.Array(Round))(list.json()).map((r) => r.interviewType),
    ).toEqual(unoffered);
  });

  it('refuses to save an interview type that is not offered yet, and stores nothing', async () => {
    const application = await createApplication();

    for (const interviewType of ['algorithms', 'low_level_design']) {
      const res = await addRound(application.id, interviewType);

      expect(res.statusCode, interviewType).toBe(400);
    }

    expect((await request('GET', roundsOf(application.id))).json()).toEqual([]);
    expect(await t.db.select().from(rounds)).toEqual([]);
  });

  it('lists no Rounds for an application without any, and only its own', async () => {
    const empty = await createApplication();
    const other = await createApplication();

    await addRound(other.id);

    const list = await request('GET', roundsOf(empty.id));

    expect(list.statusCode).toBe(200);
    expect(list.json()).toEqual([]);
  });

  it('rejects an interview type outside the list', async () => {
    const application = await createApplication();

    for (const interviewType of ['onsite', '', 'Coding']) {
      const res = await addRound(application.id, interviewType);

      expect(res.statusCode, interviewType).toBe(400);
    }

    const missing = await request('POST', roundsOf(application.id), {});

    expect(missing.statusCode).toBe(400);
    expect((await request('GET', roundsOf(application.id))).json()).toEqual([]);
  });

  it('deletes a Round', async () => {
    const application = await createApplication();
    await addRound(application.id, 'coding');
    const deleted = (await addRound(application.id, 'behavioral')).json<RoundJson>();
    const before = (await request('GET', roundsOf(application.id))).json<RoundJson[]>();

    const res = await request('DELETE', `${roundsOf(application.id)}/${deleted.id}`);

    expect(res.statusCode).toBe(204);
    expect((await request('GET', roundsOf(application.id))).json<RoundJson[]>()).toEqual(
      before.filter((r) => r.id !== deleted.id),
    );

    const again = await request('DELETE', `${roundsOf(application.id)}/${deleted.id}`);

    expect(again.statusCode).toBe(404);
  });

  it('deletes an application’s Rounds with it', async () => {
    const application = await createApplication();

    await addRound(application.id);
    await addRound(application.id);
    await request('DELETE', `/api/applications/${application.id}`);

    const left = await t.db.select().from(rounds).where(eq(rounds.applicationId, application.id));

    expect(left).toEqual([]);
    expect((await request('GET', roundsOf(application.id))).statusCode).toBe(404);
  });
});

// Every status is pinned without a database in round-lifecycle.test.ts; these check the Round
// lifecycle's wiring: one case per behaviour.
describe('the first Round and the application’s status', () => {
  it('moves an applied application to interviewing', async () => {
    const application = await createApplication('applied');

    await addRound(application.id);

    expect(await statusOf(application.id)).toBe('interviewing');
  });

  it('leaves an application in any other status alone', async () => {
    const application = await createApplication('saved');

    await addRound(application.id);

    expect(await statusOf(application.id)).toBe('saved');
  });

  it('leaves an applied application with Rounds alone: only the first Round moves it', async () => {
    const application = await createApplication('applied');

    await addRound(application.id);
    await request('PATCH', `/api/applications/${application.id}`, { status: 'applied' });
    await addRound(application.id);

    expect(await statusOf(application.id)).toBe('applied');
  });
});

const tagsOf = (round: RoundJson) => `${roundsOf(round.applicationId)}/${round.id}/tags`;

function addTag(round: RoundJson, tag: string, as = cookie) {
  return request('POST', tagsOf(round), { tag }, as);
}

function removeTag(round: RoundJson, tag: string, as = cookie) {
  return request('DELETE', `${tagsOf(round)}?tag=${encodeURIComponent(tag)}`, undefined, as);
}

async function tagsListed(round: RoundJson) {
  const list = await request('GET', roundsOf(round.applicationId));

  return list.json<RoundJson[]>().find((r) => r.id === round.id)?.tags;
}

async function newRound() {
  const application = await createApplication();

  return (await addRound(application.id)).json<RoundJson>();
}

describe('Tags on a Round', () => {
  it('starts a Round with none', async () => {
    const round = await newRound();

    expect(round.tags).toEqual([]);
  });

  it('adds Tags, trimmed, in the order they were added, and lists them with the Round', async () => {
    const round = await newRound();

    await addTag(round, 'React');
    const res = await addTag(round, '  live debugging ');

    expect(res.statusCode).toBe(200);
    expect(res.json<RoundJson>()).toMatchObject({
      id: round.id,
      tags: ['React', 'live debugging'],
    });
    expect(() => Schema.decodeUnknownSync(Round)(res.json())).not.toThrow();
    expect(await tagsListed(round)).toEqual(['React', 'live debugging']);
  });

  it('keeps one Tag when the same one is added again in another case or with spaces', async () => {
    const round = await newRound();

    await addTag(round, 'SQL');

    for (const tag of ['sql', ' Sql ', 'SQL']) {
      const res = await addTag(round, tag);

      expect(res.statusCode, tag).toBe(200);
      expect(res.json<RoundJson>().tags, tag).toEqual(['SQL']);
    }

    expect(await tagsListed(round)).toEqual(['SQL']);
  });

  it('removes a Tag, matched ignoring case, keeping the others in order', async () => {
    const round = await newRound();

    for (const tag of ['React', 'SQL', 'Go']) await addTag(round, tag);

    const res = await removeTag(round, 'sql');

    expect(res.statusCode).toBe(200);
    expect(res.json<RoundJson>().tags).toEqual(['React', 'Go']);
    expect(await tagsListed(round)).toEqual(['React', 'Go']);
  });

  it('removes a Tag with characters a path couldn’t hold', async () => {
    const round = await newRound();

    await addTag(round, 'CI/CD & ops?');
    const res = await removeTag(round, 'CI/CD & ops?');

    expect(res.statusCode).toBe(200);
    expect(await tagsListed(round)).toEqual([]);
  });

  it('answers a Tag the Round doesn’t have with the Round as it is', async () => {
    const round = await newRound();

    await addTag(round, 'React');
    const res = await removeTag(round, 'Vue');

    expect(res.statusCode).toBe(200);
    expect(res.json<RoundJson>().tags).toEqual(['React']);
  });

  it('leaves the Round unchanged, updatedAt included, when its Tags stay the same', async () => {
    const round = await newRound();
    const tagged = (await addTag(round, 'React')).json<RoundJson>();

    const again = await addTag(round, ' react ');
    const absent = await removeTag(round, 'Vue');

    expect(again.json<RoundJson>()).toEqual(tagged);
    expect(absent.json<RoundJson>()).toEqual(tagged);
  });

  it('rejects a blank Tag, or one longer than 40 characters once trimmed', async () => {
    const round = await newRound();

    for (const tag of ['', '   ', 'x'.repeat(41), ` ${'x'.repeat(41)} `]) {
      const res = await addTag(round, tag);

      expect(res.statusCode, JSON.stringify(tag)).toBe(400);
    }

    expect((await request('POST', tagsOf(round), {})).statusCode).toBe(400);
    expect((await addTag(round, ` ${'x'.repeat(40)} `)).statusCode).toBe(200);
    expect(await tagsListed(round)).toEqual(['x'.repeat(40)]);
  });

  it('rejects an eleventh Tag with TooManyTags, but still accepts one it has', async () => {
    const round = await newRound();
    const ten = Array.from({ length: MAX_TAGS }, (_, i) => `tag ${i + 1}`);

    for (const tag of ten) expect((await addTag(round, tag)).statusCode).toBe(200);

    const res = await addTag(round, 'one more');

    expect(res.statusCode).toBe(400);
    expect(Schema.decodeUnknownSync(TooManyTags)(res.json())).toBeInstanceOf(TooManyTags);
    expect((await addTag(round, 'TAG 3')).statusCode).toBe(200);
    expect(await tagsListed(round)).toEqual(ten);

    await removeTag(round, 'tag 1');
    expect((await addTag(round, 'one more')).json<RoundJson>().tags).toHaveLength(MAX_TAGS);
  });

  it('keeps to the limit when Tags are added at once', async () => {
    const round = await newRound();
    const tags = Array.from({ length: MAX_TAGS + 5 }, (_, i) => `tag ${i + 1}`);

    const answers = await Promise.all(tags.map((tag) => addTag(round, tag)));

    expect(answers.filter((res) => res.statusCode === 200)).toHaveLength(MAX_TAGS);
    expect(await tagsListed(round)).toHaveLength(MAX_TAGS);
  });
});

const scheduleOf = (applicationId: string, roundId: string) =>
  `${roundsOf(applicationId)}/${roundId}/schedule`;

const addRoundWith = (applicationId: string, schedule: Record<string, Json>) =>
  request('POST', roundsOf(applicationId), { interviewType: 'coding', ...schedule });

/** The schedule fields of a Round as the API returns it. */
const scheduleIn = (round: RoundJson) => ({
  startsAt: round.startsAt,
  durationMinutes: round.durationMinutes,
  dueOn: round.dueOn,
});

const NOT_SCHEDULED = { startsAt: null, durationMinutes: null, dueOn: null };

describe('scheduling a Round', () => {
  it('adds a Round with a start and a duration', async () => {
    const application = await createApplication();

    const res = await addRoundWith(application.id, {
      startsAt: '2026-11-25T15:30:00.000Z',
      durationMinutes: 45,
    });

    expect(res.statusCode).toBe(201);
    expect(scheduleIn(res.json<RoundJson>())).toEqual({
      startsAt: '2026-11-25T15:30:00.000Z',
      durationMinutes: 45,
      dueOn: null,
    });
    expect(Schema.decodeUnknownSync(Round)(res.json()).startsAt).toEqual(
      new Date('2026-11-25T15:30:00.000Z'),
    );
  });

  it('adds a Round with a start and no duration', async () => {
    const application = await createApplication();

    const res = await addRoundWith(application.id, { startsAt: '2026-11-25T15:30:00+09:00' });

    expect(res.statusCode).toBe(201);
    expect(scheduleIn(res.json<RoundJson>())).toEqual({
      startsAt: '2026-11-25T06:30:00.000Z',
      durationMinutes: null,
      dueOn: null,
    });
  });

  it('adds a take-home with a due date', async () => {
    const application = await createApplication();

    const res = await addRoundWith(application.id, { dueOn: '2026-12-01' });

    expect(res.statusCode).toBe(201);
    expect(scheduleIn(res.json<RoundJson>())).toEqual({ ...NOT_SCHEDULED, dueOn: '2026-12-01' });
  });

  it('adds a Round not scheduled yet, with or without nulls', async () => {
    const application = await createApplication();

    const bare = await addRound(application.id);
    const nulls = await addRoundWith(application.id, NOT_SCHEDULED);

    expect(scheduleIn(bare.json<RoundJson>())).toEqual(NOT_SCHEDULED);
    expect(nulls.statusCode).toBe(201);
    expect(scheduleIn(nulls.json<RoundJson>())).toEqual(NOT_SCHEDULED);
  });

  it.each([
    ['a start and a due date', { startsAt: '2026-11-25T15:30:00Z', dueOn: '2026-11-25' }],
    ['a duration without a start', { durationMinutes: 30 }],
    ['a duration with a due date', { dueOn: '2026-11-25', durationMinutes: 30 }],
    ['a duration under 5 minutes', { startsAt: '2026-11-25T15:30:00Z', durationMinutes: 4 }],
    ['a duration over 480 minutes', { startsAt: '2026-11-25T15:30:00Z', durationMinutes: 481 }],
    ['a fractional duration', { startsAt: '2026-11-25T15:30:00Z', durationMinutes: 30.5 }],
    ['a duration as text', { startsAt: '2026-11-25T15:30:00Z', durationMinutes: '30' }],
    ['a start that isn’t a date', { startsAt: 'tomorrow' }],
    ['a start before 1970', { startsAt: '1969-12-31T23:59:59Z' }],
    ['a due date with a time', { dueOn: '2026-11-25T10:00:00Z' }],
    ['a due date that doesn’t exist', { dueOn: '2026-02-30' }],
    ['a due date before 1970', { dueOn: '1969-12-31' }],
  ])('refuses %s with 400, adding nothing', async (_name, schedule) => {
    const application = await createApplication();

    const res = await addRoundWith(application.id, schedule);

    expect(res.statusCode).toBe(400);
    expect((await request('GET', roundsOf(application.id))).json()).toEqual([]);
  });

  it('accepts the earliest start and due date', async () => {
    const application = await createApplication();

    const start = await addRoundWith(application.id, { startsAt: '1970-01-01T00:00:00.000Z' });
    const due = await addRoundWith(application.id, { dueOn: '1970-01-01' });

    expect(start.json<RoundJson>().startsAt).toBe('1970-01-01T00:00:00.000Z');
    expect(due.json<RoundJson>().dueOn).toBe('1970-01-01');
  });

  it('accepts the shortest and longest durations', async () => {
    const application = await createApplication();
    const startsAt = '2026-11-25T15:30:00.000Z';

    const shortest = await addRoundWith(application.id, { startsAt, durationMinutes: 5 });
    const longest = await addRoundWith(application.id, { startsAt, durationMinutes: 480 });

    expect(shortest.json<RoundJson>().durationMinutes).toBe(5);
    expect(longest.json<RoundJson>().durationMinutes).toBe(480);
  });

  it('sets, changes and clears an existing Round’s schedule', async () => {
    const application = await createApplication();
    const round = (await addRound(application.id)).json<RoundJson>();
    const path = scheduleOf(application.id, round.id);

    const set = await request('PUT', path, {
      startsAt: '2026-11-25T15:30:00.000Z',
      durationMinutes: 60,
    });

    expect(set.statusCode).toBe(200);
    expect(scheduleIn(set.json<RoundJson>())).toEqual({
      startsAt: '2026-11-25T15:30:00.000Z',
      durationMinutes: 60,
      dueOn: null,
    });

    // The schedule is replaced as a whole: the start and duration go with a due date.
    const changed = await request('PUT', path, { dueOn: '2026-11-28' });

    expect(scheduleIn(changed.json<RoundJson>())).toEqual({
      ...NOT_SCHEDULED,
      dueOn: '2026-11-28',
    });

    const cleared = await request('PUT', path, {});

    expect(cleared.statusCode).toBe(200);
    expect(scheduleIn(cleared.json<RoundJson>())).toEqual(NOT_SCHEDULED);

    const [listed] = (await request('GET', roundsOf(application.id))).json<RoundJson[]>();

    expect(listed).toEqual(cleared.json());
    expect(listed?.interviewType).toBe('coding');
  });

  it('refuses an inconsistent schedule with 400, keeping the old one', async () => {
    const application = await createApplication();
    const round = (await addRoundWith(application.id, { dueOn: '2026-11-28' })).json<RoundJson>();
    const path = scheduleOf(application.id, round.id);

    const both = await request('PUT', path, {
      startsAt: '2026-11-25T15:30:00Z',
      dueOn: '2026-11-28',
    });

    const durationOnly = await request('PUT', path, { durationMinutes: 30 });

    expect([both.statusCode, durationOnly.statusCode]).toEqual([400, 400]);
    expect((await request('GET', roundsOf(application.id))).json()).toEqual([round]);
  });

  // The contract keeps these out; the table refuses them too, whatever writes to it.
  it('refuses an inconsistent schedule in the database itself', async () => {
    const application = await createApplication();
    const startsAt = new Date('2026-11-25T15:30:00Z');
    const base = { applicationId: application.id, interviewType: 'coding' as const };

    const insert = (values: Partial<typeof rounds.$inferInsert>) =>
      t.db.insert(rounds).values({ ...base, ...values });

    await expect(insert({ startsAt, dueOn: '2026-11-25' })).rejects.toThrow();
    await expect(insert({ durationMinutes: 30 })).rejects.toThrow();
    await expect(insert({ startsAt, durationMinutes: 4 })).rejects.toThrow();
    await expect(insert({ startsAt, durationMinutes: 481 })).rejects.toThrow();
    await expect(insert({ startsAt, durationMinutes: 480 })).resolves.toBeDefined();
  });
});

const ratingOf = (round: RoundJson) => `${roundsOf(round.applicationId)}/${round.id}/rating`;

/** The Self-rating fields of a Round as the API returns it. */
const ratingIn = (round: RoundJson) => ({
  selfRating: round.selfRating,
  ratingNote: round.ratingNote,
});

const NOT_RATED = { selfRating: null, ratingNote: null };

describe('rating a Round', () => {
  it('starts a Round not rated', async () => {
    const round = await newRound();

    expect(ratingIn(round)).toEqual(NOT_RATED);
  });

  it('rates a Round from 1 to 5, and lists the rating with it', async () => {
    const round = await newRound();

    for (const selfRating of [1, 2, 3, 4, 5]) {
      const res = await request('PUT', ratingOf(round), { selfRating });

      expect(res.statusCode).toBe(200);
      expect(ratingIn(res.json<RoundJson>())).toEqual({ selfRating, ratingNote: null });
    }

    const [listed] = (await request('GET', roundsOf(round.applicationId))).json<RoundJson[]>();

    expect(ratingIn(listed ?? round)).toEqual({ selfRating: 5, ratingNote: null });
  });

  it('saves a note with the rating, up to 2000 characters, or a note alone', async () => {
    const round = await newRound();

    const both = await request('PUT', ratingOf(round), {
      selfRating: 2,
      ratingNote: 'Ran out of time on the second part',
    });

    expect(ratingIn(both.json<RoundJson>())).toEqual({
      selfRating: 2,
      ratingNote: 'Ran out of time on the second part',
    });

    const longest = await request('PUT', ratingOf(round), {
      selfRating: 3,
      ratingNote: 'x'.repeat(2000),
    });

    expect(longest.json<RoundJson>().ratingNote).toHaveLength(2000);

    const noteAlone = await request('PUT', ratingOf(round), { ratingNote: 'Nerves' });

    expect(ratingIn(noteAlone.json<RoundJson>())).toEqual({
      selfRating: null,
      ratingNote: 'Nerves',
    });
  });

  it('changes and clears the rating and the note, replacing them as a whole', async () => {
    const round = await newRound();

    await request('PUT', ratingOf(round), { selfRating: 2, ratingNote: 'Rushed' });

    const changed = await request('PUT', ratingOf(round), { selfRating: 4, ratingNote: 'Better' });

    expect(ratingIn(changed.json<RoundJson>())).toEqual({ selfRating: 4, ratingNote: 'Better' });

    // What isn't sent is cleared: the note goes, the rating stays as sent.
    const noteCleared = await request('PUT', ratingOf(round), { selfRating: 4 });

    expect(ratingIn(noteCleared.json<RoundJson>())).toEqual({ selfRating: 4, ratingNote: null });

    const ratingCleared = await request('PUT', ratingOf(round), {
      selfRating: null,
      ratingNote: 'Kept',
    });

    expect(ratingIn(ratingCleared.json<RoundJson>())).toEqual({
      selfRating: null,
      ratingNote: 'Kept',
    });

    const cleared = await request('PUT', ratingOf(round), {});

    expect(cleared.statusCode).toBe(200);
    expect(ratingIn(cleared.json<RoundJson>())).toEqual(NOT_RATED);

    const [listed] = (await request('GET', roundsOf(round.applicationId))).json<RoundJson[]>();

    expect(listed).toEqual(cleared.json());
  });

  it('stores a blank note as no note', async () => {
    const round = await newRound();

    const res = await request('PUT', ratingOf(round), { selfRating: 3, ratingNote: '  \n ' });

    expect(ratingIn(res.json<RoundJson>())).toEqual({ selfRating: 3, ratingNote: null });
  });

  it.each([
    ['a rating of 0', { selfRating: 0 }],
    ['a rating of 6', { selfRating: 6 }],
    ['a negative rating', { selfRating: -1 }],
    ['a fractional rating', { selfRating: 2.5 }],
    ['a rating as text', { selfRating: '3' }],
    ['a note over 2000 characters', { selfRating: 3, ratingNote: 'x'.repeat(2001) }],
    ['a note that isn’t text', { ratingNote: 42 }],
  ])('refuses %s with 400, keeping the old rating', async (_name, rating) => {
    const round = await newRound();

    await request('PUT', ratingOf(round), { selfRating: 4, ratingNote: 'Fine' });

    const res = await request('PUT', ratingOf(round), rating);

    expect(res.statusCode).toBe(400);

    const [listed] = (await request('GET', roundsOf(round.applicationId))).json<RoundJson[]>();

    expect(ratingIn(listed ?? round)).toEqual({ selfRating: 4, ratingNote: 'Fine' });
  });

  // The contract keeps these out; the table refuses them too, whatever writes to it.
  it('refuses a rating outside 1–5 or a longer note in the database itself', async () => {
    const application = await createApplication();
    const base = { applicationId: application.id, interviewType: 'coding' as const };

    const insert = (values: Partial<typeof rounds.$inferInsert>) =>
      t.db.insert(rounds).values({ ...base, ...values });

    await expect(insert({ selfRating: 0 })).rejects.toThrow();
    await expect(insert({ selfRating: 6 })).rejects.toThrow();
    await expect(insert({ ratingNote: 'x'.repeat(2001) })).rejects.toThrow();
    await expect(insert({ selfRating: 5, ratingNote: 'x'.repeat(2000) })).resolves.toBeDefined();
  });
});

const outcomeOf = (round: RoundJson) => `${roundsOf(round.applicationId)}/${round.id}/outcome`;

/** The Outcome fields of a Round as the API returns it. */
const outcomeIn = (round: RoundJson) => ({
  outcome: round.outcome,
  outcomeSetByUser: round.outcomeSetByUser,
});

describe('a Round’s Outcome', () => {
  it('starts a Round pending, not set by the user', async () => {
    const round = await newRound();

    expect(outcomeIn(round)).toEqual({ outcome: 'pending', outcomeSetByUser: false });
  });

  // Rows from before the column: the migration's default makes them pending.
  it('reads a Round inserted without an Outcome as pending, not set by the user', async () => {
    const application = await createApplication();

    await t.db.insert(rounds).values({ applicationId: application.id, interviewType: 'coding' });

    const [listed] = (await request('GET', roundsOf(application.id))).json<RoundJson[]>();

    expect(listed && outcomeIn(listed)).toEqual({ outcome: 'pending', outcomeSetByUser: false });
  });

  it('sets it to passed, failed, unknown and back to pending, each saved and listed', async () => {
    const round = await newRound();

    for (const outcome of ['passed', 'failed', 'unknown', 'pending']) {
      const res = await request('PUT', outcomeOf(round), { outcome });

      expect(res.statusCode).toBe(200);
      expect(outcomeIn(res.json<RoundJson>())).toEqual({ outcome, outcomeSetByUser: true });

      const [listed] = (await request('GET', roundsOf(round.applicationId))).json<RoundJson[]>();

      expect(listed && outcomeIn(listed)).toEqual({ outcome, outcomeSetByUser: true });
    }
  });

  it('changes nothing else on the Round', async () => {
    const round = await newRound();

    await request('PUT', ratingOf(round), { selfRating: 4, ratingNote: 'Fine' });

    const res = await request('PUT', outcomeOf(round), { outcome: 'passed' });

    expect(res.json<RoundJson>()).toMatchObject({
      interviewType: round.interviewType,
      selfRating: 4,
      ratingNote: 'Fine',
    });
  });

  it.each([
    ['an Outcome outside the four', { outcome: 'advanced' }],
    ['an Outcome in another case', { outcome: 'Passed' }],
    ['no Outcome', {}],
    ['a null Outcome', { outcome: null }],
  ])('refuses %s with 400, keeping the old one', async (_name, body) => {
    const round = await newRound();

    await request('PUT', outcomeOf(round), { outcome: 'failed' });

    const res = await request('PUT', outcomeOf(round), body);

    expect(res.statusCode).toBe(400);

    const [listed] = (await request('GET', roundsOf(round.applicationId))).json<RoundJson[]>();

    expect(listed && outcomeIn(listed)).toEqual({ outcome: 'failed', outcomeSetByUser: true });
  });

  it('refuses an Outcome outside the four in the database itself', async () => {
    const application = await createApplication();

    await expect(
      t.db.execute(
        sql`insert into rounds (application_id, interview_type, outcome) values (${application.id}, 'coding', 'advanced')`,
      ),
    ).rejects.toThrow();
  });
});

/** Each Round's Outcome, in the list's order, by id. */
async function outcomesOf(applicationId: string) {
  const list = (await request('GET', roundsOf(applicationId))).json<RoundJson[]>();

  return Object.fromEntries(list.map((r) => [r.id, outcomeIn(r)]));
}

const PENDING = { outcome: 'pending', outcomeSetByUser: false };

const INFERRED_PASSED = { outcome: 'passed', outcomeSetByUser: false };

const INFERRED_FAILED = { outcome: 'failed', outcomeSetByUser: false };

/**
 * Pending Rounds of `applicationId`, written straight to the table in the order given, so adding
 * them infers nothing. Answers their ids, in that order.
 */
async function seedRounds(
  applicationId: string,
  ...schedules: { startsAt?: string; dueOn?: string }[]
) {
  const ids: string[] = [];

  for (const { startsAt, dueOn } of schedules) {
    const [row] = await t.db
      .insert(rounds)
      .values({
        applicationId,
        interviewType: 'coding',
        startsAt: startsAt === undefined ? null : new Date(startsAt),
        dueOn: dueOn ?? null,
      })
      .returning({ id: rounds.id });

    ids.push(row?.id ?? '');
  }

  return ids;
}

describe('Outcomes inferred from the next Round', () => {
  const addAt = async (applicationId: string, schedule: Record<string, Json>) =>
    (await addRoundWith(applicationId, schedule)).json<RoundJson>().id;

  // The day and order rules are pinned without a database in inference.test.ts; these check the
  // Round lifecycle's wiring: one case per behaviour.

  it('passes the pending Rounds dated before the new one, and the unscheduled ones', async () => {
    const application = await createApplication();

    const [early = '', unscheduled = '', takeHome = '', later = ''] = await seedRounds(
      application.id,
      { startsAt: '2026-12-01T17:00:00Z' },
      {},
      { dueOn: '2026-12-03' },
      { startsAt: '2026-12-10T17:00:00Z' },
    );

    const added = await addAt(application.id, { startsAt: '2026-12-05T17:00:00Z' });

    expect(await outcomesOf(application.id)).toEqual({
      [early]: INFERRED_PASSED,
      [unscheduled]: INFERRED_PASSED,
      [takeHome]: INFERRED_PASSED,
      [added]: PENDING,
      [later]: PENDING,
    });
  });

  it('leaves pending a Round that hasn’t happened when the new one is added', async () => {
    const application = await createApplication();

    const [finished = '', dueToday = '', toCome = ''] = await seedRounds(
      application.id,
      { startsAt: '2026-12-01T15:00:00Z' },
      { dueOn: '2026-12-01' },
      { startsAt: '2026-12-03T17:00:00Z' },
    );

    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-01T17:00:00Z') });

    const added = await addAt(application.id, { startsAt: '2026-12-05T17:00:00Z' }).finally(() =>
      vi.useRealTimers(),
    );

    expect(await outcomesOf(application.id)).toEqual({
      [finished]: INFERRED_PASSED,
      [dueToday]: PENDING,
      [toCome]: PENDING,
      [added]: PENDING,
    });
  });

  // 01:00 on 2 December in Tokyo, still 1 December in UTC: before a take-home due on 2 December
  // only in UTC.
  const night = { startsAt: '2026-12-01T16:00:00Z' };

  it('places a take-home’s due day in the user’s time zone', async () => {
    const application = await createApplication();
    const [round = ''] = await seedRounds(application.id, night);

    await addRoundWith(application.id, { dueOn: '2026-12-02', timeZone: 'Asia/Tokyo' });

    expect((await outcomesOf(application.id))[round]).toEqual(PENDING);
  });

  it('uses UTC’s day when the request sends no time zone', async () => {
    const application = await createApplication();
    const [round = ''] = await seedRounds(application.id, night);

    await addRoundWith(application.id, { dueOn: '2026-12-02' });

    expect((await outcomesOf(application.id))[round]).toEqual(INFERRED_PASSED);
  });

  it('leaves alone an Outcome the user set, pending included', async () => {
    const application = await createApplication();
    const ids: string[] = [];

    for (const outcome of ['pending', 'failed', 'unknown']) {
      const round = (await addRound(application.id)).json<RoundJson>();

      await request('PUT', outcomeOf(round), { outcome });
      ids.push(round.id);
    }

    await addRound(application.id);

    const outcomes = await outcomesOf(application.id);

    expect(ids.map((id) => outcomes[id])).toEqual([
      { outcome: 'pending', outcomeSetByUser: true },
      { outcome: 'failed', outcomeSetByUser: true },
      { outcome: 'unknown', outcomeSetByUser: true },
    ]);
  });

  it('refuses a time zone it doesn’t know with 400, adding nothing', async () => {
    const application = await createApplication();
    const first = await addAt(application.id, {});

    const res = await addRoundWith(application.id, { timeZone: '+05:30' });

    expect(res.statusCode).toBe(400);
    expect(await outcomesOf(application.id)).toEqual({ [first]: PENDING });
  });
});

describe('Outcomes inferred from a rejection', () => {
  const reject = (applicationId: string, timeZone?: string) =>
    request('PATCH', `/api/applications/${applicationId}`, {
      status: 'rejected',
      ...(timeZone && { timeZone }),
    });

  /** An interviewing application with pending Rounds as given, added in that order. */
  async function withRounds(...schedules: { startsAt?: string; dueOn?: string }[]) {
    const application = await createApplication('interviewing');

    return { application, ids: await seedRounds(application.id, ...schedules) };
  }

  // The day and order rules are pinned without a database in inference.test.ts; these check the
  // Round lifecycle's wiring: one case per behaviour.

  // Noon on 30 November, then 10:00, a take-home and 20:00 on 1 December, in New York. The evening
  // Round is already 2 December in UTC.
  const newYorkDay = [
    { startsAt: '2026-11-30T17:00:00Z' },
    { startsAt: '2026-12-01T15:00:00Z' },
    { dueOn: '2026-12-01' },
    { startsAt: '2026-12-02T01:00:00Z' },
  ];

  it('fails every pending Round on the latest one’s day, in the user’s time zone', async () => {
    const { application, ids } = await withRounds(...newYorkDay);

    const res = await reject(application.id, 'America/New_York');

    expect(res.statusCode).toBe(200);
    expect(res.json<ApplicationJson>().status).toBe('rejected');

    const outcomes = await outcomesOf(application.id);

    expect(ids.map((id) => outcomes[id])).toEqual([
      PENDING,
      INFERRED_FAILED,
      INFERRED_FAILED,
      INFERRED_FAILED,
    ]);
  });

  it('uses UTC’s day when the request sends no time zone', async () => {
    const { application, ids } = await withRounds(...newYorkDay);

    await reject(application.id);

    const outcomes = await outcomesOf(application.id);

    // The evening Round is alone on 2 December.
    expect(ids.map((id) => outcomes[id])).toEqual([PENDING, PENDING, PENDING, INFERRED_FAILED]);
  });

  it('passes over Rounds whose Outcome the user set, pending included', async () => {
    const {
      application,
      ids: [earlier, setPending, setPassed],
    } = await withRounds(
      { startsAt: '2026-12-01T17:00:00Z' },
      { startsAt: '2026-12-03T17:00:00Z' },
      { startsAt: '2026-12-03T19:00:00Z' },
    );

    const roundPath = (id = '') => `${roundsOf(application.id)}/${id}/outcome`;

    await request('PUT', roundPath(setPending), { outcome: 'pending' });
    await request('PUT', roundPath(setPassed), { outcome: 'passed' });
    await reject(application.id);

    expect(await outcomesOf(application.id)).toEqual({
      [earlier ?? '']: INFERRED_FAILED,
      [setPending ?? '']: { outcome: 'pending', outcomeSetByUser: true },
      [setPassed ?? '']: { outcome: 'passed', outcomeSetByUser: true },
    });
  });

  it('infers only when the status changes to rejected', async () => {
    const application = await createApplication('rejected');
    const round = (await addRound(application.id)).json<RoundJson>();

    await reject(application.id);
    await request('PATCH', `/api/applications/${application.id}`, { company: 'Acme Corp' });
    await request('PATCH', `/api/applications/${application.id}`, { status: 'offer' });

    expect((await outcomesOf(application.id))[round.id]).toEqual(PENDING);
  });

  it('infers nothing when the status changes to anything but rejected', async () => {
    const { application, ids } = await withRounds({ startsAt: '2026-12-01T17:00:00Z' }, {});

    await request('PATCH', `/api/applications/${application.id}`, { status: 'offer' });

    const outcomes = await outcomesOf(application.id);

    expect(ids.map((id) => outcomes[id])).toEqual([PENDING, PENDING]);
  });

  it('keeps Outcomes it inferred when the application moves away from rejected', async () => {
    const application = await createApplication();
    const round = (await addRound(application.id)).json<RoundJson>();

    await reject(application.id);
    await request('PATCH', `/api/applications/${application.id}`, { status: 'interviewing' });

    expect((await outcomesOf(application.id))[round.id]).toEqual(INFERRED_FAILED);
  });

  it('refuses a time zone it doesn’t know with 400, changing nothing', async () => {
    const application = await createApplication();
    const round = (await addRound(application.id)).json<RoundJson>();

    const res = await reject(application.id, 'Not/AZone');

    expect(res.statusCode).toBe(400);
    expect(await statusOf(application.id)).toBe('interviewing');
    expect((await outcomesOf(application.id))[round.id]).toEqual(PENDING);
  });

  it('leaves another user’s Rounds alone, answering their application as not found', async () => {
    const application = await createApplication();
    const round = (await addRound(application.id)).json<RoundJson>();
    const { cookie: someoneElse } = await signUp(t);

    const res = await request(
      'PATCH',
      `/api/applications/${application.id}`,
      { status: 'rejected' },
      someoneElse,
    );

    expect(res.statusCode).toBe(404);
    expect((await outcomesOf(application.id))[round.id]).toEqual(PENDING);
  });
});

describe('changing an inferred Outcome', () => {
  it('keeps the user’s value, marked as theirs, through later inferences', async () => {
    const application = await createApplication();
    const round = (await addRound(application.id)).json<RoundJson>();

    await addRound(application.id);
    expect((await outcomesOf(application.id))[round.id]).toEqual(INFERRED_PASSED);

    const res = await request('PUT', outcomeOf(round), { outcome: 'failed' });

    expect(outcomeIn(res.json<RoundJson>())).toEqual({ outcome: 'failed', outcomeSetByUser: true });

    await addRound(application.id);
    await request('PATCH', `/api/applications/${application.id}`, { status: 'rejected' });

    expect((await outcomesOf(application.id))[round.id]).toEqual({
      outcome: 'failed',
      outcomeSetByUser: true,
    });
  });
});

describe('the order Rounds are listed in', () => {
  it('lists dated Rounds by date, a take-home by its due date, then the rest as added', async () => {
    const application = await createApplication();

    const add = async (interviewType: string, schedule: Record<string, Json>) =>
      (
        await request('POST', roundsOf(application.id), { interviewType, ...schedule })
      ).json<RoundJson>().id;

    const unscheduledFirst = await add('recruiter_screen', {});
    const late = await add('system_design', { startsAt: '2026-12-10T17:00:00Z' });
    const takeHome = await add('take_home', { dueOn: '2026-12-03' });
    const unscheduledSecond = await add('behavioral', {});
    const early = await add('coding', { startsAt: '2026-12-01T17:00:00Z', durationMinutes: 60 });

    const list = (await request('GET', roundsOf(application.id))).json<RoundJson[]>();

    expect(list.map((r) => r.id)).toEqual([
      early,
      takeHome,
      late,
      unscheduledFirst,
      unscheduledSecond,
    ]);
  });

  it('moves a Round when its schedule changes', async () => {
    const application = await createApplication();
    const first = (await addRound(application.id, 'coding')).json<RoundJson>();
    const second = (await addRound(application.id, 'behavioral')).json<RoundJson>();

    await request('PUT', scheduleOf(application.id, second.id), { dueOn: '2026-12-03' });

    const ids = async () =>
      (await request('GET', roundsOf(application.id))).json<RoundJson[]>().map((r) => r.id);

    expect(await ids()).toEqual([second.id, first.id]);

    await request('PUT', scheduleOf(application.id, second.id), {});

    expect(await ids()).toEqual([first.id, second.id]);
  });
});

// CLAUDE.md rule 8: another user's rows are a 404, never a 403, and a malformed id is a 400.
describe('another user’s Rounds', () => {
  let theirs: ApplicationJson;
  let theirRound: RoundJson;
  let mine: string;

  beforeEach(async () => {
    theirs = await createApplication('applied');
    theirRound = (await addRound(theirs.id)).json<RoundJson>();
    ({ cookie: mine } = await signUp(t));
  });

  it('lists as not found', async () => {
    const res = await request('GET', roundsOf(theirs.id), undefined, mine);

    expect(res.statusCode).toBe(404);
  });

  it('adds as not found, adding nothing and inferring nothing', async () => {
    const res = await addRound(theirs.id, 'coding', mine);

    expect(res.statusCode).toBe(404);
    expect((await request('GET', roundsOf(theirs.id))).json<RoundJson[]>()).toEqual([theirRound]);
  });

  it('answers a missing application the same as theirs', async () => {
    expect((await request('GET', roundsOf(MISSING_ID))).statusCode).toBe(404);
    expect((await addRound(MISSING_ID)).statusCode).toBe(404);
  });

  it('answers a malformed id with 400 on every endpoint', async () => {
    const malformed = [
      await request('GET', roundsOf('abc')),
      await addRound('abc'),
      await request('DELETE', `${roundsOf('abc')}/${theirRound.id}`),
      await request('DELETE', `${roundsOf(theirs.id)}/abc`),
      await addTag({ ...theirRound, applicationId: 'abc' }, 'React'),
      await removeTag({ ...theirRound, id: 'abc' }, 'React'),
      await request('PUT', scheduleOf('abc', theirRound.id), {}),
      await request('PUT', scheduleOf(theirs.id, 'abc'), {}),
      await request('PUT', ratingOf({ ...theirRound, applicationId: 'abc' }), {}),
      await request('PUT', ratingOf({ ...theirRound, id: 'abc' }), {}),
      await request('PUT', outcomeOf({ ...theirRound, applicationId: 'abc' }), {
        outcome: 'passed',
      }),
      await request('PUT', outcomeOf({ ...theirRound, id: 'abc' }), { outcome: 'passed' }),
    ];

    expect(malformed.map((res) => res.statusCode)).toEqual(Array(12).fill(400));
  });
});

/** A Round with a Tag, Prep notes and the prep tasks A and B, as `as`. */
async function seededRound(as = cookie) {
  const application = (
    await request('POST', '/api/applications', { company: 'Acme', jobTitle: 'SWE' }, as)
  ).json<ApplicationJson>();

  const round = (await addRound(application.id, 'coding', as)).json<RoundJson>();
  const url = `${roundsOf(application.id)}/${round.id}`;

  await request('POST', `${url}/tags`, { tag: 'React' }, as);
  await request('PUT', `${url}/prep-notes`, { notes: 'Notes' }, as);
  await request('POST', `${url}/prep-tasks`, { title: 'A' }, as);

  const added = await request('POST', `${url}/prep-tasks`, { title: 'B' }, as);
  const [taskA] = added.json<RoundJson>().prepTasks ?? [];

  if (!taskA) throw new Error('no prep task was added');

  return { applicationId: application.id, roundId: round.id, taskId: taskA.id };
}

type Seeded = Awaited<ReturnType<typeof seededRound>>;

/** The Round `seeded` as its application lists it, or undefined once it's gone. */
async function listedRound(seeded: Seeded, as = cookie) {
  const list = await request('GET', roundsOf(seeded.applicationId), undefined, as);

  return list.json<RoundJson[]>().find((r) => r.id === seeded.roundId);
}

/**
 * Every endpoint under a Round's path (rounds.ts): how `as` calls it on the Round at `url`, naming
 * the prep task `taskId` where it takes one; its status on success; and the titles of the Round's
 * prep tasks it answers with, where it answers the Round.
 */
interface RoundEndpoint {
  readonly call: (url: string, taskId: string, as: string) => ReturnType<typeof request>;
  readonly status: number;
  readonly tasks?: readonly string[];
}

const ROUND_ENDPOINTS = {
  schedule: {
    call: (url, _taskId, as) => request('PUT', `${url}/schedule`, { dueOn: '2026-12-01' }, as),
    status: 200,
    tasks: ['A', 'B'],
  },
  rating: {
    call: (url, _taskId, as) => request('PUT', `${url}/rating`, { selfRating: 4 }, as),
    status: 200,
    tasks: ['A', 'B'],
  },
  outcome: {
    call: (url, _taskId, as) => request('PUT', `${url}/outcome`, { outcome: 'passed' }, as),
    status: 200,
    tasks: ['A', 'B'],
  },
  delete: { call: (url, _taskId, as) => request('DELETE', url, undefined, as), status: 204 },
  'adding a Tag': {
    call: (url, _taskId, as) => request('POST', `${url}/tags`, { tag: 'SQL' }, as),
    status: 200,
    tasks: ['A', 'B'],
  },
  'removing a Tag': {
    call: (url, _taskId, as) => request('DELETE', `${url}/tags?tag=React`, undefined, as),
    status: 200,
    tasks: ['A', 'B'],
  },
  'Prep notes': {
    call: (url, _taskId, as) => request('PUT', `${url}/prep-notes`, { notes: 'Changed' }, as),
    status: 200,
    tasks: ['A', 'B'],
  },
  'adding a prep task': {
    call: (url, _taskId, as) => request('POST', `${url}/prep-tasks`, { title: 'C' }, as),
    status: 201,
    tasks: ['A', 'B', 'C'],
  },
  'changing a prep task': {
    call: (url, taskId, as) =>
      request('PATCH', `${url}/prep-tasks/${taskId}`, { title: 'A2', done: true }, as),
    status: 200,
    tasks: ['A2', 'B'],
  },
  'deleting a prep task': {
    call: (url, taskId, as) => request('DELETE', `${url}/prep-tasks/${taskId}`, undefined, as),
    status: 200,
    tasks: ['B'],
  },
} satisfies Record<string, RoundEndpoint>;

const endpoints = Object.entries<RoundEndpoint>(ROUND_ENDPOINTS);

const answering = endpoints.flatMap(([name, endpoint]) =>
  endpoint.tasks ? [[name, endpoint, endpoint.tasks] as const] : [],
);

// CLAUDE.md rule 8, once for every Round endpoint: a Round the user doesn't own is RoundNotFound,
// whatever is missing or another user's, and nothing changes.
describe('every endpoint under a Round', () => {
  const expectRoundNotFound = (res: Awaited<ReturnType<typeof request>>, path: string) => {
    expect(res.statusCode, path).toBe(404);
    expect(Schema.decodeUnknownSync(RoundNotFound)(res.json())).toBeInstanceOf(RoundNotFound);
  };

  it.each(endpoints)(
    'answers another user’s Round as RoundNotFound, changing nothing: %s',
    async (_name, { call }) => {
      const theirs = await seededRound();
      const before = await listedRound(theirs);
      const { cookie: mine } = await signUp(t);

      const res = await call(
        `${roundsOf(theirs.applicationId)}/${theirs.roundId}`,
        theirs.taskId,
        mine,
      );

      expectRoundNotFound(res, 'their Round');
      expect(await listedRound(theirs)).toEqual(before);
    },
  );

  it.each(endpoints)(
    'answers a path that isn’t to one of my Rounds as RoundNotFound, changing nothing: %s',
    async (_name, { call }) => {
      const round = await seededRound();
      const before = await listedRound(round);
      const other = await seededRound();
      const { cookie: theirCookie } = await signUp(t);
      const theirs = await seededRound(theirCookie);

      const paths = {
        'a missing application': `${roundsOf(MISSING_ID)}/${round.roundId}`,
        'a missing Round': `${roundsOf(round.applicationId)}/${MISSING_ID}`,
        'my Round under another of my applications': `${roundsOf(other.applicationId)}/${round.roundId}`,
        'their Round under my application': `${roundsOf(round.applicationId)}/${theirs.roundId}`,
      };

      for (const [path, url] of Object.entries(paths)) {
        expectRoundNotFound(await call(url, round.taskId, cookie), path);
      }

      expect(await listedRound(round)).toEqual(before);
      expect(await listedRound(theirs, theirCookie)).toMatchObject({ tags: ['React'] });
    },
  );

  it.each(answering)(
    'answers my Round as it is afterwards, with its prep tasks in the order added: %s',
    async (_name, endpoint, tasks) => {
      const round = await seededRound();

      const res = await endpoint.call(
        `${roundsOf(round.applicationId)}/${round.roundId}`,
        round.taskId,
        cookie,
      );

      expect(res.statusCode).toBe(endpoint.status);
      expect(() => Schema.decodeUnknownSync(Round)(res.json())).not.toThrow();
      expect(res.json<RoundJson>().prepTasks?.map((task) => task.title)).toEqual(tasks);
      expect(res.json<RoundJson>()).toEqual(await listedRound(round));
    },
  );

  it('deletes my Round', async () => {
    const round = await seededRound();

    const res = await ROUND_ENDPOINTS.delete.call(
      `${roundsOf(round.applicationId)}/${round.roundId}`,
      round.taskId,
      cookie,
    );

    expect(res.statusCode).toBe(204);
    expect(await listedRound(round)).toBeUndefined();
  });

  it('answers a new Round with no prep tasks, as every Round is answered', async () => {
    const application = await createApplication();

    const res = await addRound(application.id);

    expect(res.statusCode).toBe(201);
    expect(res.json<RoundJson>()).toMatchObject({ prepNotes: null, prepTasks: [] });
    expect([res.json<RoundJson>()]).toEqual(
      (await request('GET', roundsOf(application.id))).json<RoundJson[]>(),
    );
  });
});
