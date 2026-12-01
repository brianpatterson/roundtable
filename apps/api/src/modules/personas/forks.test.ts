// Forks as personas stores them (ADR-0092): the `document_forks` table, strays (a Fork whose
// Persona isn't its Application's, left by a Persona change racing a tailoring) and deleting an
// Application's Forks after the Application (ADR-0044 rule 4). Driven through the API, with the
// table read and a stray written directly. Tailoring, editing and discarding are in applications'
// forks.test.ts.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { Schema } from 'effect';
import { ForkNotFound, MAX_DOCUMENT_TEXT, type DocumentKind } from '@roundtable/contract';
import { setupTestApp, signUp, type Json } from '#test/helpers';
import { documentForks } from './schema.js';

const t = setupTestApp();
let cookie: string;

beforeAll(() => t.migrate());

beforeEach(async () => {
  await t.reset();
  ({ cookie } = await signUp(t));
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

async function personaWithResume(name: string, as = cookie) {
  const res = await request('POST', '/api/personas', { name }, as);

  expect(res.statusCode).toBe(201);

  const { id } = res.json<{ id: string }>();

  const saved = await request(
    'PUT',
    `/api/personas/${id}/documents/resume`,
    { text: `${name}'s resume`, revision: 0 },
    as,
  );

  expect(saved.statusCode).toBe(200);

  return id;
}

async function createApplication(personaId: string | null, as = cookie) {
  const res = await request(
    'POST',
    '/api/applications',
    { company: 'Acme', jobTitle: 'SWE', status: 'saved', personaId },
    as,
  );

  expect(res.statusCode).toBe(201);

  return res.json<{ id: string }>().id;
}

const forkUrl = (applicationId: string, kind: DocumentKind) =>
  `/api/applications/${applicationId}/documents/${kind}/fork`;

async function tailored(applicationId: string, as = cookie) {
  const res = await request('POST', forkUrl(applicationId, 'resume'), undefined, as);

  expect(res.statusCode).toBe(201);

  return res.json<{ id: string; versionId: string }>();
}

const storedForks = (applicationId: string) =>
  t.db.select().from(documentForks).where(eq(documentForks.applicationId, applicationId));

/**
 * Leaves a stray: a resume Fork of `strayPersonaId` filed under the Application, whose Persona is
 * another, as a Persona change racing a tailoring would.
 */
async function leaveStray(applicationId: string, strayPersonaId: string) {
  const source = await request(
    'POST',
    '/api/personas/' + strayPersonaId + '/documents/resume/versions',
    {},
  );

  expect(source.statusCode).toBe(201);

  const [stray] = await t.db
    .insert(documentForks)
    .values({
      applicationId,
      personaId: strayPersonaId,
      versionId: source.json<{ id: string }>().id,
      kind: 'resume',
      text: 'Stray text',
      revision: 1,
    })
    .returning();

  return stray;
}

const expectForkNotFound = (res: Awaited<ReturnType<typeof request>>) => {
  expect(res.statusCode).toBe(404);
  expect(() => Schema.decodeUnknownSync(ForkNotFound)(res.json())).not.toThrow();
};

describe('the document_forks table', () => {
  it('stores a tailored Fork under its Application, Persona and Version, unsent', async () => {
    const personaId = await personaWithResume('Backend');
    const applicationId = await createApplication(personaId);
    const fork = await tailored(applicationId);

    expect(await storedForks(applicationId)).toEqual([
      expect.objectContaining({
        id: fork.id,
        applicationId,
        personaId,
        versionId: fork.versionId,
        kind: 'resume',
        revision: 1,
        sentAt: null,
      }),
    ]);
  });

  it('refuses a second Fork of one kind for an Application, a revision below 1 and text over the limit', async () => {
    const personaId = await personaWithResume('Backend');
    const applicationId = await createApplication(personaId);
    const fork = await tailored(applicationId);

    const row = { applicationId, personaId, versionId: fork.versionId, kind: 'resume' as const };

    await expect(
      t.db.insert(documentForks).values({ ...row, text: 'Again', revision: 1 }),
    ).rejects.toThrow();
    await expect(
      t.db.update(documentForks).set({ revision: 0 }).where(eq(documentForks.id, fork.id)),
    ).rejects.toThrow();
    await expect(
      t.db
        .update(documentForks)
        .set({ text: 'x'.repeat(MAX_DOCUMENT_TEXT + 1) })
        .where(eq(documentForks.id, fork.id)),
    ).rejects.toThrow();
  });
});

describe('a stray', () => {
  it('is ignored by reading, editing and discarding', async () => {
    const current = await personaWithResume('Current');
    const former = await personaWithResume('Former');
    const applicationId = await createApplication(current);
    const stray = await leaveStray(applicationId, former);

    expectForkNotFound(await request('GET', forkUrl(applicationId, 'resume')));
    expectForkNotFound(
      await request('PUT', forkUrl(applicationId, 'resume'), { text: 'Edit', revision: 1 }),
    );
    expectForkNotFound(await request('DELETE', forkUrl(applicationId, 'resume')));
    expect(await storedForks(applicationId)).toEqual([
      expect.objectContaining({ id: stray?.id, text: 'Stray text', revision: 1 }),
    ]);
  });

  it('doesn’t keep the Application’s Persona from changing', async () => {
    const current = await personaWithResume('Current');
    const former = await personaWithResume('Former');
    const next = await personaWithResume('Next');
    const applicationId = await createApplication(current);
    await leaveStray(applicationId, former);

    const res = await request('PATCH', `/api/applications/${applicationId}`, { personaId: next });

    expect(res.statusCode).toBe(200);
  });

  it('is replaced by tailoring that kind, from the Application’s Persona', async () => {
    const current = await personaWithResume('Current');
    const former = await personaWithResume('Former');
    const applicationId = await createApplication(current);
    const stray = await leaveStray(applicationId, former);

    const fork = await tailored(applicationId);

    expect(fork.id).not.toBe(stray?.id);
    expect(await storedForks(applicationId)).toEqual([
      expect.objectContaining({ id: fork.id, personaId: current, text: "Current's resume" }),
    ]);
  });

  it('is replaced when it commits while a tailoring waits on it', async () => {
    const current = await personaWithResume('Current');
    const former = await personaWithResume('Former');
    const applicationId = await createApplication(current);
    const source = await request('POST', `/api/personas/${former}/documents/resume/versions`, {});
    let tailoring: ReturnType<typeof request> | undefined;

    // The stray's tailoring, of the Persona before a change, inserts first and commits only once
    // the other tailoring waits on its row.
    await t.db.transaction(async (tx) => {
      await tx.insert(documentForks).values({
        applicationId,
        personaId: former,
        versionId: source.json<{ id: string }>().id,
        kind: 'resume',
        text: 'Stray text',
        revision: 1,
      });

      tailoring = request('POST', forkUrl(applicationId, 'resume'));

      await expect
        .poll(async () => {
          const { rows } = await t.db.$client.query<{ waiting: number }>(
            `select count(*)::int as waiting from pg_stat_activity
             where datname = current_database() and wait_event_type = 'Lock'
               and query ilike 'insert into "document_forks"%'`,
          );

          return rows[0]?.waiting;
        })
        .toBe(1);
    });

    expect((await tailoring)?.statusCode).toBe(201);
    expect(await storedForks(applicationId)).toEqual([
      expect.objectContaining({ personaId: current, text: "Current's resume" }),
    ]);
  });

  it('stays when tailoring fails on an empty draft', async () => {
    const res = await request('POST', '/api/personas', { name: 'Empty' });
    const empty = res.json<{ id: string }>().id;
    const former = await personaWithResume('Former');
    const applicationId = await createApplication(empty);
    const stray = await leaveStray(applicationId, former);

    expect((await request('POST', forkUrl(applicationId, 'resume'))).statusCode).toBe(409);
    expect(await storedForks(applicationId)).toEqual([expect.objectContaining({ id: stray?.id })]);
  });
});

describe('deleting an Application', () => {
  it('deletes its Forks after it, strays included, and keeps their Versions', async () => {
    const current = await personaWithResume('Current');
    const former = await personaWithResume('Former');
    const applicationId = await createApplication(current);
    await leaveStray(applicationId, former);

    const coverLetter = await request('PUT', `/api/personas/${current}/documents/cover-letter`, {
      text: 'Dear Acme',
      revision: 0,
    });

    expect(coverLetter.statusCode).toBe(200);

    const fork = await request('POST', forkUrl(applicationId, 'cover-letter'));

    expect(fork.statusCode).toBe(201);
    expect(await storedForks(applicationId)).toHaveLength(2);

    expect((await request('DELETE', `/api/applications/${applicationId}`)).statusCode).toBe(204);

    expect(await storedForks(applicationId)).toEqual([]);
    expect(
      (await request('GET', `/api/versions/${fork.json<{ versionId: string }>().versionId}`))
        .statusCode,
    ).toBe(200);
  });

  it('leaves another user’s Forks alone', async () => {
    const other = await signUp(t, 'other@example.com');
    const theirPersona = await personaWithResume('Theirs', other.cookie);
    const theirs = await createApplication(theirPersona, other.cookie);
    await tailored(theirs, other.cookie);

    expect((await request('DELETE', `/api/applications/${theirs}`)).statusCode).toBe(404);
    expect(await storedForks(theirs)).toHaveLength(1);
  });
});
