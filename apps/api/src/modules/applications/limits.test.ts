// The limits on a user's Applications (`MAX_APPLICATIONS`) and on an Application's Rounds
// (`MAX_ROUNDS`): past them, a create is refused and nothing is stored. Driven through the API,
// with rows seeded directly in the tables.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { count, eq, sql } from 'drizzle-orm';
import { Schema } from 'effect';
import {
  MAX_APPLICATIONS,
  MAX_ROUNDS,
  TooManyApplications,
  TooManyRounds,
} from '@roundtable/contract';
import { setupTestApp, signUp, type InjectResponse, type Json } from '#test/helpers';
import { applications, rounds } from './schema.js';

const t = setupTestApp();
let cookie: string;
let userId: string;

beforeAll(() => t.migrate());

beforeEach(async () => {
  await t.reset();
  ({
    cookie,
    user: { id: userId },
  } = await signUp(t));
});

afterAll(() => t.close());

function request(
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  url: string,
  payload?: Json,
  as = cookie,
) {
  return t.inject({ method, url, payload, headers: { cookie: as } });
}

const create = (fields: { readonly [key: string]: Json } = {}, as = cookie) =>
  request('POST', '/api/applications', { company: 'Acme', jobTitle: 'SWE', ...fields }, as);

/** Seeds `n` saved Applications of the user's; answers their ids. */
async function seedApplications(n: number, owner = userId) {
  const rows = await t.db
    .insert(applications)
    .values(
      Array.from({ length: n }, (_, i) => ({
        userId: owner,
        company: `Company ${i + 1}`,
        jobTitle: 'SWE',
        status: 'saved' as const,
        appliedAt: null,
      })),
    )
    .returning({ id: applications.id });

  return rows.map((row) => row.id);
}

async function applicationCount(owner = userId) {
  const [row] = await t.db
    .select({ n: count() })
    .from(applications)
    .where(eq(applications.userId, owner));

  return row?.n;
}

const expectError = (
  res: InjectResponse,
  error: typeof TooManyApplications | typeof TooManyRounds,
) => {
  expect(res.statusCode).toBe(400);
  expect(() => Schema.decodeUnknownSync(error)(res.json())).not.toThrow();
};

describe('creating an Application at the limit', () => {
  it('refuses one past MAX_APPLICATIONS, storing nothing', async () => {
    await seedApplications(MAX_APPLICATIONS);

    expectError(await create(), TooManyApplications);
    expect(await applicationCount()).toBe(MAX_APPLICATIONS);
  });

  it('refuses a sent one before freezing its Persona’s drafts', async () => {
    const persona = await request('POST', '/api/personas', { name: 'Backend' });
    const personaId = persona.json<{ id: string }>().id;

    const saved = await request('PUT', `/api/personas/${personaId}/documents/resume`, {
      text: 'Resume',
      revision: 0,
    });

    expect(saved.statusCode).toBe(200);

    await seedApplications(MAX_APPLICATIONS);

    expectError(await create({ status: 'applied', personaId }), TooManyApplications);

    const versions = await request('GET', `/api/personas/${personaId}/documents/resume/versions`);

    expect(versions.json()).toEqual([]);
  });

  it('makes room for another when one is deleted', async () => {
    const [first] = await seedApplications(MAX_APPLICATIONS);

    expect((await request('DELETE', `/api/applications/${first}`)).statusCode).toBe(204);
    expect((await create()).statusCode).toBe(201);
    expect(await applicationCount()).toBe(MAX_APPLICATIONS);
  });

  it('counts only the user’s own Applications, not another user’s', async () => {
    const other = await signUp(t);

    await seedApplications(MAX_APPLICATIONS, other.user.id);

    expect((await create()).statusCode).toBe(201);
  });

  it('lets exactly one of two at once through, one short of the limit', async () => {
    await seedApplications(MAX_APPLICATIONS - 1);

    const results = await Promise.all([create(), create()]);

    expect(results.map((res) => res.statusCode).sort()).toEqual([201, 400]);
    expect(await applicationCount()).toBe(MAX_APPLICATIONS);
  });

  it('waits for a create holding the user’s lock, then counts what it added', async () => {
    await seedApplications(MAX_APPLICATIONS - 1);

    let creating: ReturnType<typeof create> | undefined;

    // The other create takes the user's lock and inserts the last one, committing only once this
    // create waits on the lock: it passed the first check, which can't see the uncommitted row.
    await t.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext('applications'), hashtext(${userId}))`,
      );
      await tx.insert(applications).values({
        userId,
        company: 'Other',
        jobTitle: 'SWE',
        status: 'saved',
        appliedAt: null,
      });

      creating = create();

      await expect.poll(waitingForLock).toBe(1);
    });

    expectError(await (creating ?? create()), TooManyApplications);
    expect(await applicationCount()).toBe(MAX_APPLICATIONS);
  });
});

/** How many queries wait for an advisory lock, such as a create waiting for the user's. */
async function waitingForLock() {
  const { rows } = await t.db.$client.query<{ waiting: number }>(
    `select count(*)::int as waiting from pg_locks
     where database = (select oid from pg_database where datname = current_database())
       and locktype = 'advisory' and not granted`,
  );

  return rows[0]?.waiting;
}

describe('adding a Round at the limit', () => {
  /** Seeds `n` Rounds on the Application `applicationId`. */
  const seedRounds = (applicationId: string, n: number) =>
    t.db
      .insert(rounds)
      .values(
        Array.from({ length: n }, () => ({ applicationId, interviewType: 'coding' as const })),
      );

  const roundCount = async (applicationId: string) => {
    const [row] = await t.db
      .select({ n: count() })
      .from(rounds)
      .where(eq(rounds.applicationId, applicationId));

    return row?.n;
  };

  const addRound = (applicationId: string) =>
    request('POST', `/api/applications/${applicationId}/rounds`, { interviewType: 'coding' });

  it('refuses one past MAX_ROUNDS, storing nothing', async () => {
    const [applicationId = ''] = await seedApplications(1);

    await seedRounds(applicationId, MAX_ROUNDS);

    expectError(await addRound(applicationId), TooManyRounds);
    expect(await roundCount(applicationId)).toBe(MAX_ROUNDS);
  });

  it('counts only the Application’s own Rounds, not another’s', async () => {
    const [full = '', other = ''] = await seedApplications(2);

    await seedRounds(full, MAX_ROUNDS);
    await seedRounds(other, MAX_ROUNDS - 1);

    expect((await addRound(other)).statusCode).toBe(201);
    expect(await roundCount(other)).toBe(MAX_ROUNDS);
  });
});
