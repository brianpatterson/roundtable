// A Round's Interview type and Skills (roadmap step 11): `skillIds` on create, and the `PUT` that
// replaces a Round's type, Skills and schedule, through the API, on the real database.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { Schema } from 'effect';
import {
  ApplicationNotFound,
  MAX_ROUND_SKILLS,
  MAX_ROUNDS,
  Round,
  RoundNotFound,
  SkillArchived,
  SkillNotFound,
  type Outcome,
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

type RoundJson = typeof Round.Encoded;

function request(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  url: string,
  payload?: Json,
  as = cookie,
) {
  return t.inject({ method, url, payload, headers: { cookie: as } });
}

/** A new Application of `as`'s, answering the path of its Rounds. */
async function createApplication(as = cookie) {
  const res = await request(
    'POST',
    '/api/applications',
    { company: 'Acme', jobTitle: 'SWE', status: 'interviewing' },
    as,
  );

  return `/api/applications/${res.json<{ id: string }>().id}/rounds`;
}

/** Adds a Round to the Application whose Rounds are at `roundsUrl`, answering the response. */
const addRound = (roundsUrl: string, payload: { readonly [key: string]: Json }, as = cookie) =>
  request('POST', roundsUrl, { interviewType: 'coding', ...payload }, as);

/** A new Round of `as`'s with `payload`, answering its path. */
async function createRound(payload: { readonly [key: string]: Json } = {}, as = cookie) {
  const roundsUrl = await createApplication(as);
  const res = await addRound(roundsUrl, payload, as);

  expect(res.statusCode).toBe(201);

  return { roundsUrl, url: `${roundsUrl}/${res.json<RoundJson>().id}` };
}

type RoundRef = Awaited<ReturnType<typeof createRound>>;

/** The Round `round` as its Application lists it. */
async function listed(round: RoundRef, as = cookie) {
  const list = await request('GET', round.roundsUrl, undefined, as);
  const found = list.json<RoundJson[]>().find((each) => round.url.endsWith(each.id));

  if (!found) throw new Error('the Round is not listed');

  return found;
}

/** A Skill of `as`'s, a subskill of `parentId` when it's given. */
async function createSkill(name: string, as = cookie, parentId?: string) {
  const res = await request(
    'POST',
    '/api/skills',
    parentId === undefined ? { name } : { name, parentId },
    as,
  );

  expect(res.statusCode).toBe(201);

  return res.json<{ id: string }>().id;
}

const archive = (skillId: string) => request('PATCH', `/api/skills/${skillId}`, { archived: true });

/** An inherited Skill made available by a new Persona based on the first Archetype. */
async function inheritedSkill() {
  const [archetype] = (await request('GET', '/api/archetypes')).json<
    { id: string; skillIds: string[] }[]
  >();

  const skillId = archetype?.skillIds[0];

  if (archetype === undefined || skillId === undefined) throw new Error('no Archetype');

  await request('POST', '/api/personas', { name: 'Engineer', archetypeIds: [archetype.id] });

  return skillId;
}

const expectSkillNotFound = (res: Awaited<ReturnType<typeof request>>) => {
  expect(res.statusCode).toBe(404);
  expect(Schema.decodeUnknownSync(SkillNotFound)(res.json())).toBeInstanceOf(SkillNotFound);
};

const expectSkillArchived = (res: Awaited<ReturnType<typeof request>>) => {
  expect(res.statusCode).toBe(409);
  expect(Schema.decodeUnknownSync(SkillArchived)(res.json())).toBeInstanceOf(SkillArchived);
};

describe('a new Round’s Skills', () => {
  it('stores the Skills, subskills and inherited Skills sent, in that order', async () => {
    const roundsUrl = await createApplication();
    const inherited = await inheritedSkill();
    const design = await createSkill('System design');
    const caching = await createSkill('Caching', cookie, await createSkill('Backend'));

    const res = await addRound(roundsUrl, { skillIds: [caching, inherited, design] });

    expect(res.statusCode).toBe(201);
    expect(res.json<RoundJson>().skillIds).toEqual([caching, inherited, design]);
    expect(Schema.decodeUnknownSync(Round)(res.json()).skillIds).toEqual([
      caching,
      inherited,
      design,
    ]);
    expect((await request('GET', roundsUrl)).json<RoundJson[]>()).toEqual([res.json()]);
  });

  it('names none when it is sent none, or an empty list', async () => {
    const roundsUrl = await createApplication();

    const payloads: { readonly [key: string]: Json }[] = [{}, { skillIds: [] }];

    for (const payload of payloads) {
      const res = await addRound(roundsUrl, payload);

      expect(res.statusCode).toBe(201);
      expect(res.json<RoundJson>().skillIds).toEqual([]);
    }
  });

  it('refuses a Skill that doesn’t exist, adding no Round', async () => {
    const roundsUrl = await createApplication();
    const skillId = await createSkill('System design');

    expectSkillNotFound(await addRound(roundsUrl, { skillIds: [skillId, randomUUID()] }));
    expect((await request('GET', roundsUrl)).json()).toEqual([]);
  });

  it('refuses an archived Skill, or a subskill of one: 409 SkillArchived, adding no Round', async () => {
    const roundsUrl = await createApplication();
    const archived = await createSkill('Old skill');
    const under = await createSkill('Under it', cookie, archived);

    await archive(archived);

    for (const skillId of [archived, under]) {
      expectSkillArchived(await addRound(roundsUrl, { skillIds: [skillId] }));
    }

    expect((await request('GET', roundsUrl)).json()).toEqual([]);
  });

  it('answers a missing Application before a bad Skill', async () => {
    const res = await addRound(`/api/applications/${randomUUID()}/rounds`, {
      skillIds: [randomUUID()],
    });

    expect(res.statusCode).toBe(404);
    expect(Schema.decodeUnknownSync(ApplicationNotFound)(res.json())).toBeInstanceOf(
      ApplicationNotFound,
    );
  });

  it(`answers a bad Skill before the limit, on an Application with ${MAX_ROUNDS} Rounds`, async () => {
    const roundsUrl = await createApplication();
    const applicationId = roundsUrl.split('/')[3] ?? '';

    await t.db.insert(rounds).values(
      Array.from({ length: MAX_ROUNDS }, () => ({
        applicationId,
        interviewType: 'coding' as const,
      })),
    );

    expectSkillNotFound(await addRound(roundsUrl, { skillIds: [randomUUID()] }));
  });

  it(`refuses more than ${MAX_ROUND_SKILLS} Skills, a malformed id or null with 400`, async () => {
    const roundsUrl = await createApplication();

    const ids = await Promise.all(
      Array.from({ length: MAX_ROUND_SKILLS + 1 }, (_, i) => createSkill(`Skill ${i}`)),
    );

    expect(
      (await addRound(roundsUrl, { skillIds: ids.slice(0, MAX_ROUND_SKILLS) })).statusCode,
    ).toBe(201);

    for (const skillIds of [ids, ['abc'], null]) {
      expect((await addRound(roundsUrl, { skillIds })).statusCode).toBe(400);
    }

    expect((await request('GET', roundsUrl)).json()).toHaveLength(1);
  });
});

// A Round names a whole Skill or some of its subskills (this module's rule): sent both, the
// subskills go.
describe('a whole Skill and its subskills', () => {
  it('drops the subskills of a whole Skill sent with them, wherever they come, keeping the rest in order', async () => {
    const roundsUrl = await createApplication();
    const backend = await createSkill('Backend');
    const caching = await createSkill('Caching', cookie, backend);
    const queues = await createSkill('Queues', cookie, backend);
    const frontend = await createSkill('Frontend');
    const css = await createSkill('CSS', cookie, frontend);

    const res = await addRound(roundsUrl, { skillIds: [caching, css, backend, queues] });

    expect(res.statusCode).toBe(201);
    expect(res.json<RoundJson>().skillIds).toEqual([css, backend]);
  });

  it('keeps one id for a node sent twice, the first sent', async () => {
    const roundsUrl = await createApplication();
    const inherited = await inheritedSkill();
    const mine = await createSkill('Mine');

    await request('PATCH', `/api/skills/${mine}`, { standsFor: inherited });

    const res = await addRound(roundsUrl, { skillIds: [mine, inherited] });

    expect(res.json<RoundJson>().skillIds).toEqual([mine]);
  });

  it('drops the subskills of a matched Skill whichever of its ids is sent', async () => {
    const inherited = await inheritedSkill();
    const mine = await createSkill('Mine');
    const under = await createSkill('Under it', cookie, inherited);

    await request('PATCH', `/api/skills/${mine}`, { standsFor: inherited });

    for (const whole of [mine, inherited]) {
      const res = await addRound(await createApplication(), { skillIds: [under, whole] });

      expect(res.statusCode, whole).toBe(201);
      expect(res.json<RoundJson>().skillIds, whole).toEqual([whole]);
    }
  });

  it('drops them on a change too', async () => {
    const round = await createRound();
    const backend = await createSkill('Backend');
    const caching = await createSkill('Caching', cookie, backend);

    const res = await request('PUT', round.url, {
      interviewType: 'system_design',
      skillIds: [backend, caching],
    });

    expect(res.json<RoundJson>().skillIds).toEqual([backend]);
  });
});

describe('changing a Round', () => {
  it('replaces its Interview type, Skills and schedule, answering it as it is listed', async () => {
    const round = await createRound({ startsAt: '2026-11-25T15:30:00.000Z', durationMinutes: 45 });
    const skillId = await createSkill('Design patterns');

    const res = await request('PUT', round.url, {
      interviewType: 'low_level_design',
      skillIds: [skillId],
      dueOn: '2026-12-01',
    });

    expect(res.statusCode).toBe(200);
    expect(res.json<RoundJson>()).toMatchObject({
      interviewType: 'low_level_design',
      skillIds: [skillId],
      startsAt: null,
      durationMinutes: null,
      dueOn: '2026-12-01',
    });
    expect(() => Schema.decodeUnknownSync(Round)(res.json())).not.toThrow();
    expect(res.json()).toEqual(await listed(round));
  });

  it('clears what isn’t sent: no Skills names none, and no schedule is not scheduled', async () => {
    const skillId = await createSkill('Algorithms');
    const round = await createRound({ skillIds: [skillId], dueOn: '2026-12-01' });

    const res = await request('PUT', round.url, { interviewType: 'algorithms' });

    expect(res.statusCode).toBe(200);
    expect(res.json<RoundJson>()).toMatchObject({
      interviewType: 'algorithms',
      skillIds: [],
      startsAt: null,
      durationMinutes: null,
      dueOn: null,
    });
  });

  it('keeps its Outcome, Self-rating, Tags, Prep notes and prep tasks, whatever the type becomes', async () => {
    const round = await createRound();

    await request('PUT', `${round.url}/outcome`, { outcome: 'passed' satisfies Outcome });
    await request('PUT', `${round.url}/rating`, { selfRating: 4, ratingNote: 'Ran long' });
    await request('POST', `${round.url}/tags`, { tag: 'React' });
    await request('PUT', `${round.url}/prep-notes`, { notes: 'Notes' });
    await request('POST', `${round.url}/prep-tasks`, { title: 'Practice' });

    const before = await listed(round);

    for (const interviewType of ['take_home', 'behavioral', 'coding']) {
      const res = await request('PUT', round.url, { interviewType });

      expect(res.statusCode, interviewType).toBe(200);
      expect(res.json<RoundJson>(), interviewType).toMatchObject({
        interviewType,
        outcome: before.outcome,
        outcomeSetByUser: true,
        selfRating: before.selfRating,
        ratingNote: before.ratingNote,
        tags: before.tags,
        prepNotes: before.prepNotes,
        prepTasks: before.prepTasks,
      });
    }
  });

  it.each([
    ['no Interview type', { dueOn: '2026-12-01' }],
    ['an Interview type outside the list', { interviewType: 'onsite' }],
    [
      'a start and a due date',
      { interviewType: 'coding', startsAt: '2026-11-25T15:30:00Z', dueOn: '2026-11-25' },
    ],
    ['a duration without a start', { interviewType: 'coding', durationMinutes: 30 }],
    [
      'a duration over 480 minutes',
      { interviewType: 'coding', startsAt: '2026-11-25T15:30:00Z', durationMinutes: 481 },
    ],
    ['a date that doesn’t exist', { interviewType: 'coding', dueOn: '2026-02-30' }],
    ['null Skills', { interviewType: 'coding', skillIds: null }],
    ['a malformed Skill id', { interviewType: 'coding', skillIds: ['abc'] }],
  ])('refuses %s with 400, changing nothing', async (_name, payload) => {
    const round = await createRound({ dueOn: '2026-12-01' });
    const before = await listed(round);

    expect((await request('PUT', round.url, payload)).statusCode).toBe(400);
    expect(await listed(round)).toEqual(before);
  });

  it(`refuses more than ${MAX_ROUND_SKILLS} Skills with 400`, async () => {
    const round = await createRound();

    const ids = await Promise.all(
      Array.from({ length: MAX_ROUND_SKILLS + 1 }, (_, i) => createSkill(`Skill ${i}`)),
    );

    const res = await request('PUT', round.url, { interviewType: 'coding', skillIds: ids });

    expect(res.statusCode).toBe(400);
    expect((await listed(round)).skillIds).toEqual([]);
  });

  it('refuses a Skill that doesn’t exist, or a newly named archived one, changing nothing', async () => {
    const skillId = await createSkill('System design');
    const archived = await createSkill('Old skill');
    const round = await createRound({ skillIds: [skillId] });

    await archive(archived);

    const before = await listed(round);

    expectSkillNotFound(
      await request('PUT', round.url, {
        interviewType: 'behavioral',
        skillIds: [skillId, randomUUID()],
      }),
    );
    expectSkillArchived(
      await request('PUT', round.url, {
        interviewType: 'behavioral',
        skillIds: [skillId, archived],
      }),
    );
    expect(await listed(round)).toEqual(before);
  });

  it('keeps a Skill the Round names already, archived since, and one nothing knows', async () => {
    const archived = await createSkill('Old skill');
    const kept = await createSkill('Kept');
    const round = await createRound({ skillIds: [archived, kept] });
    const unknown = randomUUID();
    const roundId = round.url.split('/').at(-1) ?? '';

    await archive(archived);
    await t.db
      .update(rounds)
      .set({ skillIds: [archived, unknown, kept] })
      .where(eq(rounds.id, roundId));

    const res = await request('PUT', round.url, {
      interviewType: 'coding',
      skillIds: [kept, unknown, archived],
    });

    expect(res.statusCode).toBe(200);
    expect(res.json<RoundJson>().skillIds).toEqual([kept, unknown, archived]);
  });

  it('answers a missing Round before a bad Skill', async () => {
    const { roundsUrl } = await createRound();

    const res = await request('PUT', `${roundsUrl}/${randomUUID()}`, {
      interviewType: 'coding',
      skillIds: [randomUUID()],
    });

    expect(res.statusCode).toBe(404);
    expect(Schema.decodeUnknownSync(RoundNotFound)(res.json())).toBeInstanceOf(RoundNotFound);
  });
});

// CLAUDE.md rule 8. Another user's Round is RoundNotFound on the `PUT`, as on every Round
// endpoint: rounds.test.ts pins it. Naming their Skill stores nothing.
describe('another user’s Skills on a Round', () => {
  let theirSkill: string;

  beforeEach(async () => {
    const { cookie: theirs } = await signUp(t);

    theirSkill = await createSkill('Their skill', theirs);
  });

  it('refuses one on a new Round as SkillNotFound, adding no Round', async () => {
    const roundsUrl = await createApplication();

    expectSkillNotFound(await addRound(roundsUrl, { skillIds: [theirSkill] }));
    expect((await request('GET', roundsUrl)).json()).toEqual([]);
  });

  it('refuses one on a change as SkillNotFound, changing nothing', async () => {
    const round = await createRound();
    const before = await listed(round);

    expectSkillNotFound(
      await request('PUT', round.url, { interviewType: 'behavioral', skillIds: [theirSkill] }),
    );
    expect(await listed(round)).toEqual(before);
  });
});
