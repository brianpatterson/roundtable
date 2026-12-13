// Suggestions as personas keeps them (ADR-0124): `Suggestions.create`, called directly as the
// Connector will, its Suggestion records and their cap, and the paths that expire them (sending,
// Discard, deleting the Application, tailoring over a stray), driven through the API. The rules
// they share with the web app are in test/suggestion-rules.test.ts.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, asc, count, eq, isNotNull, sql } from 'drizzle-orm';
import { Effect, Layer, Schema } from 'effect';
import {
  ForkNotFound,
  ForkSent,
  MAX_PENDING_SUGGESTIONS,
  MAX_VERSIONS,
  TooManyVersions,
  type DocumentKind,
  type NewSuggestion,
} from '@roundtable/contract';
import { Database } from '../../platform/database/effect.js';
import { env, seedSuggestions, setupTestApp, signUp, type Json } from '#test/helpers';
import { Personas } from './personas.js';
import {
  documentForks,
  documentVersions,
  personas,
  suggestionRecords,
  suggestions,
} from './schema.js';
import {
  JobQuoteNotFound,
  MAX_SUGGESTION_RECORDS,
  SuggestionDoesNotFit,
  Suggestions,
  TooManySuggestions,
} from './suggestions.js';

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

const RESUME = 'Ada Lovelace\nLed a team of five. Shipped the analytical engine.';

function request(
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  url: string,
  payload?: Json,
  as = cookie,
) {
  return t.inject({ method, url, payload, headers: { cookie: as } });
}

/** A Persona of the user's whose drafts of both kinds are `text`. */
async function persona(name = 'Backend', text = RESUME) {
  const res = await request('POST', '/api/personas', { name });

  expect(res.statusCode).toBe(201);

  const { id } = res.json<{ id: string }>();

  for (const kind of ['resume', 'cover-letter']) {
    const saved = await request('PUT', `/api/personas/${id}/documents/${kind}`, {
      text,
      revision: 0,
    });

    expect(saved.statusCode).toBe(200);
  }

  return id;
}

async function application(personaId: string) {
  const res = await request('POST', '/api/applications', {
    company: 'Acme',
    jobTitle: 'SWE',
    status: 'saved',
    personaId,
  });

  expect(res.statusCode).toBe(201);

  return res.json<{ id: string }>().id;
}

const forkUrl = (applicationId: string, kind: DocumentKind) =>
  `/api/applications/${applicationId}/documents/${kind}/fork`;

async function tailor(applicationId: string, kind: DocumentKind = 'resume') {
  const res = await request('POST', forkUrl(applicationId, kind));

  expect(res.statusCode).toBe(201);

  return res.json<{ id: string; versionId: string }>();
}

/** A saved Application of a new Persona with a tailored resume Fork. */
async function forked() {
  const personaId = await persona();
  const applicationId = await application(personaId);
  const fork = await tailor(applicationId);

  return { personaId, applicationId, fork };
}

const item = (passage: string, changes: Partial<NewSuggestion> = {}): NewSuggestion => ({
  passage,
  replacement: `${passage}!`,
  reason: 'Stronger',
  newClaim: false,
  ...changes,
});

const layer = Suggestions.layer.pipe(
  Layer.provide(Personas.layer),
  Layer.provideMerge(Database.layer(env.DATABASE_URL)),
);

const creating = (
  owner: string,
  personaId: string,
  applicationId: string,
  items: readonly NewSuggestion[],
  jobDescription: string | null = null,
  kind: DocumentKind = 'resume',
) =>
  Suggestions.use((service) =>
    service.create(owner, personaId, applicationId, kind, jobDescription, items),
  ).pipe(Effect.provide(layer));

/** The error `create` fails with; rejects if it succeeds. */
const createError = (...args: Parameters<typeof creating>) =>
  Effect.runPromise(creating(...args).pipe(Effect.flip));

const storedSuggestions = () => t.db.select().from(suggestions).orderBy(asc(suggestions.ordinal));

const storedRecords = () =>
  t.db.select().from(suggestionRecords).orderBy(asc(suggestionRecords.passageLength));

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

describe('creating Suggestions', () => {
  it('saves them with ordinals 0–2 and pending records, and answers them in order', async () => {
    const { personaId, applicationId } = await forked();
    const description = 'We want a leader of teams.';

    const created = await seedSuggestions(
      userId,
      personaId,
      applicationId,
      'resume',
      [
        item('Ada Lovelace', { replacement: '' }),
        item('Led a team of five.', { jobQuote: 'leader of teams', newClaim: true }),
        item('Shipped', { replacement: 'Launched $& and $$' }),
      ],
      description,
    );

    expect(created).toEqual([
      {
        id: expect.any(String),
        passage: 'Ada Lovelace',
        replacement: '',
        reason: 'Stronger',
        jobQuote: null,
        newClaim: false,
        createdAt: expect.any(Date),
      },
      {
        id: expect.any(String),
        passage: 'Led a team of five.',
        replacement: 'Led a team of five.!',
        reason: 'Stronger',
        jobQuote: 'leader of teams',
        newClaim: true,
        createdAt: expect.any(Date),
      },
      {
        id: expect.any(String),
        passage: 'Shipped',
        replacement: 'Launched $& and $$',
        reason: 'Stronger',
        jobQuote: null,
        newClaim: false,
        createdAt: expect.any(Date),
      },
    ]);

    const stored = await storedSuggestions();

    expect(stored.map(({ id, ordinal }) => ({ id, ordinal }))).toEqual(
      created.map(({ id }, ordinal) => ({ id, ordinal })),
    );

    const records = await t.db.select().from(suggestionRecords);

    expect(records).toHaveLength(3);
    expect(records).toEqual(
      expect.arrayContaining(
        created.map((suggestion) =>
          expect.objectContaining({
            id: suggestion.id,
            userId,
            kind: 'resume',
            newClaim: suggestion.newClaim,
            quotedJob: suggestion.jobQuote !== null,
            passageLength: suggestion.passage.length,
            replacementLength: suggestion.replacement.length,
            createdAt: suggestion.createdAt,
            outcome: null,
            decidedAt: null,
          }),
        ),
      ),
    );
  });

  it('counts lengths as JavaScript does, in UTF-16 code units', async () => {
    const personaId = await persona('Emoji', 'Ships 🚀 fast');
    const applicationId = await application(personaId);
    await tailor(applicationId);

    await seedSuggestions(userId, personaId, applicationId, 'resume', [
      item('🚀', { replacement: '🚀🚀' }),
    ]);

    expect(await storedRecords()).toEqual([
      expect.objectContaining({ passageLength: 2, replacementLength: 4 }),
    ]);
  });

  it('is SuggestionDoesNotFit for a passage that doesn’t occur once, saving nothing', async () => {
    const { personaId, applicationId } = await forked();

    for (const passage of ['Not in it', 'a', 'led a team of five.']) {
      const error = await createError(userId, personaId, applicationId, [
        item('Ada Lovelace'),
        item(passage),
      ]);

      expect(error).toEqual(new SuggestionDoesNotFit({ index: 1 }));
    }

    expect(await storedSuggestions()).toEqual([]);
    expect(await storedRecords()).toEqual([]);
  });

  it('is JobQuoteNotFound for a quote not in the Job description, or any quote without one', async () => {
    const { personaId, applicationId } = await forked();

    expect(
      await createError(
        userId,
        personaId,
        applicationId,
        [item('Ada Lovelace', { jobQuote: 'leader' }), item('Shipped', { jobQuote: 'Leader' })],
        'We want a leader.',
      ),
    ).toEqual(new JobQuoteNotFound({ index: 1 }));
    expect(
      await createError(userId, personaId, applicationId, [
        item('Shipped', { jobQuote: 'leader' }),
      ]),
    ).toEqual(new JobQuoteNotFound({ index: 0 }));
    expect(await storedSuggestions()).toEqual([]);
    expect(await storedRecords()).toEqual([]);
  });

  it('takes a quote that occurs in the Job description more than once', async () => {
    const { personaId, applicationId } = await forked();

    const created = await seedSuggestions(
      userId,
      personaId,
      applicationId,
      'resume',
      [item('Shipped', { jobQuote: 'team' })],
      'A team player for a team.',
    );

    expect(created).toHaveLength(1);
  });

  it(`is TooManySuggestions past ${MAX_PENDING_SUGGESTIONS.resume} pending on a resume, counting only those already pending`, async () => {
    const { personaId, applicationId } = await forked();
    const eight = Array.from({ length: 8 }, () => item('Shipped'));

    await seedSuggestions(userId, personaId, applicationId, 'resume', eight);

    expect(
      await createError(userId, personaId, applicationId, [
        item('Shipped'),
        item('Shipped'),
        item('Shipped'),
      ]),
    ).toEqual(new TooManySuggestions({ max: 10, pending: 8 }));
    expect(await storedSuggestions()).toHaveLength(8);

    await seedSuggestions(userId, personaId, applicationId, 'resume', [
      item('Shipped'),
      item('Shipped'),
    ]);

    expect(await storedSuggestions()).toHaveLength(10);
  });

  it(`caps a cover letter’s Fork at ${MAX_PENDING_SUGGESTIONS['cover-letter']} pending`, async () => {
    const { personaId, applicationId } = await forked();
    await tailor(applicationId, 'cover-letter');

    const six = Array.from({ length: 6 }, () => item('Shipped'));

    expect(await createError(userId, personaId, applicationId, six, null, 'cover-letter')).toEqual(
      new TooManySuggestions({ max: 5, pending: 0 }),
    );
  });

  it('is ForkNotFound without a Fork of that kind, or with a stray only', async () => {
    const { personaId, applicationId } = await forked();

    expect(
      Schema.is(ForkNotFound)(
        await createError(
          userId,
          personaId,
          applicationId,
          [item('Shipped')],
          null,
          'cover-letter',
        ),
      ),
    ).toBe(true);

    // A cover letter Fork of another Persona: a stray, the only cover letter Fork it has.
    await strayCoverLetter(applicationId);

    expect(
      Schema.is(ForkNotFound)(
        await createError(userId, personaId, applicationId, [item('Stray')], null, 'cover-letter'),
      ),
    ).toBe(true);
    expect(await storedSuggestions()).toEqual([]);
  });

  it('is ForkSent for a Fork marked sent', async () => {
    const { personaId, applicationId, fork } = await forked();

    await t.db
      .update(documentForks)
      .set({ sentAt: new Date() })
      .where(eq(documentForks.id, fork.id));

    expect(
      Schema.is(ForkSent)(await createError(userId, personaId, applicationId, [item('Shipped')])),
    ).toBe(true);
    expect(await storedSuggestions()).toEqual([]);
  });

  it('is ForkNotFound for another user, with this user’s Persona and Application, saving nothing', async () => {
    const { personaId, applicationId } = await forked();
    const other = await signUp(t);

    expect(
      Schema.is(ForkNotFound)(
        await createError(other.user.id, personaId, applicationId, [item('Shipped')]),
      ),
    ).toBe(true);
    expect(
      Schema.is(ForkNotFound)(
        await createError(userId, crypto.randomUUID(), applicationId, [item('Shipped')]),
      ),
    ).toBe(true);
    expect(await storedSuggestions()).toEqual([]);
    expect(await storedRecords()).toEqual([]);
  });

  describe('which error comes first', () => {
    it('ForkSent before TooManySuggestions', async () => {
      const { personaId, applicationId, fork } = await forked();

      await t.db
        .update(documentForks)
        .set({ sentAt: new Date() })
        .where(eq(documentForks.id, fork.id));

      const eleven = Array.from({ length: 11 }, () => item('Not in it'));

      expect(Schema.is(ForkSent)(await createError(userId, personaId, applicationId, eleven))).toBe(
        true,
      );
    });

    it('TooManySuggestions before any item', async () => {
      const { personaId, applicationId } = await forked();
      const eleven = Array.from({ length: 11 }, () => item('Not in it'));

      expect(await createError(userId, personaId, applicationId, eleven)).toEqual(
        new TooManySuggestions({ max: 10, pending: 0 }),
      );
    });

    it('the first failing item, and in it SuggestionDoesNotFit before JobQuoteNotFound', async () => {
      const { personaId, applicationId } = await forked();

      expect(
        await createError(userId, personaId, applicationId, [
          item('Shipped', { jobQuote: 'missing' }),
          item('Not in it'),
        ]),
      ).toEqual(new JobQuoteNotFound({ index: 0 }));
      expect(
        await createError(userId, personaId, applicationId, [
          item('Not in it', { jobQuote: 'missing' }),
        ]),
      ).toEqual(new SuggestionDoesNotFit({ index: 0 }));
    });

    it('checks each passage against the Fork’s text as it is, not as earlier items would leave it', async () => {
      const { personaId, applicationId } = await forked();

      const created = await seedSuggestions(userId, personaId, applicationId, 'resume', [
        item('Shipped', { replacement: 'Built' }),
        item('Shipped', { replacement: 'Delivered' }),
      ]);

      expect(created).toHaveLength(2);
      await expect(createError(userId, personaId, applicationId, [item('Built')])).resolves.toEqual(
        new SuggestionDoesNotFit({ index: 0 }),
      );
    });
  });
});

/** `howMany` decided records of the user's, decided a second apart from the start of 2026. */
const insertDecidedRecords = (howMany: number) =>
  t.db.execute(sql`
    insert into suggestion_records
      (id, user_id, kind, new_claim, quoted_job, passage_length, replacement_length, created_at,
       outcome, decided_at)
    select gen_random_uuid(), ${userId}, 'resume', false, false, 1, 1, '2026-01-01T00:00:00Z',
      'dismissed', '2026-01-01T00:00:00Z'::timestamptz + g * interval '1 second'
    from generate_series(1, ${howMany}::int) g`);

const decidedRecords = () =>
  t.db
    .select({ count: count(), oldest: sql<Date>`min(${suggestionRecords.decidedAt})` })
    .from(suggestionRecords)
    .where(and(eq(suggestionRecords.userId, userId), isNotNull(suggestionRecords.decidedAt)));

describe(`the records cap (${MAX_SUGGESTION_RECORDS} decided)`, () => {
  it('deletes the oldest decided records past it when Suggestions are made, keeping the rest and the new pending ones', async () => {
    const { personaId, applicationId } = await forked();

    await insertDecidedRecords(MAX_SUGGESTION_RECORDS + 3);

    const created = await seedSuggestions(userId, personaId, applicationId, 'resume', [
      item('Shipped'),
    ]);

    const [decided] = await decidedRecords();

    expect(decided?.count).toBe(MAX_SUGGESTION_RECORDS);
    // The three oldest, decided at 1, 2 and 3 seconds past, are gone.
    expect(new Date(decided?.oldest ?? 0)).toEqual(new Date('2026-01-01T00:00:04Z'));

    const pending = await t.db
      .select()
      .from(suggestionRecords)
      .where(eq(suggestionRecords.id, created[0]?.id ?? ''));

    expect(pending).toEqual([expect.objectContaining({ outcome: null, decidedAt: null })]);
  });

  it('deletes nothing while another transaction holds those rows, without waiting for it', async () => {
    const { personaId, applicationId } = await forked();

    await insertDecidedRecords(MAX_SUGGESTION_RECORDS + 3);

    await t.db.transaction(async (tx) => {
      await tx
        .select({ id: suggestionRecords.id })
        .from(suggestionRecords)
        .orderBy(asc(suggestionRecords.decidedAt))
        .limit(3)
        .for('update');

      await seedSuggestions(userId, personaId, applicationId, 'resume', [item('Shipped')]);

      const [decided] = await decidedRecords();

      expect(decided?.count).toBe(MAX_SUGGESTION_RECORDS + 3);
    });
  });

  it('leaves records at the cap alone', async () => {
    const { personaId, applicationId } = await forked();

    await insertDecidedRecords(MAX_SUGGESTION_RECORDS);
    await seedSuggestions(userId, personaId, applicationId, 'resume', [item('Shipped')]);

    const [decided] = await decidedRecords();

    expect(decided?.count).toBe(MAX_SUGGESTION_RECORDS);
  });
});

describe('expiring Suggestions', () => {
  it('Discard deletes the Fork’s Suggestions and closes their records expired', async () => {
    const { personaId, applicationId } = await forked();

    await seedSuggestions(userId, personaId, applicationId, 'resume', [
      item('Shipped'),
      item('Ada Lovelace'),
    ]);

    expect((await request('DELETE', forkUrl(applicationId, 'resume'))).statusCode).toBe(204);

    await expectAllExpired(2);
  });

  it('Discard of a sent Fork is ForkSent and expires nothing', async () => {
    const { applicationId, fork } = await forked();
    const id = await insertSuggestion(fork.id, 'resume');

    await t.db
      .update(documentForks)
      .set({ sentAt: new Date() })
      .where(eq(documentForks.id, fork.id));

    expect((await request('DELETE', forkUrl(applicationId, 'resume'))).statusCode).toBe(409);
    expect((await storedSuggestions()).map((s) => s.id)).toEqual([id]);
    expect(await storedRecords()).toEqual([expect.objectContaining({ outcome: null })]);
  });

  it('deleting the Application expires every Fork’s Suggestions, a stray’s included', async () => {
    const { personaId, applicationId } = await forked();
    const strayFork = await strayCoverLetter(applicationId);

    await seedSuggestions(userId, personaId, applicationId, 'resume', [item('Shipped')]);
    await insertSuggestion(strayFork, 'cover-letter');

    expect((await request('DELETE', `/api/applications/${applicationId}`)).statusCode).toBe(204);

    await expectAllExpired(2);
  });

  it('sending expires every Fork’s Suggestions, a stray’s included, and moving back to saved brings none back', async () => {
    const { personaId, applicationId } = await forked();
    const strayFork = await strayCoverLetter(applicationId);

    await seedSuggestions(userId, personaId, applicationId, 'resume', [
      item('Shipped'),
      item('Ada Lovelace'),
    ]);
    await insertSuggestion(strayFork, 'cover-letter');

    const sent = await request('PATCH', `/api/applications/${applicationId}`, {
      status: 'applied',
    });

    expect(sent.statusCode).toBe(200);
    await expectAllExpired(3);

    const saved = await request('PATCH', `/api/applications/${applicationId}`, { status: 'saved' });

    expect(saved.statusCode).toBe(200);
    await expectAllExpired(3);
  });

  it('a send refused as TooManyVersions keeps the Suggestions and their records open', async () => {
    const { personaId, applicationId } = await forked();

    await seedSuggestions(userId, personaId, applicationId, 'resume', [
      item('Shipped'),
      item('Ada Lovelace'),
    ]);
    // The cover letter has no Version yet, so sending it would freeze one past the limit.
    await fillVersionsTo(MAX_VERSIONS);

    const sent = await request('PATCH', `/api/applications/${applicationId}`, {
      status: 'applied',
    });

    expect(sent.statusCode).toBe(400);
    expect(() => Schema.decodeUnknownSync(TooManyVersions)(sent.json())).not.toThrow();
    expect(await storedSuggestions()).toHaveLength(2);

    const records = await storedRecords();

    expect(records).toHaveLength(2);

    for (const record of records) {
      expect(record).toMatchObject({ outcome: null, decidedAt: null });
    }
  });

  it('tailoring over a stray expires the stray’s Suggestions', async () => {
    const personaId = await persona();
    const applicationId = await application(personaId);
    const strayFork = await strayCoverLetter(applicationId);

    await insertSuggestion(strayFork, 'cover-letter');
    await tailor(applicationId, 'cover-letter');

    await expectAllExpired(1);
  });

  it('a Discard while create holds the Fork waits, then closes every record expired', async () => {
    const { personaId, applicationId, fork } = await forked();
    let creatingNow: Promise<unknown> | undefined;
    let discarding: ReturnType<typeof request> | undefined;

    // The test holds the Fork's row; create queues on it first, then the Discard behind create.
    await t.db.transaction(async (tx) => {
      await tx.select().from(documentForks).where(eq(documentForks.id, fork.id)).for('update');

      creatingNow = seedSuggestions(userId, personaId, applicationId, 'resume', [
        item('Shipped'),
        item('Ada Lovelace'),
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

/** Seeds resume Versions of a new Persona until the user has `total`, across all their Personas. */
async function fillVersionsTo(total: number) {
  const filler = await persona('Filler');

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

/**
 * Leaves a stray: a cover letter Fork filed under the Application of a Persona that isn't its
 * own, as a Persona change racing a tailoring would. Answers its id.
 */
async function strayCoverLetter(applicationId: string) {
  const former = await persona('Former');

  const version = await request(
    'POST',
    `/api/personas/${former}/documents/cover-letter/versions`,
    {},
  );

  expect(version.statusCode).toBe(201);

  const [stray] = await t.db
    .insert(documentForks)
    .values({
      applicationId,
      personaId: former,
      versionId: version.json<{ id: string }>().id,
      kind: 'cover-letter',
      text: 'Stray text',
      revision: 1,
    })
    .returning();

  if (!stray) throw new Error('insert returned no row');

  return stray.id;
}
