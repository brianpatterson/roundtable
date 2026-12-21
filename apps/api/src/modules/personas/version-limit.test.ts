// The limit on a user's Versions (`MAX_VERSIONS`), across all their Personas and both kinds of
// Document: every way a new Version is frozen (saving a version, sending an Application, tailoring
// a Fork) is refused past it, and leaves nothing behind; a draft equal to its latest Version still
// reuses it. Driven through the API, with Versions seeded directly in the table.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { count, eq, TransactionRollbackError } from 'drizzle-orm';
import { Schema } from 'effect';
import { MAX_VERSIONS, TooManyVersions, type DocumentKind } from '@roundtable/contract';
import { setupTestApp, signUp, type InjectResponse, type Json } from '#test/helpers';
import { documentForks, documentVersions, personas } from './schema.js';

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

const documentUrl = (personaId: string, kind: DocumentKind) =>
  `/api/personas/${personaId}/documents/${kind}`;

const versionsUrl = (personaId: string, kind: DocumentKind) =>
  `${documentUrl(personaId, kind)}/versions`;

async function createPersona(name: string, as = cookie) {
  const res = await request('POST', '/api/personas', { name }, as);

  expect(res.statusCode).toBe(201);

  return res.json<{ id: string }>().id;
}

/** Saves the Persona's draft of `kind` as `text`, from the revision it's at now. */
async function write(personaId: string, kind: DocumentKind, text: string, as = cookie) {
  const { revision } = (await request('GET', documentUrl(personaId, kind), undefined, as)).json<{
    revision: number;
  }>();

  const res = await request('PUT', documentUrl(personaId, kind), { text, revision }, as);

  expect(res.statusCode).toBe(200);
}

/** How many Versions the user has, across all their Personas. */
async function versionCount(owner = userId) {
  const [row] = await t.db
    .select({ n: count() })
    .from(documentVersions)
    .innerJoin(personas, eq(personas.id, documentVersions.personaId))
    .where(eq(personas.userId, owner));

  return row?.n;
}

/**
 * Seeds Versions of a new Persona's resume until the user has `total`, numbered from 1 with the
 * text `Filler <n>`: its latest is `Filler <total - before>`.
 */
async function fillTo(total: number, owner = userId, as = cookie) {
  const personaId = await createPersona(`Filler ${total}`, as);
  const missing = total - ((await versionCount(owner)) ?? 0);

  await t.db.insert(documentVersions).values(
    Array.from({ length: missing }, (_, i) => ({
      personaId,
      kind: 'resume' as const,
      number: i + 1,
      text: `Filler ${i + 1}`,
    })),
  );

  return { personaId, latestText: `Filler ${missing}` };
}

/** How many of this database's connections wait on another transaction's lock. */
async function waitingOnLocks() {
  const { rows } = await t.db.$client.query<{ waiting: number }>(
    `select count(*)::int as waiting from pg_stat_activity
     where datname = current_database() and wait_event_type = 'Lock'`,
  );

  return rows[0]?.waiting;
}

const expectTooManyVersions = (res: InjectResponse) => {
  expect(res.statusCode).toBe(400);
  expect(() => Schema.decodeUnknownSync(TooManyVersions)(res.json())).not.toThrow();
};

async function createApplication(fields: { readonly [key: string]: Json }) {
  return request('POST', '/api/applications', { company: 'Acme', jobTitle: 'SWE', ...fields });
}

async function savedApplication(personaId: string) {
  const res = await createApplication({ status: 'saved', personaId });

  expect(res.statusCode).toBe(201);

  return res.json<{ id: string }>().id;
}

const forkUrl = (applicationId: string, kind: DocumentKind) =>
  `/api/applications/${applicationId}/documents/${kind}/fork`;

describe('saving a version at the limit', () => {
  it('refuses a new Version past MAX_VERSIONS, storing nothing', async () => {
    const personaId = await createPersona('Backend');

    await write(personaId, 'cover-letter', 'A new letter');
    await fillTo(MAX_VERSIONS);

    expectTooManyVersions(await request('POST', versionsUrl(personaId, 'cover-letter'), {}));
    expect(await versionCount()).toBe(MAX_VERSIONS);
  });

  it('still answers the latest Version for a draft equal to it, creating none', async () => {
    const { personaId, latestText } = await fillTo(MAX_VERSIONS);

    await write(personaId, 'resume', latestText);

    const res = await request('POST', versionsUrl(personaId, 'resume'), {});

    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ number: MAX_VERSIONS, text: latestText });
    expect(await versionCount()).toBe(MAX_VERSIONS);
  });

  it('counts only the user’s own Versions, not another user’s', async () => {
    const other = await signUp(t);

    await fillTo(MAX_VERSIONS, other.user.id, other.cookie);

    const personaId = await createPersona('Backend');

    await write(personaId, 'resume', 'Mine');

    expect((await request('POST', versionsUrl(personaId, 'resume'), {})).statusCode).toBe(201);
  });

  it('lets exactly one of two at once through, one short of the limit', async () => {
    const personaId = await createPersona('Backend');

    await write(personaId, 'resume', 'Resume');
    await write(personaId, 'cover-letter', 'Letter');
    await fillTo(MAX_VERSIONS - 1);

    const results = await Promise.all([
      request('POST', versionsUrl(personaId, 'resume'), {}),
      request('POST', versionsUrl(personaId, 'cover-letter'), {}),
    ]);

    expect(results.map((res) => res.statusCode).sort()).toEqual([201, 400]);
    expect(await versionCount()).toBe(MAX_VERSIONS);
  });

  it('makes the second of two at once wait until the first has counted and created its Version', async () => {
    const personaId = await createPersona('Backend');

    await write(personaId, 'resume', 'Resume');
    await write(personaId, 'cover-letter', 'Letter');
    await fillTo(MAX_VERSIONS - 1);

    let resume: ReturnType<typeof request> | undefined;
    let letter: ReturnType<typeof request> | undefined;
    let letterAnswered = false;

    // An uncommitted Version 1 of the resume holds the resume's save after it has counted, at its
    // insert, until this transaction rolls back. The cover letter's save, sent then, must not
    // count until the resume's has finished.
    const rolledBack = t.db.transaction(async (tx) => {
      await tx
        .insert(documentVersions)
        .values({ personaId, kind: 'resume', number: 1, text: 'Uncommitted' });

      resume = request('POST', versionsUrl(personaId, 'resume'), {});

      await expect.poll(waitingOnLocks).toBe(1);

      letter = request('POST', versionsUrl(personaId, 'cover-letter'), {});
      void letter.then(() => (letterAnswered = true));

      await expect.poll(async () => letterAnswered || (await waitingOnLocks()) === 2).toBe(true);

      tx.rollback();
    });

    await expect(rolledBack).rejects.toThrow(TransactionRollbackError);

    const refused = await letter;

    expect((await resume)?.statusCode).toBe(201);
    expect(refused?.statusCode).toBe(400);
    expect(() => Schema.decodeUnknownSync(TooManyVersions)(refused?.json())).not.toThrow();
    expect(await versionCount()).toBe(MAX_VERSIONS);
  });
});

describe('sending an Application at the limit', () => {
  it('refuses a create that sends a changed draft, creating no Application and no Version', async () => {
    const personaId = await createPersona('Backend');

    await write(personaId, 'resume', 'Resume');
    await fillTo(MAX_VERSIONS);

    expectTooManyVersions(await createApplication({ status: 'applied', personaId }));
    expect((await request('GET', '/api/applications')).json()).toEqual([]);
    expect(await versionCount()).toBe(MAX_VERSIONS);
  });

  it('still creates one sent with an unchanged draft, recording the latest Version', async () => {
    const { personaId, latestText } = await fillTo(MAX_VERSIONS);

    await write(personaId, 'resume', latestText);

    const res = await createApplication({ status: 'applied', personaId });

    expect(res.statusCode).toBe(201);

    const [latest] = await t.db
      .select({ id: documentVersions.id })
      .from(documentVersions)
      .where(eq(documentVersions.personaId, personaId))
      .orderBy(documentVersions.number)
      .offset(MAX_VERSIONS - 1);

    expect(res.json()).toMatchObject({ sentResumeId: latest?.id, sentCoverLetterId: null });
    expect(await versionCount()).toBe(MAX_VERSIONS);
  });

  it('refuses an update to sent, leaving the Application saved and its Fork unmarked', async () => {
    const personaId = await createPersona('Backend');

    await write(personaId, 'resume', 'Resume');

    const applicationId = await savedApplication(personaId);

    expect((await request('POST', forkUrl(applicationId, 'resume'))).statusCode).toBe(201);

    // The resume is sent as its Fork; the changed cover letter would need a new Version.
    await write(personaId, 'cover-letter', 'Letter');
    await fillTo(MAX_VERSIONS);

    expectTooManyVersions(
      await request('PATCH', `/api/applications/${applicationId}`, { status: 'applied' }),
    );
    expect((await request('GET', `/api/applications/${applicationId}`)).json()).toMatchObject({
      status: 'saved',
      appliedAt: null,
      sentResumeId: null,
      sentCoverLetterId: null,
    });

    const [fork] = await t.db
      .select({ sentAt: documentForks.sentAt })
      .from(documentForks)
      .where(eq(documentForks.applicationId, applicationId));

    expect(fork).toEqual({ sentAt: null });
    expect(await versionCount()).toBe(MAX_VERSIONS);
  });
});

describe('importing at the limit', () => {
  const importUrl = (personaId: string, kind: DocumentKind) =>
    `${documentUrl(personaId, kind)}/import`;

  it('refuses an import that would freeze a changed draft, leaving the draft unchanged', async () => {
    const personaId = await createPersona('Backend');

    await write(personaId, 'resume', 'Old');
    await fillTo(MAX_VERSIONS);

    const before = (await request('GET', documentUrl(personaId, 'resume'))).json<{
      revision: number;
    }>();

    expectTooManyVersions(
      await request('POST', importUrl(personaId, 'resume'), {
        text: 'New',
        revision: before.revision,
        label: 'Before import',
      }),
    );
    expect((await request('GET', documentUrl(personaId, 'resume'))).json()).toEqual(before);
    expect(await versionCount()).toBe(MAX_VERSIONS);
  });

  it('still imports over a draft equal to the latest Version, reusing it', async () => {
    const { personaId, latestText } = await fillTo(MAX_VERSIONS);

    await write(personaId, 'resume', latestText);

    const res = await request('POST', importUrl(personaId, 'resume'), {
      text: 'New',
      revision: 1,
      label: 'Before import',
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      document: { text: 'New', revision: 2 },
      version: { number: MAX_VERSIONS, label: null },
    });
    expect(await versionCount()).toBe(MAX_VERSIONS);
  });
});

describe('tailoring a Fork at the limit', () => {
  it('refuses one that would freeze a new Version, making no Fork', async () => {
    const personaId = await createPersona('Backend');

    await write(personaId, 'resume', 'Resume');

    const applicationId = await savedApplication(personaId);

    await fillTo(MAX_VERSIONS);

    expectTooManyVersions(await request('POST', forkUrl(applicationId, 'resume')));
    expect(await t.db.select().from(documentForks)).toEqual([]);
    expect(await versionCount()).toBe(MAX_VERSIONS);
  });

  it('still tailors from a draft equal to the latest Version', async () => {
    const { personaId, latestText } = await fillTo(MAX_VERSIONS);

    await write(personaId, 'resume', latestText);

    const applicationId = await savedApplication(personaId);
    const res = await request('POST', forkUrl(applicationId, 'resume'));

    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ text: latestText });
    expect(await versionCount()).toBe(MAX_VERSIONS);
  });
});
