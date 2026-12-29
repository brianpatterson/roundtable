// Forks as personas stores them (ADR-0092): the `document_forks` table, strays (a Fork whose
// Persona isn't its Application's, left by a Persona change racing a tailoring) and deleting an
// Application's Forks after the Application (ADR-0044 rule 4), and sending's retries: a send or a
// move back to saved that failed between personas' write and applications' record (applications'
// sending.ts) is finished by repeating it. And a Fork's lifecycle (`ForkLifecycle`, ADR-0124): its
// owner checked and its row locked before every change, `ForkSent` refused, and every path that
// ends a Fork (Discard, tailoring over a stray, sending, deleting the Application) expiring its
// Suggestions, through Documents and Suggestions as their callers use them. Driven through the API
// and the services, with the tables read and written directly. Tailoring, editing and discarding
// are in applications' forks.test.ts, and the rest of sending in its sending.test.ts.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { asc, count, eq } from 'drizzle-orm';
import { Effect, Layer, Schema } from 'effect';
import {
  ApplicationSent,
  ForkNotFound,
  ForkSent,
  MAX_DOCUMENT_TEXT,
  MAX_VERSIONS,
  TooManyVersions,
  type DocumentKind,
  type NewSuggestion,
} from '@roundtable/contract';
import { Database } from '../../platform/database/effect.js';
import { env, seedSuggestions, setupTestApp, signUp, type Json } from '#test/helpers';
import { Archetypes } from './archetypes.js';
import { ARCHETYPE_FILES } from './archetypes/index.js';
import { Documents } from './documents.js';
import { ForkLifecycle, type Ending } from './forks.js';
import { Personas } from './personas.js';

/** The Personas service, with the Archetype files the app ships. */
const PersonasLayer = Personas.layer.pipe(Layer.provide(Archetypes.layer(ARCHETYPE_FILES)));

import {
  documentForks,
  documentVersions,
  personas,
  suggestionRecords,
  suggestions,
} from './schema.js';
import { Suggestions } from './suggestions.js';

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
          Layer.provide(PersonasLayer),
          Layer.provideMerge(Database.layer(env.DATABASE_URL)),
        ),
      ),
    ),
  );

/** `Documents.tailor` for the signed-in user's resume, as the Connector's `suggest` calls it. */
const tailorResume = (personaId: string, applicationId: string) =>
  Effect.runPromise(
    Documents.use((documents) => documents.tailor(userId, personaId, applicationId, 'resume')).pipe(
      Effect.provide(
        Documents.layer.pipe(
          Layer.provide(PersonasLayer),
          Layer.provideMerge(Database.layer(env.DATABASE_URL)),
        ),
      ),
    ),
  );

describe('whether a tailoring made its Fork', () => {
  it('says so for a new Fork, and not for the one the Application already has', async () => {
    const personaId = await personaWithResume('Backend');
    const applicationId = await createApplication(personaId);

    const made = await tailorResume(personaId, applicationId);
    const again = await tailorResume(personaId, applicationId);

    expect(made.tailored).toBe(true);
    expect(again).toEqual({ fork: made.fork, tailored: false });
  });

  it('says so for the Fork that replaces a stray', async () => {
    const current = await personaWithResume('Current');
    const former = await personaWithResume('Former');
    const applicationId = await createApplication(current);

    await leaveStray(applicationId, former);

    const replaced = await tailorResume(current, applicationId);

    expect(replaced.tailored).toBe(true);
    expect(replaced.fork.text).toBe("Current's resume");
    expect(await storedForks(applicationId)).toEqual([
      expect.objectContaining({ id: replaced.fork.id, personaId: current }),
    ]);
  });
});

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

  it('committed while a tailoring waits on it, the Fork that replaces it says it was made', async () => {
    const current = await personaWithResume('Current');
    const former = await personaWithResume('Former');
    const applicationId = await createApplication(current);
    const source = await request('POST', `/api/personas/${former}/documents/resume/versions`, {});
    let tailoring: ReturnType<typeof tailorResume> | undefined;

    await t.db.transaction(async (tx) => {
      await tx.insert(documentForks).values({
        applicationId,
        personaId: former,
        versionId: source.json<{ id: string }>().id,
        kind: 'resume',
        text: 'Stray text',
        revision: 1,
      });

      tailoring = tailorResume(current, applicationId);

      await expect.poll(waitingInserts).toBe(1);
    });

    expect(await tailoring).toEqual({
      fork: expect.objectContaining({ applicationId, text: "Current's resume" }),
      tailored: true,
    });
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

  it('the one that waited says it made none', async () => {
    const personaId = await personaWithResume('Backend');
    const applicationId = await createApplication(personaId);

    const source = await request(
      'POST',
      `/api/personas/${personaId}/documents/resume/versions`,
      {},
    );

    let tailoring: ReturnType<typeof tailorResume> | undefined;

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

      tailoring = tailorResume(personaId, applicationId);

      await expect.poll(waitingInserts).toBe(1);

      return inserted;
    });

    expect(await tailoring).toEqual({
      fork: expect.objectContaining({ id: first?.id }),
      tailored: false,
    });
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

// The Fork lifecycle (ADR-0124), through Documents and Suggestions as applications and the
// Connector call them.

const services = Layer.mergeAll(Documents.layer, Suggestions.layer).pipe(
  Layer.provide(PersonasLayer),
  Layer.provideMerge(Database.layer(env.DATABASE_URL)),
);

/** The error `effect` fails with; rejects if it succeeds. */
const failure = (effect: Effect.Effect<unknown, unknown, Documents | Suggestions>) =>
  Effect.runPromise(effect.pipe(Effect.flip, Effect.provide(services)));

const item = (passage: string): NewSuggestion => ({
  passage,
  replacement: `${passage}!`,
  reason: 'Stronger',
  newClaim: false,
});

/**
 * Every Fork method of Documents and Suggestions on the Application's resume Fork, as `owner` with
 * Persona `personaId`, naming Suggestion `id`, that would change it.
 */
const forkWrites = (owner: string, personaId: string, applicationId: string, id: string) => [
  Documents.use((documents) =>
    documents.putFork(owner, personaId, applicationId, 'resume', { text: 'Edit', revision: 1 }),
  ),
  Documents.use((documents) => documents.discardFork(owner, personaId, applicationId, 'resume')),
  Suggestions.use((service) =>
    service.create(owner, personaId, applicationId, 'resume', null, [item('resume')]),
  ),
  Suggestions.use((service) => service.accept(owner, personaId, applicationId, 'resume', id, 1)),
  Suggestions.use((service) =>
    service.acceptAll(owner, personaId, applicationId, 'resume', 1, [id], true),
  ),
  Suggestions.use((service) => service.dismiss(owner, personaId, applicationId, 'resume', id)),
];

/** Every Fork method of Documents and Suggestions, `forkWrites` and the reads. */
const forkMethods = (owner: string, personaId: string, applicationId: string, id: string) => [
  Documents.use((documents) => documents.getFork(owner, personaId, applicationId, 'resume')),
  Suggestions.use((service) => service.list(owner, personaId, applicationId, 'resume')),
  ...forkWrites(owner, personaId, applicationId, id),
];

const storedSuggestions = () => t.db.select().from(suggestions).orderBy(asc(suggestions.ordinal));

const storedRecords = () =>
  t.db.select().from(suggestionRecords).orderBy(asc(suggestionRecords.passageLength));

/** A saved Application of a new Persona with a tailored resume Fork and one pending Suggestion. */
async function withSuggestion() {
  const personaId = await personaWithResume('Backend');
  const applicationId = await createApplication(personaId);
  const fork = await tailored(applicationId);

  const [suggestion] = await seedSuggestions(userId, personaId, applicationId, 'resume', [
    item('resume'),
  ]);

  return { personaId, applicationId, fork, suggestionId: suggestion?.id ?? '' };
}

/** Writes the Persona's cover letter draft and tailors it for the Application: answers the Fork. */
async function coverLetterFork(personaId: string, applicationId: string) {
  const draft = await request('PUT', `/api/personas/${personaId}/documents/cover-letter`, {
    text: 'Dear Acme',
    revision: 0,
  });

  expect(draft.statusCode).toBe(200);

  const res = await request('POST', forkUrl(applicationId, 'cover-letter'));

  expect(res.statusCode).toBe(201);

  return res.json<{ id: string }>();
}

/** Saves a Suggestion and its pending record directly, for a Fork `create` won't reach. */
async function insertSuggestion(forkId: string, kind: DocumentKind) {
  const [saved] = await t.db
    .insert(suggestions)
    .values({ forkId, passage: 'p', replacement: 'r', reason: 'why', newClaim: false, ordinal: 0 })
    .returning();

  if (!saved) throw new Error('insert returned no row');

  await t.db.insert(suggestionRecords).values({
    id: saved.id,
    userId,
    kind,
    newClaim: false,
    quotedJob: false,
    passageLength: 1,
    replacementLength: 1,
    createdAt: saved.createdAt,
  });

  return saved.id;
}

/** Every record is closed `expired` with when, and no Suggestion is left. */
async function expectAllExpired(howMany: number) {
  expect(await storedSuggestions()).toEqual([]);

  const records = await storedRecords();

  expect(records).toHaveLength(howMany);

  for (const record of records) {
    expect(record).toMatchObject({ outcome: 'expired', decidedAt: expect.any(Date) });
  }
}

/** Seeds resume Versions of a new Persona until the user has `total`, across all their Personas. */
async function fillVersionsTo(total: number) {
  const filler = await personaWithResume('Filler');

  const [have] = await t.db
    .select({ n: count() })
    .from(documentVersions)
    .innerJoin(personas, eq(personas.id, documentVersions.personaId))
    .where(eq(personas.userId, userId));

  await t.db.insert(documentVersions).values(
    Array.from({ length: total - (have?.n ?? 0) }, (_, i) => ({
      personaId: filler,
      kind: 'resume' as const,
      number: i + 1,
      text: `Filler ${i + 1}`,
    })),
  );
}

/** How many statements wait on another transaction's lock of a `document_forks` row. */
async function waitingForkLocks() {
  const { rows } = await t.db.$client.query<{ waiting: number }>(
    `select count(*)::int as waiting from pg_stat_activity
     where datname = current_database() and wait_event_type = 'Lock'
       and query ilike '%from "document_forks"%for update%'`,
  );

  return rows[0]?.waiting;
}

describe('a Fork’s owner', () => {
  it('is checked by every Fork method: another user’s Persona, or a missing one, is ForkNotFound, changing nothing', async () => {
    const { personaId, applicationId, suggestionId } = await withSuggestion();
    const other = await signUp(t, 'other@example.com');
    const forksBefore = await storedForks(applicationId);
    const recordsBefore = await storedRecords();

    for (const [owner, persona] of [
      [other.user.id, personaId],
      [userId, crypto.randomUUID()],
    ] as const) {
      for (const method of forkMethods(owner, persona, applicationId, suggestionId)) {
        expect(Schema.is(ForkNotFound)(await failure(method))).toBe(true);
      }
    }

    expect(await storedForks(applicationId)).toEqual(forksBefore);
    expect((await storedSuggestions()).map(({ id }) => id)).toEqual([suggestionId]);
    expect(await storedRecords()).toEqual(recordsBefore);
  });
});

describe('locking a Fork to change it', () => {
  it('is ForkNotFound without a Fork of that kind, or with a stray only, changing nothing', async () => {
    const current = await personaWithResume('Current');
    const former = await personaWithResume('Former');
    const applicationId = await createApplication(current);

    for (const method of forkWrites(userId, current, applicationId, crypto.randomUUID())) {
      expect(Schema.is(ForkNotFound)(await failure(method))).toBe(true);
    }

    const stray = await leaveStray(applicationId, former);
    const id = await insertSuggestion(stray?.id ?? '', 'resume');

    for (const method of forkWrites(userId, current, applicationId, id)) {
      expect(Schema.is(ForkNotFound)(await failure(method))).toBe(true);
    }

    expect(await storedForks(applicationId)).toEqual([
      expect.objectContaining({ id: stray?.id, text: 'Stray text', revision: 1 }),
    ]);
    expect((await storedSuggestions()).map((s) => s.id)).toEqual([id]);
    expect(await storedRecords()).toEqual([expect.objectContaining({ outcome: null })]);
  });

  it('is ForkSent for a Fork marked sent, on every write, changing nothing', async () => {
    const { personaId, applicationId, fork, suggestionId } = await withSuggestion();

    await markSent(applicationId, new Date('2026-12-01T00:00:00Z'));

    const before = await storedForks(applicationId);

    for (const method of forkWrites(userId, personaId, applicationId, suggestionId)) {
      expect(Schema.is(ForkSent)(await failure(method))).toBe(true);
    }

    expect(await storedForks(applicationId)).toEqual(before);
    expect(before).toEqual([expect.objectContaining({ id: fork.id, revision: 1 })]);
    expect((await storedSuggestions()).map((s) => s.id)).toEqual([suggestionId]);
    expect(await storedRecords()).toEqual([
      expect.objectContaining({ id: suggestionId, outcome: null, decidedAt: null }),
    ]);
  });
});

describe('ending a Fork expires its Suggestions', () => {
  it('Discard deletes the Fork’s Suggestions and closes their records expired', async () => {
    const { personaId, applicationId } = await withSuggestion();

    await seedSuggestions(userId, personaId, applicationId, 'resume', [item('Backend')]);

    expect((await request('DELETE', forkUrl(applicationId, 'resume'))).statusCode).toBe(204);

    expect(await storedForks(applicationId)).toEqual([]);
    await expectAllExpired(2);
  });

  it('deleting the Application expires every Fork’s Suggestions, a stray’s included', async () => {
    const current = await personaWithResume('Current');
    const former = await personaWithResume('Former');
    const applicationId = await createApplication(current);
    const stray = await leaveStray(applicationId, former);
    await coverLetterFork(current, applicationId);

    await seedSuggestions(userId, current, applicationId, 'cover-letter', [item('Dear')]);
    await insertSuggestion(stray?.id ?? '', 'resume');

    expect((await request('DELETE', `/api/applications/${applicationId}`)).statusCode).toBe(204);

    expect(await storedForks(applicationId)).toEqual([]);
    await expectAllExpired(2);
  });

  it('sending expires every Fork’s Suggestions, a stray’s included, and moving back to saved brings none back', async () => {
    const current = await personaWithResume('Current');
    const former = await personaWithResume('Former');
    const applicationId = await createApplication(current);
    const stray = await leaveStray(applicationId, former);
    await coverLetterFork(current, applicationId);

    await seedSuggestions(userId, current, applicationId, 'cover-letter', [
      item('Dear'),
      item('Acme'),
    ]);
    await insertSuggestion(stray?.id ?? '', 'resume');

    const sent = await request('PATCH', `/api/applications/${applicationId}`, {
      status: 'applied',
    });

    expect(sent.statusCode).toBe(200);
    await expectAllExpired(3);

    const saved = await request('PATCH', `/api/applications/${applicationId}`, { status: 'saved' });

    expect(saved.statusCode).toBe(200);
    await expectAllExpired(3);
  });

  it('a send refused as TooManyVersions marks nothing and keeps the Suggestions and their records open', async () => {
    const { personaId, applicationId } = await withSuggestion();

    // The cover letter has a draft but no Version yet, so sending would freeze one past the limit.
    const draft = await request('PUT', `/api/personas/${personaId}/documents/cover-letter`, {
      text: 'Dear Acme',
      revision: 0,
    });

    expect(draft.statusCode).toBe(200);

    await fillVersionsTo(MAX_VERSIONS);

    const sent = await request('PATCH', `/api/applications/${applicationId}`, {
      status: 'applied',
    });

    expect(sent.statusCode).toBe(400);
    expect(() => Schema.decodeUnknownSync(TooManyVersions)(sent.json())).not.toThrow();
    expect(await storedForks(applicationId)).toEqual([expect.objectContaining({ sentAt: null })]);
    expect(await storedSuggestions()).toHaveLength(1);
    expect(await storedRecords()).toEqual([
      expect.objectContaining({ outcome: null, decidedAt: null }),
    ]);
  });

  it('tailoring over a stray expires the stray’s Suggestions', async () => {
    const current = await personaWithResume('Current');
    const former = await personaWithResume('Former');
    const applicationId = await createApplication(current);
    const stray = await leaveStray(applicationId, former);

    await insertSuggestion(stray?.id ?? '', 'resume');
    await tailored(applicationId);

    await expectAllExpired(1);
  });

  it('a Discard while create holds the Fork waits, then closes every record expired', async () => {
    const personaId = await personaWithResume('Backend');
    const applicationId = await createApplication(personaId);
    const fork = await tailored(applicationId);
    let creatingNow: Promise<unknown> | undefined;
    let discarding: ReturnType<typeof request> | undefined;

    // The test holds the Fork's row; create queues on it first, then the Discard behind create.
    await t.db.transaction(async (tx) => {
      await tx.select().from(documentForks).where(eq(documentForks.id, fork.id)).for('update');

      creatingNow = seedSuggestions(userId, personaId, applicationId, 'resume', [
        item('resume'),
        item('Backend'),
      ]);

      await expect.poll(waitingForkLocks).toBe(1);

      discarding = request('DELETE', forkUrl(applicationId, 'resume'));

      await expect.poll(waitingForkLocks).toBe(2);
    });

    await expect(creatingNow).resolves.toHaveLength(2);
    expect((await discarding)?.statusCode).toBe(204);
    await expectAllExpired(2);
  });
});

/**
 * Locks every Fork of the Application with `ForkLifecycle.lockApplication` and ends them as
 * `ending` says, in one transaction, as Documents does: answers what `end` answers.
 */
const endApplicationsForks = (applicationId: string, ending: Ending) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const db = yield* Database;
      const forks = yield* ForkLifecycle;

      return yield* db.transaction((tx) =>
        Effect.gen(function* () {
          const locked = yield* forks.lockApplication(tx, userId, applicationId);

          return yield* forks.end(tx, locked, ending);
        }),
      );
    }).pipe(
      Effect.orDie,
      Effect.provide(
        ForkLifecycle.layer.pipe(
          Layer.provide(PersonasLayer),
          Layer.provideMerge(Database.layer(env.DATABASE_URL)),
        ),
      ),
    ),
  );

describe('ending an Application’s Forks', () => {
  it('answers no Forks when deleting them, strays included', async () => {
    const current = await personaWithResume('Current');
    const former = await personaWithResume('Former');
    const applicationId = await createApplication(current);
    await leaveStray(applicationId, former);
    await coverLetterFork(current, applicationId);

    expect(await endApplicationsForks(applicationId, 'delete')).toEqual([]);
    expect(await storedForks(applicationId)).toEqual([]);
  });

  it('answers the Persona’s Forks it marked sent when sending, and leaves the stray unmarked', async () => {
    const current = await personaWithResume('Current');
    const former = await personaWithResume('Former');
    const applicationId = await createApplication(current);
    const stray = await leaveStray(applicationId, former);
    const fork = await coverLetterFork(current, applicationId);

    expect(await endApplicationsForks(applicationId, { sentWith: current })).toEqual([
      {
        personaId: current,
        fork: expect.objectContaining({ id: fork.id, sentAt: expect.any(Date) }),
      },
    ]);
    expect(await storedForks(applicationId)).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: stray?.id, sentAt: null })]),
    );
  });
});
