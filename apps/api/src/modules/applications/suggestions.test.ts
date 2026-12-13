// Deciding Suggestions over HTTP (ADR-0124): listing a Fork's, accepting one, Accept all and
// dismissing, each checked as the Fork's routes are. Suggestions are made through personas'
// `Suggestions.create` (`seedSuggestions`), as the Connector will, and their records read with SQL.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Schema } from 'effect';
import {
  ApplicationNotFound,
  ApplicationSent,
  DraftChanged,
  ForkNotFound,
  ForkSent,
  ForkTooLong,
  MAX_ACCEPT_ALL_IDS,
  MAX_DOCUMENT_TEXT,
  SuggestionNoLongerFits,
  SuggestionNotFound,
  type DocumentKind,
  type NewSuggestion,
} from '@roundtable/contract';
import {
  seedSuggestions,
  setupTestApp,
  signUp,
  suggestionRecords,
  type InjectResponse,
  type Json,
} from '#test/helpers';

const t = setupTestApp();

interface User {
  readonly cookie: string;
  readonly id: string;
}

let me: User;

beforeAll(() => t.migrate());

beforeEach(async () => {
  await t.reset();
  me = await newUser();
});

afterAll(() => t.close());

const RESUME = 'Ada Lovelace\nLed a team of five. Shipped the analytical engine.';

async function newUser(): Promise<User> {
  const { cookie, user } = await signUp(t);

  return { cookie, id: user.id };
}

function request(
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  url: string,
  payload?: Json,
  as: User = me,
) {
  return t.inject({ method, url, payload, headers: { cookie: as.cookie } });
}

/** Expects `res` to be `status` with the error `schema` decodes. */
function expectError(
  res: InjectResponse,
  status: number,
  schema: Schema.Decoder<unknown> & Schema.Top,
) {
  expect(res.statusCode).toBe(status);
  expect(() => Schema.decodeUnknownSync(schema)(res.json())).not.toThrow();
}

interface ForkJson {
  readonly id: string;
  readonly text: string;
  readonly revision: number;
  readonly updatedAt: string;
}

interface Forked {
  readonly personaId: string;
  readonly applicationId: string;
  readonly fork: ForkJson;
}

/**
 * A saved Application of a new Persona of `as`'s, whose drafts of both kinds are `text`, with a
 * tailored resume Fork at revision 1.
 */
async function forked({ as = me, text = RESUME } = {}): Promise<Forked> {
  const created = await request('POST', '/api/personas', { name: 'Backend' }, as);

  expect(created.statusCode).toBe(201);

  const personaId = created.json<{ id: string }>().id;

  for (const each of ['resume', 'cover-letter']) {
    const saved = await request(
      'PUT',
      `/api/personas/${personaId}/documents/${each}`,
      { text, revision: 0 },
      as,
    );

    expect(saved.statusCode).toBe(200);
  }

  const application = await request(
    'POST',
    '/api/applications',
    { company: 'Acme', jobTitle: 'SWE', status: 'saved', personaId },
    as,
  );

  expect(application.statusCode).toBe(201);

  const applicationId = application.json<{ id: string }>().id;
  const fork = await tailor(applicationId, 'resume', as);

  return { personaId, applicationId, fork };
}

async function tailor(applicationId: string, kind: DocumentKind, as = me) {
  const res = await request('POST', forkUrl(applicationId, kind), undefined, as);

  expect(res.statusCode).toBe(201);

  return res.json<ForkJson>();
}

const forkUrl = (applicationId: string, kind: DocumentKind) =>
  `/api/applications/${applicationId}/documents/${kind}/fork`;

const suggestionsUrl = (applicationId: string, kind: DocumentKind = 'resume') =>
  `${forkUrl(applicationId, kind)}/suggestions`;

const acceptUrl = (applicationId: string, suggestionId: string, kind: DocumentKind = 'resume') =>
  `${suggestionsUrl(applicationId, kind)}/${suggestionId}/accept`;

const acceptAllUrl = (applicationId: string, kind: DocumentKind = 'resume') =>
  `${suggestionsUrl(applicationId, kind)}/accept-all`;

const dismissUrl = (applicationId: string, suggestionId: string, kind: DocumentKind = 'resume') =>
  `${suggestionsUrl(applicationId, kind)}/${suggestionId}`;

/** The Fork as it's stored now. */
async function readFork(applicationId: string, kind: DocumentKind = 'resume', as = me) {
  const res = await request('GET', forkUrl(applicationId, kind), undefined, as);

  expect(res.statusCode).toBe(200);

  return res.json<ForkJson>();
}

/** The ids of the Fork's pending Suggestions, in Suggestion order. */
async function pendingIds(applicationId: string, kind: DocumentKind = 'resume', as = me) {
  const res = await request('GET', suggestionsUrl(applicationId, kind), undefined, as);

  expect(res.statusCode).toBe(200);

  return res.json<{ id: string }[]>().map(({ id }) => id);
}

/** Saves the Fork's text unchanged until it's at `revision`; answers it. */
async function toRevision(applicationId: string, revision: number, kind: DocumentKind = 'resume') {
  let fork = await readFork(applicationId, kind);

  while (fork.revision < revision) {
    const res = await request('PUT', forkUrl(applicationId, kind), {
      text: fork.text,
      revision: fork.revision,
    });

    expect(res.statusCode).toBe(200);
    fork = res.json<ForkJson>();
  }

  return fork;
}

const item = (passage: string, changes: Partial<NewSuggestion> = {}): NewSuggestion => ({
  passage,
  replacement: `${passage}!`,
  reason: 'Stronger',
  newClaim: false,
  ...changes,
});

interface SeedOptions {
  readonly as?: User;
  readonly kind?: DocumentKind;
}

/** Seeds `items` on `forked`'s Fork of `kind` as `as`; answers their ids in Suggestion order. */
async function seed(
  { personaId, applicationId }: Forked,
  items: readonly NewSuggestion[],
  { as = me, kind = 'resume' }: SeedOptions = {},
) {
  const created = await seedSuggestions(as.id, personaId, applicationId, kind, items);

  return created.map(({ id }) => id);
}

const open = (id: string) => ({ id, outcome: null, decidedAt: null });

const closed = (id: string, outcome: 'accepted' | 'accepted_all' | 'dismissed') => ({
  id,
  outcome,
  decidedAt: expect.any(Date),
});

/** Marks the Fork sent, as a send that failed between its two steps leaves it (ADR-0092). */
const markSent = (forkId: string) =>
  t.db.$client.query('update document_forks set sent_at = now() where id = $1', [forkId]);

describe('listing Suggestions', () => {
  it('answers the Fork’s pending Suggestions in Suggestion order, [] for none, ForkNotFound without a Fork', async () => {
    const mine = await forked();

    expect(await pendingIds(mine.applicationId)).toEqual([]);

    const ids = await seed(mine, [item('Ada Lovelace'), item('Shipped'), item('Led a team')]);
    const res = await request('GET', suggestionsUrl(mine.applicationId));

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([
      {
        id: ids[0],
        passage: 'Ada Lovelace',
        replacement: 'Ada Lovelace!',
        reason: 'Stronger',
        jobQuote: null,
        newClaim: false,
        createdAt: expect.any(String),
      },
      expect.objectContaining({ id: ids[1], passage: 'Shipped' }),
      expect.objectContaining({ id: ids[2], passage: 'Led a team' }),
    ]);

    expectError(
      await request('GET', suggestionsUrl(mine.applicationId, 'cover-letter')),
      404,
      ForkNotFound,
    );
  });

  it('answers [] on a sent Application’s Fork', async () => {
    const mine = await forked();

    await seed(mine, [item('Shipped')]);

    const sent = await request('PATCH', `/api/applications/${mine.applicationId}`, {
      status: 'applied',
    });

    expect(sent.statusCode).toBe(200);
    expect(await pendingIds(mine.applicationId)).toEqual([]);
  });
});

describe('accepting a Suggestion', () => {
  it('replaces its passage as the next revision, deletes it and closes its record accepted, in one go', async () => {
    const mine = await forked();

    const [shipped = '', other = ''] = await seed(mine, [
      item('Shipped', { replacement: 'Launched' }),
      item('Ada Lovelace'),
    ]);

    const before = await toRevision(mine.applicationId, 4);

    const res = await request('POST', acceptUrl(mine.applicationId, shipped), { revision: 4 });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      id: mine.fork.id,
      text: 'Ada Lovelace\nLed a team of five. Launched the analytical engine.',
      revision: 5,
    });
    expect(res.json<ForkJson>().updatedAt).not.toBe(before.updatedAt);
    expect(await readFork(mine.applicationId)).toEqual(res.json());
    expect(await pendingIds(mine.applicationId)).toEqual([other]);
    expect(await suggestionRecords(t, [shipped, other])).toEqual([
      closed(shipped, 'accepted'),
      open(other),
    ]);
  });

  it('is DraftChanged from a stale revision, and changes nothing', async () => {
    const mine = await forked();
    const [id = ''] = await seed(mine, [item('Shipped')]);
    const before = await toRevision(mine.applicationId, 4);

    expectError(
      await request('POST', acceptUrl(mine.applicationId, id), { revision: 3 }),
      409,
      DraftChanged,
    );
    expect(await readFork(mine.applicationId)).toEqual(before);
    expect(await pendingIds(mine.applicationId)).toEqual([id]);
    expect(await suggestionRecords(t, [id])).toEqual([open(id)]);
  });

  it('is SuggestionNoLongerFits once its passage is gone from the text, and changes nothing', async () => {
    const mine = await forked();
    const [id = ''] = await seed(mine, [item('Shipped')]);

    const edited = await request('PUT', forkUrl(mine.applicationId, 'resume'), {
      text: 'Ada Lovelace\nBuilt the analytical engine.',
      revision: 1,
    });

    expect(edited.statusCode).toBe(200);
    expectError(
      await request('POST', acceptUrl(mine.applicationId, id), { revision: 2 }),
      409,
      SuggestionNoLongerFits,
    );
    expect(await readFork(mine.applicationId)).toEqual(edited.json());
    expect(await suggestionRecords(t, [id])).toEqual([open(id)]);
  });

  it(`is ForkTooLong when the text would pass ${MAX_DOCUMENT_TEXT} characters, and changes nothing`, async () => {
    const text = `Ada ${'x'.repeat(MAX_DOCUMENT_TEXT - 4)}`;
    const mine = await forked({ text });
    const [id = ''] = await seed(mine, [item('Ada', { replacement: 'Ada Lovelace' })]);

    const res = await request('POST', acceptUrl(mine.applicationId, id), { revision: 1 });

    expect(res.statusCode).toBe(409);
    expect(Schema.decodeUnknownSync(ForkTooLong)(res.json()).max).toBe(MAX_DOCUMENT_TEXT);
    expect(await readFork(mine.applicationId)).toMatchObject({ text, revision: 1 });
    expect(await suggestionRecords(t, [id])).toEqual([open(id)]);
  });

  it('saves a replacement holding $& and $$ exactly as written', async () => {
    const mine = await forked();
    const [id = ''] = await seed(mine, [item('Shipped', { replacement: 'Built $& for $$5' })]);

    const res = await request('POST', acceptUrl(mine.applicationId, id), { revision: 1 });

    expect(res.statusCode).toBe(200);
    expect(res.json<ForkJson>().text).toBe(
      'Ada Lovelace\nLed a team of five. Built $& for $$5 the analytical engine.',
    );
  });

  it('is SuggestionNotFound for a missing one, or one on the user’s other Fork', async () => {
    const mine = await forked();
    await tailor(mine.applicationId, 'cover-letter');

    const [letter = ''] = await seed(mine, [item('Shipped')], { kind: 'cover-letter' });

    expectError(
      await request('POST', acceptUrl(mine.applicationId, crypto.randomUUID()), { revision: 1 }),
      404,
      SuggestionNotFound,
    );
    expectError(
      await request('POST', acceptUrl(mine.applicationId, letter), { revision: 1 }),
      404,
      SuggestionNotFound,
    );
    expect(await pendingIds(mine.applicationId, 'cover-letter')).toEqual([letter]);
    expect(await suggestionRecords(t, [letter])).toEqual([open(letter)]);
  });

  it('is SuggestionNotFound for another user’s Suggestion through the user’s own Application, which stays pending', async () => {
    const mine = await forked();
    const other = await newUser();
    const theirs = await forked({ as: other });
    const [id = ''] = await seed(theirs, [item('Shipped')], { as: other });

    expectError(
      await request('POST', acceptUrl(mine.applicationId, id), { revision: 1 }),
      404,
      SuggestionNotFound,
    );
    expect(await pendingIds(theirs.applicationId, 'resume', other)).toEqual([id]);
    expect(await suggestionRecords(t, [id])).toEqual([open(id)]);
    expect(await readFork(theirs.applicationId, 'resume', other)).toEqual(theirs.fork);
  });

  it('checks SuggestionNotFound before DraftChanged, and DraftChanged before SuggestionNoLongerFits', async () => {
    const mine = await forked();
    const [id = ''] = await seed(mine, [item('Shipped')]);

    await request('PUT', forkUrl(mine.applicationId, 'resume'), { text: 'Gone', revision: 1 });

    expectError(
      await request('POST', acceptUrl(mine.applicationId, crypto.randomUUID()), { revision: 1 }),
      404,
      SuggestionNotFound,
    );
    expectError(
      await request('POST', acceptUrl(mine.applicationId, id), { revision: 1 }),
      409,
      DraftChanged,
    );
  });
});

describe('Accept all', () => {
  /** A Fork at revision 4 with A, B and C pending, C a new claim. */
  async function threePending() {
    const mine = await forked();

    const ids = await seed(mine, [
      item('Ada Lovelace', { replacement: 'Ada King' }),
      item('Shipped', { replacement: 'Launched' }),
      item('Led a team of five.', { replacement: 'Led a team of fifty.', newClaim: true }),
    ]);

    await toRevision(mine.applicationId, 4);

    return { mine, ids };
  }

  it('takes what planAcceptAll takes of the ids, as one revision, leaving new claims and records open', async () => {
    const {
      mine,
      ids: [a = '', b = '', c = ''],
    } = await threePending();

    const res = await request('POST', acceptAllUrl(mine.applicationId), {
      revision: 4,
      ids: [a, b, c],
      includeNewClaims: false,
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      fork: expect.objectContaining({
        text: 'Ada King\nLed a team of five. Launched the analytical engine.',
        revision: 5,
      }),
      accepted: [a, b],
      skipped: [c],
    });
    expect(await pendingIds(mine.applicationId)).toEqual([c]);
    expect(await suggestionRecords(t, [a, b, c])).toEqual([
      closed(a, 'accepted_all'),
      closed(b, 'accepted_all'),
      open(c),
    ]);
  });

  it('takes new claims too with includeNewClaims, if they fit', async () => {
    const {
      mine,
      ids: [a = '', b = '', c = ''],
    } = await threePending();

    const res = await request('POST', acceptAllUrl(mine.applicationId), {
      revision: 4,
      ids: [c, a, b, a],
      includeNewClaims: true,
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      fork: { text: 'Ada King\nLed a team of fifty. Launched the analytical engine.', revision: 5 },
      accepted: [a, b, c],
      skipped: [],
    });
    expect(await pendingIds(mine.applicationId)).toEqual([]);
  });

  it('leaves a Suggestion made since the panel read its list pending, its record open', async () => {
    const {
      mine,
      ids: [a = '', b = '', c = ''],
    } = await threePending();

    const [d = ''] = await seed(mine, [item('analytical', { replacement: 'difference' })]);

    const res = await request('POST', acceptAllUrl(mine.applicationId), {
      revision: 4,
      ids: [a, b, c],
      includeNewClaims: true,
    });

    expect(res.json()).toMatchObject({ accepted: [a, b, c], skipped: [] });
    expect(await pendingIds(mine.applicationId)).toEqual([d]);
    expect(await suggestionRecords(t, [d])).toEqual([open(d)]);
  });

  it('ignores ids of the user’s other Fork and of another user’s, changing neither Fork', async () => {
    const mine = await forked();
    const letterFork = await tailor(mine.applicationId, 'cover-letter');
    const [letter = ''] = await seed(mine, [item('Shipped')], { kind: 'cover-letter' });
    const other = await newUser();
    const theirs = await forked({ as: other });
    const [theirId = ''] = await seed(theirs, [item('Shipped')], { as: other });

    const res = await request('POST', acceptAllUrl(mine.applicationId), {
      revision: 1,
      ids: [letter, theirId],
      includeNewClaims: true,
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ fork: mine.fork, accepted: [], skipped: [] });
    expect(await readFork(mine.applicationId)).toEqual(mine.fork);
    expect(await readFork(mine.applicationId, 'cover-letter')).toEqual(letterFork);
    expect(await readFork(theirs.applicationId, 'resume', other)).toEqual(theirs.fork);
    expect(await suggestionRecords(t, [letter, theirId])).toEqual([open(letter), open(theirId)]);
  });

  it('with nothing to accept, answers the Fork unchanged at its revision, and still checks it', async () => {
    const mine = await forked();
    const [claim = ''] = await seed(mine, [item('Shipped', { newClaim: true })]);
    const before = await toRevision(mine.applicationId, 2);

    const none = await request('POST', acceptAllUrl(mine.applicationId), {
      revision: 2,
      ids: [],
      includeNewClaims: false,
    });

    expect(none.statusCode).toBe(200);
    expect(none.json()).toEqual({ fork: before, accepted: [], skipped: [] });

    const allSkipped = await request('POST', acceptAllUrl(mine.applicationId), {
      revision: 2,
      ids: [claim],
      includeNewClaims: false,
    });

    expect(allSkipped.json()).toEqual({ fork: before, accepted: [], skipped: [claim] });
    expect(await readFork(mine.applicationId)).toEqual(before);
    expect(await suggestionRecords(t, [claim])).toEqual([open(claim)]);

    expectError(
      await request('POST', acceptAllUrl(mine.applicationId), {
        revision: 1,
        ids: [],
        includeNewClaims: false,
      }),
      409,
      DraftChanged,
    );
  });

  it('is DraftChanged from a stale revision, and changes nothing', async () => {
    const {
      mine,
      ids: [a = '', b = ''],
    } = await threePending();

    expectError(
      await request('POST', acceptAllUrl(mine.applicationId), {
        revision: 3,
        ids: [a, b],
        includeNewClaims: false,
      }),
      409,
      DraftChanged,
    );
    expect(await readFork(mine.applicationId)).toMatchObject({ revision: 4 });
    expect(await suggestionRecords(t, [a, b])).toEqual([open(a), open(b)]);
  });

  it(`is a 400 for a malformed id, or more than ${MAX_ACCEPT_ALL_IDS}`, async () => {
    const mine = await forked();

    for (const ids of [
      ['not-a-uuid'],
      Array.from({ length: MAX_ACCEPT_ALL_IDS + 1 }, () => crypto.randomUUID()),
    ]) {
      const res = await request('POST', acceptAllUrl(mine.applicationId), {
        revision: 1,
        ids,
        includeNewClaims: false,
      });

      expect(res.statusCode).toBe(400);
    }
  });
});

describe('dismissing a Suggestion', () => {
  it('deletes it and closes its record dismissed, whether or not it fits, leaving the Fork as it was', async () => {
    const mine = await forked();
    const [fits = '', gone = ''] = await seed(mine, [item('Ada Lovelace'), item('Shipped')]);

    const edited = await request('PUT', forkUrl(mine.applicationId, 'resume'), {
      text: 'Ada Lovelace',
      revision: 1,
    });

    for (const id of [fits, gone]) {
      expect((await request('DELETE', dismissUrl(mine.applicationId, id))).statusCode).toBe(204);
    }

    expect(await pendingIds(mine.applicationId)).toEqual([]);
    expect(await suggestionRecords(t, [fits, gone])).toEqual([
      closed(fits, 'dismissed'),
      closed(gone, 'dismissed'),
    ]);
    expect(await readFork(mine.applicationId)).toEqual(edited.json());
  });

  it('is SuggestionNotFound for a missing one, another Fork’s, or another user’s, leaving it pending', async () => {
    const mine = await forked();
    await tailor(mine.applicationId, 'cover-letter');

    const [letter = ''] = await seed(mine, [item('Shipped')], { kind: 'cover-letter' });
    const other = await newUser();
    const theirs = await forked({ as: other });
    const [theirId = ''] = await seed(theirs, [item('Shipped')], { as: other });

    for (const id of [crypto.randomUUID(), letter, theirId]) {
      expectError(
        await request('DELETE', dismissUrl(mine.applicationId, id)),
        404,
        SuggestionNotFound,
      );
    }

    expect(await pendingIds(mine.applicationId, 'cover-letter')).toEqual([letter]);
    expect(await pendingIds(theirs.applicationId, 'resume', other)).toEqual([theirId]);
    expect(await suggestionRecords(t, [letter, theirId])).toEqual([open(letter), open(theirId)]);
  });
});

describe('a sent Application or Fork', () => {
  /** Each write on Application `applicationId`'s resume Fork, naming Suggestion `id`. */
  const writes = (applicationId: string, id: string) => [
    () => request('POST', acceptUrl(applicationId, id), { revision: 1 }),
    () =>
      request('POST', acceptAllUrl(applicationId), {
        revision: 1,
        ids: [id],
        includeNewClaims: true,
      }),
    () => request('DELETE', dismissUrl(applicationId, id)),
  ];

  it('is ApplicationSent on each write to a sent Application’s Fork, changing nothing', async () => {
    const mine = await forked();
    const [id = ''] = await seed(mine, [item('Shipped')]);

    await request('PATCH', `/api/applications/${mine.applicationId}`, { status: 'applied' });

    const before = await readFork(mine.applicationId);

    for (const write of writes(mine.applicationId, id)) {
      expectError(await write(), 409, ApplicationSent);
    }

    expect(await readFork(mine.applicationId)).toEqual(before);
  });

  it('is ForkSent on each write to a Fork still marked sent on a saved Application, changing nothing', async () => {
    const mine = await forked();
    const [id = ''] = await seed(mine, [item('Shipped')]);

    await markSent(mine.fork.id);

    const before = await readFork(mine.applicationId);

    for (const write of writes(mine.applicationId, id)) {
      expectError(await write(), 409, ForkSent);
    }

    expect(await readFork(mine.applicationId)).toEqual(before);
    expect(await suggestionRecords(t, [id])).toEqual([open(id)]);
  });
});

describe('another user’s Application', () => {
  it('is ApplicationNotFound on every route, changing nothing', async () => {
    const other = await newUser();
    const theirs = await forked({ as: other });
    const [id = ''] = await seed(theirs, [item('Shipped')], { as: other });

    const responses = [
      await request('GET', suggestionsUrl(theirs.applicationId)),
      await request('POST', acceptUrl(theirs.applicationId, id), { revision: 1 }),
      await request('POST', acceptAllUrl(theirs.applicationId), {
        revision: 1,
        ids: [id],
        includeNewClaims: true,
      }),
      await request('DELETE', dismissUrl(theirs.applicationId, id)),
    ];

    for (const res of responses) expectError(res, 404, ApplicationNotFound);

    expect(await readFork(theirs.applicationId, 'resume', other)).toEqual(theirs.fork);
    expect(await suggestionRecords(t, [id])).toEqual([open(id)]);
  });
});

describe('the pending count in an Application’s documents', () => {
  const resumeFork = async (applicationId: string) => {
    const res = await request('GET', `/api/applications/${applicationId}/documents`);

    expect(res.statusCode).toBe(200);

    return res.json<{ fork?: { pendingSuggestions: number } }[]>()[0]?.fork;
  };

  it('is 0 with none, N with N pending, and 0 once sent', async () => {
    const mine = await forked();

    expect(await resumeFork(mine.applicationId)).toMatchObject({ pendingSuggestions: 0 });

    await seed(mine, [item('Shipped'), item('Ada Lovelace')]);

    expect(await resumeFork(mine.applicationId)).toMatchObject({ pendingSuggestions: 2 });

    await request('PATCH', `/api/applications/${mine.applicationId}`, { status: 'applied' });

    expect(await resumeFork(mine.applicationId)).toMatchObject({ pendingSuggestions: 0 });
  });
});
