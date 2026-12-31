// Suggestions as personas keeps them (ADR-0124): `Suggestions.create`, called directly as the
// Connector will, its Suggestion records and their cap. The paths that expire them (sending,
// Discard, deleting the Application, tailoring over a stray) and the errors of the Fork they're on
// are the Fork lifecycle's, in forks.test.ts. The rules they share with the web app are in
// test/suggestion-rules.test.ts.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, asc, count, eq, isNotNull, sql } from 'drizzle-orm';
import { Cause, Effect, ErrorReporter, Exit, Layer, Schema } from 'effect';
import {
  ForkSent,
  MAX_PENDING_SUGGESTIONS,
  type DocumentKind,
  type NewSuggestion,
} from '@roundtable/contract';
import { Database } from '../../platform/database/effect.js';
import {
  env,
  seedSuggestions,
  setupTestApp,
  signUp,
  suggestionRecords as suggestionRecordsOf,
  type Json,
} from '#test/helpers';
import { Archetypes } from './archetypes.js';
import { ARCHETYPE_FILES } from './archetypes/index.js';
import { Personas } from './personas.js';
import { documentForks, suggestionRecords, suggestions } from './schema.js';
import {
  CannotReplace,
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
  Layer.provide(Personas.layer.pipe(Layer.provide(Archetypes.layer(ARCHETYPE_FILES)))),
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
        replaced: null,
        jobQuoteChecked: true,
        createdAt: expect.any(Date),
      },
      {
        id: expect.any(String),
        passage: 'Led a team of five.',
        replacement: 'Led a team of five.!',
        reason: 'Stronger',
        jobQuote: 'leader of teams',
        newClaim: true,
        replaced: null,
        jobQuoteChecked: true,
        createdAt: expect.any(Date),
      },
      {
        id: expect.any(String),
        passage: 'Shipped',
        replacement: 'Launched $& and $$',
        reason: 'Stronger',
        jobQuote: null,
        newClaim: false,
        replaced: null,
        jobQuoteChecked: true,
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

  it('is JobQuoteNotFound for a quote not in the quotable text word for word', async () => {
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
    expect(await storedSuggestions()).toEqual([]);
    expect(await storedRecords()).toEqual([]);
  });

  it('takes any quote as given with nothing quotable, and marks only quoted ones unchecked', async () => {
    const { personaId, applicationId } = await forked();

    const created = await seedSuggestions(userId, personaId, applicationId, 'resume', [
      item('Shipped', { jobQuote: 'leader' }),
      item('Ada Lovelace'),
    ]);

    expect(created).toEqual([
      expect.objectContaining({ jobQuote: 'leader', jobQuoteChecked: false }),
      expect.objectContaining({ jobQuote: null, jobQuoteChecked: true }),
    ]);
    expect((await storedSuggestions()).map((row) => row.jobQuoteChecked)).toEqual([false, true]);
  });

  it('marks a quote checked against quotable text', async () => {
    const { personaId, applicationId } = await forked();

    const created = await seedSuggestions(
      userId,
      personaId,
      applicationId,
      'resume',
      [item('Shipped', { jobQuote: 'leader' })],
      'We want a leader.',
    );

    expect(created).toEqual([expect.objectContaining({ jobQuoteChecked: true })]);
  });

  it('saves nothing and answers none for no items', async () => {
    const { personaId, applicationId } = await forked();

    expect(await Effect.runPromise(creating(userId, personaId, applicationId, []))).toEqual({
      saved: [],
      pending: 0,
    });
    expect(await storedSuggestions()).toEqual([]);
    expect(await storedRecords()).toEqual([]);
  });

  it('answers how many are pending once it has saved, those already pending included', async () => {
    const { personaId, applicationId } = await forked();

    await seedSuggestions(userId, personaId, applicationId, 'resume', [
      item('Ada Lovelace'),
      item('Shipped'),
    ]);

    const created = await Effect.runPromise(
      creating(userId, personaId, applicationId, [item('Led a team of five.')]),
    );

    expect(created.saved).toHaveLength(1);
    expect(created.pending).toBe(3);
    expect((await Effect.runPromise(creating(userId, personaId, applicationId, []))).pending).toBe(
      3,
    );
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

  // Its Fork's errors (ForkNotFound, a stray, ForkSent, another user's Persona) are the Fork
  // lifecycle's, in forks.test.ts.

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
        await createError(
          userId,
          personaId,
          applicationId,
          [item('Shipped', { jobQuote: 'missing' }), item('Not in it')],
          'We want a leader.',
        ),
      ).toEqual(new JobQuoteNotFound({ index: 0 }));
      expect(
        await createError(
          userId,
          personaId,
          applicationId,
          [item('Not in it', { jobQuote: 'missing' })],
          'We want a leader.',
        ),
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

/** The Fork's pending Suggestions, as `Suggestions.list` answers them. */
const listed = (personaId: string, applicationId: string, kind: DocumentKind = 'resume') =>
  Effect.runPromise(
    Suggestions.use((service) => service.list(userId, personaId, applicationId, kind)).pipe(
      Effect.provide(layer),
    ),
  );

/** The records of `ids`, in that order. */
const recordsOf = (...ids: string[]) =>
  suggestionRecordsOf(t, ids).then((records) =>
    records.map(({ outcome, decidedAt }) => ({ outcome, decided: decidedAt !== null })),
  );

describe('replacing Suggestions (ADR-0129)', () => {
  it('deletes the old one, closes its record replaced, and saves the new one with what the old one said', async () => {
    const { personaId, applicationId } = await forked();

    const [kept, old] = await seedSuggestions(userId, personaId, applicationId, 'resume', [
      item('Ada Lovelace'),
      item('Shipped', { replacement: 'Built' }),
    ]);

    const created = await Effect.runPromise(
      creating(userId, personaId, applicationId, [
        item('Shipped the analytical engine.', { replaces: old?.id }),
        item('Led a team of five.'),
      ]),
    );

    expect(created.pending).toBe(3);
    expect(created.saved).toEqual([
      expect.objectContaining({
        passage: 'Shipped the analytical engine.',
        replaced: { id: old?.id, passage: 'Shipped', replacement: 'Built' },
      }),
      expect.objectContaining({ passage: 'Led a team of five.', replaced: null }),
    ]);

    // Ordered by when it was made: after the one made before it.
    expect(await listed(personaId, applicationId)).toEqual([
      { ...kept, replaced: null },
      ...created.saved,
    ]);

    const [replacement, other] = created.saved;

    expect(await recordsOf(old?.id ?? '', replacement?.id ?? '', other?.id ?? '')).toEqual([
      { outcome: 'replaced', decided: true },
      { outcome: null, decided: false },
      { outcome: null, decided: false },
    ]);
  });

  it('takes the id in upper case as the same Suggestion', async () => {
    const { personaId, applicationId } = await forked();

    const [old] = await seedSuggestions(userId, personaId, applicationId, 'resume', [
      item('Shipped'),
    ]);

    const created = await Effect.runPromise(
      creating(userId, personaId, applicationId, [
        item('Shipped', { replaces: old?.id.toUpperCase() }),
      ]),
    );

    expect(created.saved[0]?.replaced?.id).toBe(old?.id);
    expect(created.pending).toBe(1);
  });

  it('keeps only the latest text when replacing one that itself replaced another', async () => {
    const { personaId, applicationId } = await forked();

    const [first] = await seedSuggestions(userId, personaId, applicationId, 'resume', [
      item('Shipped', { replacement: 'Built' }),
    ]);

    const [second] = await seedSuggestions(userId, personaId, applicationId, 'resume', [
      item('Shipped', { replacement: 'Delivered', replaces: first?.id }),
    ]);

    const [third] = await seedSuggestions(userId, personaId, applicationId, 'resume', [
      item('Shipped', { replacement: 'Launched', replaces: second?.id }),
    ]);

    expect(third?.replaced).toEqual({
      id: second?.id,
      passage: 'Shipped',
      replacement: 'Delivered',
    });
    expect(await listed(personaId, applicationId)).toEqual([third]);
  });

  it(`accepts ${MAX_PENDING_SUGGESTIONS.resume} replacements on a full resume, and refuses one more that isn’t`, async () => {
    const { personaId, applicationId } = await forked();

    const full = await seedSuggestions(
      userId,
      personaId,
      applicationId,
      'resume',
      Array.from({ length: 10 }, () => item('Shipped')),
    );

    const replacing = full.map(({ id }) => item('Shipped', { replaces: id }));

    expect(
      await createError(userId, personaId, applicationId, [...replacing, item('Ada Lovelace')]),
    ).toEqual(new TooManySuggestions({ max: 10, pending: 10 }));
    expect(await recordsOf(...full.map(({ id }) => id))).toEqual(
      full.map(() => ({ outcome: null, decided: false })),
    );

    const created = await Effect.runPromise(creating(userId, personaId, applicationId, replacing));

    expect(created.pending).toBe(10);
    expect(created.saved.map(({ replaced }) => replaced?.id)).toEqual(full.map(({ id }) => id));
  });

  it('is CannotReplace not_pending for a decided Suggestion, one never made, or one on the other document', async () => {
    const { personaId, applicationId } = await forked();
    await tailor(applicationId, 'cover-letter');

    const [dismissed] = await seedSuggestions(userId, personaId, applicationId, 'resume', [
      item('Shipped'),
    ]);

    const [onLetter] = await seedSuggestions(userId, personaId, applicationId, 'cover-letter', [
      item('Shipped'),
    ]);

    const dismissal = await request(
      'DELETE',
      `${forkUrl(applicationId, 'resume')}/suggestions/${dismissed?.id}`,
    );

    expect(dismissal.statusCode).toBe(204);

    for (const replaces of [dismissed?.id, crypto.randomUUID(), onLetter?.id]) {
      expect(
        await createError(userId, personaId, applicationId, [
          item('Ada Lovelace'),
          item('Shipped', { replaces }),
        ]),
      ).toEqual(new CannotReplace({ index: 1, reason: 'not_pending' }));
    }

    expect(await listed(personaId, applicationId)).toEqual([]);
    expect(await recordsOf(onLetter?.id ?? '')).toEqual([{ outcome: null, decided: false }]);
  });

  it('is CannotReplace named_twice for the later of two items naming the same Suggestion', async () => {
    const { personaId, applicationId } = await forked();

    const [old] = await seedSuggestions(userId, personaId, applicationId, 'resume', [
      item('Shipped'),
    ]);

    expect(
      await createError(userId, personaId, applicationId, [
        item('Shipped', { replaces: old?.id }),
        item('Ada Lovelace'),
        item('Shipped', { replaces: old?.id.toUpperCase() }),
      ]),
    ).toEqual(new CannotReplace({ index: 2, reason: 'named_twice' }));
    expect(await listed(personaId, applicationId)).toEqual([old]);
  });

  describe('which passages may replace one', () => {
    // RESUME: 'Ada Lovelace\nLed a team of five. Shipped the analytical engine.'
    const replacing = async (oldPassage: string, newPassage: string) => {
      const personaId = await persona(`${oldPassage} by ${newPassage}`);
      const applicationId = await application(personaId);
      await tailor(applicationId);

      const [old] = await seedSuggestions(userId, personaId, applicationId, 'resume', [
        item(oldPassage),
      ]);

      return Effect.runPromise(
        creating(userId, personaId, applicationId, [item(newPassage, { replaces: old?.id })]).pipe(
          Effect.flip,
          Effect.orElseSucceed(() => 'saved'),
        ),
      );
    };

    it('is CannotReplace elsewhere for one sharing no character of the old one’s, or only touching it', async () => {
      const elsewhere = new CannotReplace({ index: 0, reason: 'elsewhere' });

      expect(await replacing('Ada Lovelace', 'Shipped')).toEqual(elsewhere);
      expect(await replacing('Led a team of five.', ' Shipped')).toEqual(elsewhere);
    });

    it('takes one sharing even one character, or holding the old one', async () => {
      expect(await replacing('Led a team of five.', '. Shipped')).toBe('saved');
      expect(await replacing('Shipped', 'Shipped the analytical engine.')).toBe('saved');
      expect(await replacing('the analytical engine.', 'Shipped the')).toBe('saved');
    });

    it('takes any passage that fits when the old one no longer does', async () => {
      const { personaId, applicationId } = await forked();

      const [old] = await seedSuggestions(userId, personaId, applicationId, 'resume', [
        item('Shipped'),
      ]);

      const saved = await request('PUT', forkUrl(applicationId, 'resume'), {
        text: 'Ada Lovelace\nLed a team of five. Built the analytical engine.',
        revision: 1,
      });

      expect(saved.statusCode).toBe(200);

      const created = await Effect.runPromise(
        creating(userId, personaId, applicationId, [item('Ada Lovelace', { replaces: old?.id })]),
      );

      expect(created.saved[0]?.replaced?.id).toBe(old?.id);
    });
  });

  describe('which error comes first, saving and deleting nothing', () => {
    it('not_pending and named_twice, item by item, before TooManySuggestions', async () => {
      const { personaId, applicationId } = await forked();

      const [old] = await seedSuggestions(userId, personaId, applicationId, 'resume', [
        item('Shipped'),
      ]);

      const eleven = Array.from({ length: 11 }, () => item('Not in it'));

      expect(
        await createError(userId, personaId, applicationId, [
          ...eleven,
          item('Shipped', { replaces: crypto.randomUUID() }),
        ]),
      ).toEqual(new CannotReplace({ index: 11, reason: 'not_pending' }));
      expect(
        await createError(userId, personaId, applicationId, [
          item('Shipped', { replaces: old?.id }),
          item('Shipped', { replaces: old?.id }),
          item('Shipped', { replaces: crypto.randomUUID() }),
          ...eleven,
        ]),
      ).toEqual(new CannotReplace({ index: 1, reason: 'named_twice' }));
      expect(
        await createError(userId, personaId, applicationId, [
          item('Shipped', { replaces: crypto.randomUUID() }),
          item('Shipped', { replaces: old?.id }),
          item('Shipped', { replaces: old?.id }),
        ]),
      ).toEqual(new CannotReplace({ index: 0, reason: 'not_pending' }));
      expect(await listed(personaId, applicationId)).toEqual([old]);
    });

    it('TooManySuggestions before any item’s passage', async () => {
      const { personaId, applicationId } = await forked();

      const [old] = await seedSuggestions(userId, personaId, applicationId, 'resume', [
        item('Shipped'),
      ]);

      expect(
        await createError(userId, personaId, applicationId, [
          item('Ada Lovelace', { replaces: old?.id }),
          ...Array.from({ length: 10 }, () => item('Not in it')),
        ]),
      ).toEqual(new TooManySuggestions({ max: 10, pending: 1 }));
    });

    it('then, item by item, SuggestionDoesNotFit, elsewhere, JobQuoteNotFound', async () => {
      const { personaId, applicationId } = await forked();

      const [old] = await seedSuggestions(userId, personaId, applicationId, 'resume', [
        item('Shipped'),
      ]);

      const error = (...items: NewSuggestion[]) =>
        createError(userId, personaId, applicationId, items, 'We want a leader.');

      expect(await error(item('Not in it', { replaces: old?.id, jobQuote: 'missing' }))).toEqual(
        new SuggestionDoesNotFit({ index: 0 }),
      );
      expect(await error(item('Ada Lovelace', { replaces: old?.id, jobQuote: 'missing' }))).toEqual(
        new CannotReplace({ index: 0, reason: 'elsewhere' }),
      );
      expect(
        await error(
          item('Led a team of five.', { jobQuote: 'missing' }),
          item('Ada Lovelace', { replaces: old?.id }),
        ),
      ).toEqual(new JobQuoteNotFound({ index: 0 }));
      expect(
        await error(item('Led a team of five.'), item('Ada Lovelace', { replaces: old?.id })),
      ).toEqual(new CannotReplace({ index: 1, reason: 'elsewhere' }));
      expect(await listed(personaId, applicationId)).toEqual([old]);
      expect(await recordsOf(old?.id ?? '')).toEqual([{ outcome: null, decided: false }]);
    });
  });

  it("is not_pending for another user's Suggestion, which stays as it was", async () => {
    const mine = await forked();
    const me = { cookie, userId };

    // The helpers act for `cookie` and `userId`: user B's, while their Suggestion is made.
    ({
      cookie,
      user: { id: userId },
    } = await signUp(t));

    const other = await forked();

    const [their] = await seedSuggestions(userId, other.personaId, other.applicationId, 'resume', [
      item('Shipped'),
    ]);

    ({ cookie, userId } = me);

    expect(
      await createError(userId, mine.personaId, mine.applicationId, [
        item('Shipped', { replaces: their?.id }),
      ]),
    ).toEqual(new CannotReplace({ index: 0, reason: 'not_pending' }));

    expect(await storedSuggestions()).toEqual([expect.objectContaining({ id: their?.id })]);
    expect(await recordsOf(their?.id ?? '')).toEqual([{ outcome: null, decided: false }]);
  });

  it.each(['accept', 'dismiss'])(
    'lets exactly one win when the user decides (%s) the Suggestion being replaced, closing its record once',
    async (decision) => {
      for (let round = 0; round < 5; round++) {
        await t.reset();
        ({
          cookie,
          user: { id: userId },
        } = await signUp(t));

        const { personaId, applicationId } = await forked();

        const [old] = await seedSuggestions(userId, personaId, applicationId, 'resume', [
          item('Shipped', { replacement: 'Built' }),
        ]);

        const url = `${forkUrl(applicationId, 'resume')}/suggestions/${old?.id}`;

        const [decided, replaced] = await Promise.all([
          decision === 'accept'
            ? request('POST', `${url}/accept`, { revision: 1 })
            : request('DELETE', url),
          Effect.runPromiseExit(
            creating(userId, personaId, applicationId, [item('Shipped', { replaces: old?.id })]),
          ),
        ]);

        const userWon = decided.statusCode < 300;

        expect(userWon).toBe(Exit.isFailure(replaced));
        expect(await recordsOf(old?.id ?? '')).toEqual([
          {
            outcome: userWon ? (decision === 'accept' ? 'accepted' : 'dismissed') : 'replaced',
            decided: true,
          },
        ]);
        expect(await listed(personaId, applicationId)).toHaveLength(userWon ? 0 : 1);
      }
    },
  );
});

describe('its errors, as a caller handles them', () => {
  /** What an ErrorReporter (Sentry's, in production) is handed when `error` is reported. */
  const reportedFor = async (
    error: TooManySuggestions | SuggestionDoesNotFit | JobQuoteNotFound,
  ) => {
    const reported: Error[] = [];

    await Effect.runPromise(
      ErrorReporter.report(Cause.fail(error)).pipe(
        Effect.provide(
          ErrorReporter.layer([ErrorReporter.make(({ error }) => void reported.push(error))]),
        ),
      ),
    );

    return reported;
  };

  it('TooManySuggestions is caught by its tag, encodes with max and pending, and isn’t reported', async () => {
    const { personaId, applicationId } = await forked();
    const eleven = Array.from({ length: 11 }, () => item('Shipped'));

    const encoded = await Effect.runPromise(
      creating(userId, personaId, applicationId, eleven).pipe(
        Effect.catchTag('TooManySuggestions', (error) =>
          Effect.succeed(Schema.encodeSync(TooManySuggestions)(error)),
        ),
      ),
    );

    expect(encoded).toMatchObject({ max: 10, pending: 0 });
    expect(await reportedFor(new TooManySuggestions({ max: 10, pending: 0 }))).toEqual([]);
  });

  it('SuggestionDoesNotFit is caught by its tag, encodes with its index, and isn’t reported', async () => {
    const { personaId, applicationId } = await forked();

    const encoded = await Effect.runPromise(
      creating(userId, personaId, applicationId, [item('Shipped'), item('Not in it')]).pipe(
        Effect.catchTag('SuggestionDoesNotFit', (error) =>
          Effect.succeed(Schema.encodeSync(SuggestionDoesNotFit)(error)),
        ),
      ),
    );

    expect(encoded).toMatchObject({ index: 1 });
    expect(await reportedFor(new SuggestionDoesNotFit({ index: 1 }))).toEqual([]);
  });

  it('JobQuoteNotFound is caught by its tag, encodes with its index, and isn’t reported', async () => {
    const { personaId, applicationId } = await forked();

    const encoded = await Effect.runPromise(
      creating(
        userId,
        personaId,
        applicationId,
        [item('Shipped'), item('Ada Lovelace', { jobQuote: 'missing' })],
        'We want a leader.',
      ).pipe(
        Effect.catchTag('JobQuoteNotFound', (error) =>
          Effect.succeed(Schema.encodeSync(JobQuoteNotFound)(error)),
        ),
      ),
    );

    expect(encoded).toMatchObject({ index: 1 });
    expect(await reportedFor(new JobQuoteNotFound({ index: 1 }))).toEqual([]);
  });
});

/** `howMany` decided records of the user's, decided a second apart from the start of 2026. */
const insertDecidedRecords = (howMany: number, db: Pick<typeof t.db, 'execute'> = t.db) =>
  db.execute(sql`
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

  it('deletes them quickly when Postgres believes the table is empty', async () => {
    const { personaId, applicationId } = await forked();

    // What autovacuum does when it analyzes during the insert: it counts the table's pages but
    // sees none of the uncommitted rows.
    await t.db.transaction(async (tx) => {
      await insertDecidedRecords(MAX_SUGGESTION_RECORDS + 3, tx);
      await t.db.execute(sql`analyze suggestion_records`);
    });

    // Run once per row, the trim's select takes minutes here, far past the test's timeout.
    await seedSuggestions(userId, personaId, applicationId, 'resume', [item('Shipped')]);

    const [decided] = await decidedRecords();

    expect(decided?.count).toBe(MAX_SUGGESTION_RECORDS);
  });

  it('leaves records at the cap alone', async () => {
    const { personaId, applicationId } = await forked();

    await insertDecidedRecords(MAX_SUGGESTION_RECORDS);
    await seedSuggestions(userId, personaId, applicationId, 'resume', [item('Shipped')]);

    const [decided] = await decidedRecords();

    expect(decided?.count).toBe(MAX_SUGGESTION_RECORDS);
  });
});
