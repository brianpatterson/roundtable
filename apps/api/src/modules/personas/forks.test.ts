// Forks as personas stores them (ADR-0092): the `document_forks` table, strays (a Fork whose
// Persona isn't its Application's, left by a Persona change racing a tailoring) and deleting an
// Application's Forks after the Application (ADR-0044 rule 4), and sending's retries: a send or a
// move back to saved that failed between personas' write and applications' record (applications'
// sending.ts) is finished by repeating it. Driven through the API, with the table read and written
// directly. Tailoring, editing and discarding are in applications' forks.test.ts, and the rest of
// sending in its sending.test.ts.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { Effect, Layer, Schema } from 'effect';
import {
  ApplicationSent,
  ForkNotFound,
  ForkSent,
  MAX_DOCUMENT_TEXT,
  type DocumentKind,
} from '@roundtable/contract';
import { env, setupTestApp, signUp, type Json } from '#test/helpers';
import { Database } from '../../platform/database/effect.js';
import { Documents } from './documents.js';
import { Personas } from './personas.js';
import { documentForks } from './schema.js';

const t = setupTestApp();
let cookie: string;
let userId: string;

beforeAll(() => t.migrate());

beforeEach(async () => {
  await t.reset();
  const signedUp = await signUp(t);

  cookie = signedUp.cookie;
  userId = signedUp.user.id;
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

/** How many inserts into `document_forks` wait on another transaction's lock. */
async function waitingInserts() {
  const { rows } = await t.db.$client.query<{ waiting: number }>(
    `select count(*)::int as waiting from pg_stat_activity
     where datname = current_database() and wait_event_type = 'Lock'
       and query ilike 'insert into "document_forks"%'`,
  );

  return rows[0]?.waiting;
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

/** `Documents.forkKinds` for the signed-in user, as the Connector calls it. */
const forkKinds = (owners: ReadonlyArray<{ personaId: string; applicationId: string }>) =>
  Effect.runPromise(
    Documents.use((documents) => documents.forkKinds(userId, owners)).pipe(
      Effect.provide(
        Documents.layer.pipe(
          Layer.provide(Personas.layer),
          Layer.provideMerge(Database.layer(env.DATABASE_URL)),
        ),
      ),
    ),
  );

describe('forkKinds', () => {
  it('says which kinds each Application has, leaving out one with none', async () => {
    const persona = await personaWithResume('Backend');
    const forked = await createApplication(persona);
    const bare = await createApplication(persona);

    await tailored(forked);

    const kinds = await forkKinds([
      { personaId: persona, applicationId: forked },
      { personaId: persona, applicationId: bare },
    ]);

    expect([...kinds]).toEqual([[forked, new Set(['resume'])]]);
  });

  it("counts no stray, and no Fork of another user's Persona", async () => {
    const current = await personaWithResume('Current');
    const former = await personaWithResume('Former');
    const applicationId = await createApplication(current);

    await leaveStray(applicationId, former);

    const other = await signUp(t);
    const theirs = await personaWithResume('Theirs', other.cookie);
    const theirApplication = await createApplication(theirs, other.cookie);

    await tailored(theirApplication, other.cookie);

    const kinds = await forkKinds([
      { personaId: current, applicationId },
      { personaId: theirs, applicationId: theirApplication },
    ]);

    expect(kinds.size).toBe(0);
  });

  it('answers an empty map for no Applications', async () => {
    expect((await forkKinds([])).size).toBe(0);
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

      await expect.poll(waitingInserts).toBe(1);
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

describe('two tailorings of one Persona at once', () => {
  it('both answer the Fork the first commits, while the other waits on it', async () => {
    const personaId = await personaWithResume('Backend');
    const applicationId = await createApplication(personaId);

    const source = await request(
      'POST',
      `/api/personas/${personaId}/documents/resume/versions`,
      {},
    );

    let tailoring: ReturnType<typeof request> | undefined;

    // The first tailoring inserts its Fork and commits only once the second waits on its row.
    const first = await t.db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(documentForks)
        .values({
          applicationId,
          personaId,
          versionId: source.json<{ id: string }>().id,
          kind: 'resume',
          text: "Backend's resume",
          revision: 1,
        })
        .returning();

      tailoring = request('POST', forkUrl(applicationId, 'resume'));

      await expect.poll(waitingInserts).toBe(1);

      return inserted;
    });

    const res = await tailoring;

    expect(res?.statusCode).toBe(201);
    expect(res?.json()).toMatchObject({ id: first?.id });
    expect(await storedForks(applicationId)).toEqual([
      expect.objectContaining({ id: first?.id, personaId }),
    ]);
  });
});

describe('a stray, when sending', () => {
  it('is neither marked nor recorded: the Persona’s draft is frozen instead', async () => {
    const current = await personaWithResume('Current');
    const former = await personaWithResume('Former');
    const applicationId = await createApplication(current);
    const stray = await leaveStray(applicationId, former);

    const res = await request('PATCH', `/api/applications/${applicationId}`, {
      status: 'applied',
    });

    expect(res.statusCode).toBe(200);

    const { sentResumeId } = res.json<{ sentResumeId: string }>();
    const version = await request('GET', `/api/versions/${sentResumeId}`);

    expect(version.json()).toMatchObject({ personaId: current, text: "Current's resume" });
    expect(await storedForks(applicationId)).toEqual([
      expect.objectContaining({ id: stray?.id, sentAt: null }),
    ]);
  });

  it('isn’t listed in what the Application sends', async () => {
    const current = await personaWithResume('Current');
    const former = await personaWithResume('Former');
    const applicationId = await createApplication(current);
    await leaveStray(applicationId, former);

    const res = await request('GET', `/api/applications/${applicationId}/documents`);

    expect(res.json<unknown[]>()[0]).toEqual({
      kind: 'resume',
      source: 'draft',
      personaId: current,
      versionNumber: 1,
      unchanged: false,
    });
  });
});

/** Marks the Application's Forks sent directly, as a send that failed after personas would. */
const markSent = (applicationId: string, sentAt: Date | null) =>
  t.db.update(documentForks).set({ sentAt }).where(eq(documentForks.applicationId, applicationId));

const expectError = (
  res: Awaited<ReturnType<typeof request>>,
  status: number,
  error: typeof ForkSent | typeof ApplicationSent,
) => {
  expect(res.statusCode).toBe(status);
  expect(() => Schema.decodeUnknownSync(error)(res.json())).not.toThrow();
};

describe('a send that failed after personas marked the Forks (ADR-0092)', () => {
  it('leaves them ForkSent to edit or discard on the saved Application, unchanged', async () => {
    const personaId = await personaWithResume('Backend');
    const applicationId = await createApplication(personaId);
    await tailored(applicationId);
    await markSent(applicationId, new Date('2026-12-01T00:00:00Z'));

    expectError(
      await request('PUT', forkUrl(applicationId, 'resume'), { text: 'Late', revision: 1 }),
      409,
      ForkSent,
    );
    expectError(await request('DELETE', forkUrl(applicationId, 'resume')), 409, ForkSent);
    expect(await storedForks(applicationId)).toEqual([
      expect.objectContaining({ text: "Backend's resume", revision: 1 }),
    ]);
  });

  it('is finished by sending again, which records the Fork and keeps when it was marked', async () => {
    const personaId = await personaWithResume('Backend');
    const applicationId = await createApplication(personaId);
    const fork = await tailored(applicationId);
    const markedAt = new Date('2026-12-01T00:00:00Z');
    await markSent(applicationId, markedAt);

    const res = await request('PATCH', `/api/applications/${applicationId}`, {
      status: 'applied',
    });

    expect(res.json()).toMatchObject({ status: 'applied', sentResumeId: fork.id });
    expect(await storedForks(applicationId)).toEqual([
      expect.objectContaining({ id: fork.id, sentAt: markedAt }),
    ]);
  });

  it('isn’t undone by a move to saved on the Application that reads as saved', async () => {
    const personaId = await personaWithResume('Backend');
    const applicationId = await createApplication(personaId);
    await tailored(applicationId);
    const markedAt = new Date('2026-12-01T00:00:00Z');
    await markSent(applicationId, markedAt);

    const res = await request('PATCH', `/api/applications/${applicationId}`, { status: 'saved' });

    expect(res.statusCode).toBe(200);
    expect(await storedForks(applicationId)).toEqual([
      expect.objectContaining({ sentAt: markedAt }),
    ]);
  });
});

describe('a move back to saved that failed after personas unmarked the Forks (ADR-0092)', () => {
  it('leaves them ApplicationSent to edit, and moving back to saved again finishes it', async () => {
    const personaId = await personaWithResume('Backend');
    const applicationId = await createApplication(personaId);
    const fork = await tailored(applicationId);

    const sent = await request('PATCH', `/api/applications/${applicationId}`, {
      status: 'applied',
    });

    expect(sent.json()).toMatchObject({ sentResumeId: fork.id });

    await markSent(applicationId, null);

    expectError(
      await request('PUT', forkUrl(applicationId, 'resume'), { text: 'Late', revision: 1 }),
      409,
      ApplicationSent,
    );

    const saved = await request('PATCH', `/api/applications/${applicationId}`, {
      status: 'saved',
    });

    expect(saved.json()).toMatchObject({ sentResumeId: null, sentCoverLetterId: null });
    expect(await storedForks(applicationId)).toEqual([expect.objectContaining({ sentAt: null })]);
    expect(
      (await request('PUT', forkUrl(applicationId, 'resume'), { text: 'Edited', revision: 1 }))
        .statusCode,
    ).toBe(200);
  });
});

describe('another user’s sent Application', () => {
  it('is a 404 to move back to saved, and its Forks stay marked', async () => {
    const other = await signUp(t, 'other@example.com');
    const theirPersona = await personaWithResume('Theirs', other.cookie);
    const theirs = await createApplication(theirPersona, other.cookie);
    await tailored(theirs, other.cookie);

    const sent = await request(
      'PATCH',
      `/api/applications/${theirs}`,
      { status: 'applied' },
      other.cookie,
    );

    expect(sent.statusCode).toBe(200);
    expect(
      (await request('PATCH', `/api/applications/${theirs}`, { status: 'saved' })).statusCode,
    ).toBe(404);
    expect(await storedForks(theirs)).toEqual([
      expect.objectContaining({ sentAt: expect.any(Date) }),
    ]);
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
