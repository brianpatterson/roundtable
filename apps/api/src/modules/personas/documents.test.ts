import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { Schema } from 'effect';
import {
  Document,
  DraftChanged,
  MAX_DOCUMENT_TEXT,
  MAX_REVISION,
  PersonaNotFound,
  type DocumentKind,
} from '@roundtable/contract';
import { setupTestApp, signUp, type InjectResponse, type Json } from '#test/helpers';
import { users } from '../identity/index.js';
import { documents } from './schema.js';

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

// Responses as they arrive on the wire: dates are still ISO 8601 strings.
type DocumentJson = typeof Document.Encoded;

const url = (personaId: string, kind: string) => `/api/personas/${personaId}/documents/${kind}`;

const get = (personaId: string, kind: string, as = cookie) =>
  t.inject({ method: 'GET', url: url(personaId, kind), headers: { cookie: as } });

const put = (personaId: string, kind: string, payload: Json, as = cookie) =>
  t.inject({ method: 'PUT', url: url(personaId, kind), payload, headers: { cookie: as } });

/** A Persona of the user's, through the Personas' own endpoint. */
async function persona(name = 'Backend engineer', as = cookie) {
  const res = await t.inject({
    method: 'POST',
    url: '/api/personas',
    payload: { name },
    headers: { cookie: as },
  });

  expect(res.statusCode).toBe(201);

  return res.json<{ id: string }>().id;
}

/** Saves `text` from `revision`, expecting it to succeed. */
async function saved(personaId: string, kind: DocumentKind, text: string, revision: number) {
  const res = await put(personaId, kind, { text, revision });

  expect(res.statusCode).toBe(200);

  return res.json<DocumentJson>();
}

/** An error response, decoded as the typed client decodes it. */
const decodedError = (res: InjectResponse) =>
  Schema.decodeUnknownSync(Schema.Union([PersonaNotFound, DraftChanged]))(res.json());

const storedRows = (personaId: string) =>
  t.db.select().from(documents).where(eq(documents.personaId, personaId));

describe('a Document never written', () => {
  it.each(['resume', 'cover-letter'] as const)(
    'reads %s as the empty draft at revision 0, and creates no row',
    async (kind) => {
      const id = await persona();

      const res = await get(id, kind);

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ personaId: id, kind, text: '', revision: 0, updatedAt: null });
      expect(() => Schema.decodeUnknownSync(Document)(res.json())).not.toThrow();
      expect(await storedRows(id)).toEqual([]);
    },
  );
});

describe('saving a draft', () => {
  it('saves the first draft from revision 0 as revision 1, and reads it back', async () => {
    const id = await persona();

    const res = await put(id, 'resume', { text: 'Ada Lovelace\nEngineer', revision: 0 });

    expect(res.statusCode).toBe(200);

    const document = res.json<DocumentJson>();

    expect(document).toEqual({
      personaId: id,
      kind: 'resume',
      text: 'Ada Lovelace\nEngineer',
      revision: 1,
      updatedAt: expect.any(String),
    });
    expect((await get(id, 'resume')).json()).toEqual(document);
  });

  it('keeps each kind apart', async () => {
    const id = await persona();

    await saved(id, 'resume', 'My resume', 0);

    expect((await get(id, 'cover-letter')).json<DocumentJson>()).toMatchObject({
      text: '',
      revision: 0,
    });
  });

  it('saves revision n as n + 1, and refuses any other: 409 DraftChanged, the draft unchanged', async () => {
    const id = await persona();

    await saved(id, 'cover-letter', 'One', 0);
    const second = await saved(id, 'cover-letter', 'Two', 1);

    expect(second.revision).toBe(2);

    for (const revision of [0, 1, 3]) {
      const res = await put(id, 'cover-letter', { text: 'Stale', revision });

      expect(res.statusCode).toBe(409);
      expect(Schema.is(DraftChanged)(decodedError(res))).toBe(true);
    }

    expect((await get(id, 'cover-letter')).json()).toEqual(second);
  });

  it('refuses a first save from a revision past 0: 409 DraftChanged, and creates no row', async () => {
    const id = await persona();

    const res = await put(id, 'resume', { text: 'Ahead', revision: 1 });

    expect(res.statusCode).toBe(409);
    expect(Schema.is(DraftChanged)(decodedError(res))).toBe(true);
    expect(await storedRows(id)).toEqual([]);
  });

  it('saves exactly one of two first saves sent at once', async () => {
    const id = await persona();

    const results = await Promise.all([
      put(id, 'resume', { text: 'Tab one', revision: 0 }),
      put(id, 'resume', { text: 'Tab two', revision: 0 }),
    ]);

    expect(results.map((res) => res.statusCode).sort()).toEqual([200, 409]);

    const winner = results.find((res) => res.statusCode === 200)?.json<DocumentJson>();

    expect((await get(id, 'resume')).json()).toEqual(winner);
  });

  it('saves exactly one of two later saves from the same revision sent at once', async () => {
    const id = await persona();

    await saved(id, 'resume', 'First', 0);

    const results = await Promise.all([
      put(id, 'resume', { text: 'Tab one', revision: 1 }),
      put(id, 'resume', { text: 'Tab two', revision: 1 }),
    ]);

    expect(results.map((res) => res.statusCode).sort()).toEqual([200, 409]);

    const winner = results.find((res) => res.statusCode === 200)?.json<DocumentJson>();

    expect(winner?.revision).toBe(2);
    expect((await get(id, 'resume')).json()).toEqual(winner);
  });

  it(`takes an empty draft and one of ${MAX_DOCUMENT_TEXT} characters, and refuses a longer one: 400`, async () => {
    const id = await persona();

    await saved(id, 'resume', 'a'.repeat(MAX_DOCUMENT_TEXT), 0);
    expect((await saved(id, 'resume', '', 1)).text).toBe('');

    const res = await put(id, 'resume', { text: 'a'.repeat(MAX_DOCUMENT_TEXT + 1), revision: 2 });

    expect(res.statusCode).toBe(400);
    expect((await get(id, 'resume')).json<DocumentJson>()).toMatchObject({ text: '', revision: 2 });
  });

  it('refuses a revision that isn’t a non-negative integer the database holds: 400', async () => {
    const id = await persona();

    for (const revision of [-1, 0.5, '0', null, MAX_REVISION + 1]) {
      expect((await put(id, 'resume', { text: 'x', revision })).statusCode).toBe(400);
    }
  });

  it('reads and writes the Documents of an archived Persona', async () => {
    const id = await persona();

    await t.inject({
      method: 'PATCH',
      url: `/api/personas/${id}`,
      payload: { archived: true },
      headers: { cookie },
    });

    const document = await saved(id, 'resume', 'Still mine', 0);

    expect((await get(id, 'resume')).json()).toEqual(document);
  });
});

describe('which Documents a request can reach', () => {
  it('answers 400 for a kind that isn’t resume or cover-letter', async () => {
    const id = await persona();

    expect((await get(id, 'portfolio')).statusCode).toBe(400);
    expect((await put(id, 'Resume', { text: 'x', revision: 0 })).statusCode).toBe(400);
  });

  it('answers 400 for a malformed Persona id', async () => {
    expect((await get('not-a-uuid', 'resume')).statusCode).toBe(400);
    expect((await put('not-a-uuid', 'resume', { text: 'x', revision: 0 })).statusCode).toBe(400);
  });

  it('answers 404 PersonaNotFound for a Persona that doesn’t exist', async () => {
    const missing = crypto.randomUUID();

    for (const res of [
      await get(missing, 'resume'),
      await put(missing, 'resume', { text: 'x', revision: 0 }),
    ]) {
      expect(res.statusCode).toBe(404);
      expect(Schema.is(PersonaNotFound)(decodedError(res))).toBe(true);
    }
  });

  it('answers 404 PersonaNotFound for another user’s Persona, and leaves its Document alone', async () => {
    const id = await persona();
    const document = await saved(id, 'resume', 'Mine', 0);

    const other = await signUp(t);

    for (const res of [
      await get(id, 'resume', other.cookie),
      await put(id, 'resume', { text: 'Theirs', revision: 1 }, other.cookie),
      await put(id, 'cover-letter', { text: 'Theirs', revision: 0 }, other.cookie),
    ]) {
      expect(res.statusCode).toBe(404);
      expect(Schema.is(PersonaNotFound)(decodedError(res))).toBe(true);
    }

    expect((await get(id, 'resume')).json()).toEqual(document);
    expect(await storedRows(id)).toHaveLength(1);
  });

  it.each([
    ['GET', undefined],
    ['PUT', { text: 'x', revision: 0 }],
  ] as const)('%s answers 401 without a session', async (method, payload) => {
    const res = await t.inject({ method, url: url(crypto.randomUUID(), 'resume'), payload });

    expect(res.statusCode).toBe(401);
  });
});

describe('when the account is deleted', () => {
  it('its Documents go with it', async () => {
    const id = await persona();

    await saved(id, 'resume', 'Mine', 0);
    await saved(id, 'cover-letter', 'Mine too', 0);

    await t.db.delete(users).where(eq(users.id, userId));

    expect(await storedRows(id)).toEqual([]);
  });
});
