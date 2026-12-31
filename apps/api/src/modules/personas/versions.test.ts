import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { Effect, Layer, Schema } from 'effect';
import {
  DocumentEmpty,
  MAX_VERSION_LABEL,
  PersonaNotFound,
  Version,
  VersionNotFound,
  VersionSummary,
  type DocumentKind,
} from '@roundtable/contract';
import { Database } from '../../platform/database/effect.js';
import { env, setupTestApp, signUp, type InjectResponse, type Json } from '#test/helpers';
import { users } from '../identity/index.js';
import { Documents, freezeDraft } from './documents.js';
import { Archetypes } from './archetypes.js';
import { ARCHETYPE_FILES } from './archetypes/index.js';
import { Personas } from './personas.js';
import { documentVersions } from './schema.js';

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

const database = Database.layer(env.DATABASE_URL);

// Responses as they arrive on the wire: dates are still ISO 8601 strings.
type VersionJson = typeof Version.Encoded;

type SummaryJson = typeof VersionSummary.Encoded;

const documentUrl = (personaId: string, kind: string) =>
  `/api/personas/${personaId}/documents/${kind}`;

const versionsUrl = (personaId: string, kind: string) => `${documentUrl(personaId, kind)}/versions`;

const post = (personaId: string, kind: string, payload: Json = {}, as = cookie) =>
  t.inject({ method: 'POST', url: versionsUrl(personaId, kind), payload, headers: { cookie: as } });

const list = (personaId: string, kind: string, as = cookie) =>
  t.inject({ method: 'GET', url: versionsUrl(personaId, kind), headers: { cookie: as } });

const getVersion = (id: string, as = cookie) =>
  t.inject({ method: 'GET', url: `/api/versions/${id}`, headers: { cookie: as } });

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

/** Saves the draft as `text`, from whatever revision it's at now. */
async function write(personaId: string, kind: DocumentKind, text: string, as = cookie) {
  const current = await t.inject({
    method: 'GET',
    url: documentUrl(personaId, kind),
    headers: { cookie: as },
  });

  const { revision } = current.json<{ revision: number }>();

  const res = await t.inject({
    method: 'PUT',
    url: documentUrl(personaId, kind),
    payload: { text, revision },
    headers: { cookie: as },
  });

  return res.statusCode;
}

/** Freezes the draft, expecting a Version back. */
async function frozen(personaId: string, kind: DocumentKind, payload: Json = {}) {
  const res = await post(personaId, kind, payload);

  expect(res.statusCode).toBe(201);

  return res.json<VersionJson>();
}

/** An error response, decoded as the typed client decodes it. */
const decodedError = (res: InjectResponse) =>
  Schema.decodeUnknownSync(Schema.Union([PersonaNotFound, DocumentEmpty, VersionNotFound]))(
    res.json(),
  );

const storedVersions = (personaId: string) =>
  t.db.select().from(documentVersions).where(eq(documentVersions.personaId, personaId));

describe('freezing a draft as a Version', () => {
  it('numbers the first Version 1, unlabeled, with the draft’s text', async () => {
    const id = await persona();

    expect(await write(id, 'resume', 'Ada Lovelace\nEngineer')).toBe(200);

    const res = await post(id, 'resume');

    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({
      id: expect.any(String),
      personaId: id,
      kind: 'resume',
      number: 1,
      label: null,
      text: 'Ada Lovelace\nEngineer',
      createdAt: expect.any(String),
    });
    expect(() => Schema.decodeUnknownSync(Version)(res.json())).not.toThrow();
  });

  it('numbers each later one one more than the latest, per Document', async () => {
    const id = await persona();

    await write(id, 'resume', 'One');
    await frozen(id, 'resume');
    await write(id, 'resume', 'Two');

    expect((await frozen(id, 'resume', { label: 'Acme' })).number).toBe(2);

    await write(id, 'cover-letter', 'Dear Acme');

    expect((await frozen(id, 'cover-letter')).number).toBe(1);
  });

  it('keeps a label trimmed, and stores a blank or null one as none', async () => {
    const id = await persona();

    await write(id, 'resume', 'One');
    expect((await frozen(id, 'resume', { label: '  Sent to Acme ' })).label).toBe('Sent to Acme');

    await write(id, 'resume', 'Two');
    expect((await frozen(id, 'resume', { label: '   ' })).label).toBeNull();

    await write(id, 'resume', 'Three');
    expect((await frozen(id, 'resume', { label: null })).label).toBeNull();
  });

  it(`takes a label of ${MAX_VERSION_LABEL} characters and refuses a longer one: 400`, async () => {
    const id = await persona();

    await write(id, 'resume', 'One');

    expect(
      (await post(id, 'resume', { label: 'a'.repeat(MAX_VERSION_LABEL + 1) })).statusCode,
    ).toBe(400);
    expect(await storedVersions(id)).toEqual([]);
    expect(
      (await frozen(id, 'resume', { label: 'a'.repeat(MAX_VERSION_LABEL) })).label,
    ).toHaveLength(MAX_VERSION_LABEL);
  });

  it('answers with the latest Version, unchanged, when the draft equals it, and creates none', async () => {
    const id = await persona();

    await write(id, 'resume', 'Same');

    const first = await frozen(id, 'resume', { label: 'First' });
    const again = await frozen(id, 'resume', { label: 'Another label' });

    expect(again).toEqual(first);
    expect(await storedVersions(id)).toHaveLength(1);
  });

  it('freezes a draft changed back to an older Version’s text as a new one', async () => {
    const id = await persona();

    await write(id, 'resume', 'A');
    await frozen(id, 'resume');
    await write(id, 'resume', 'B');
    await frozen(id, 'resume');
    await write(id, 'resume', 'A');

    expect(await frozen(id, 'resume')).toMatchObject({ number: 3, text: 'A' });
  });

  it('refuses an empty draft, never written or saved empty: 409 DocumentEmpty, and creates none', async () => {
    const id = await persona();

    const never = await post(id, 'resume');

    expect(never.statusCode).toBe(409);
    expect(Schema.is(DocumentEmpty)(decodedError(never))).toBe(true);

    await write(id, 'cover-letter', 'Something');
    await write(id, 'cover-letter', '');

    const emptied = await post(id, 'cover-letter');

    expect(emptied.statusCode).toBe(409);
    expect(Schema.is(DocumentEmpty)(decodedError(emptied))).toBe(true);
    expect(await storedVersions(id)).toEqual([]);
  });

  it('keeps a Version as it was when the draft is edited later', async () => {
    const id = await persona();

    await write(id, 'resume', 'As sent');

    const version = await frozen(id, 'resume');

    await write(id, 'resume', 'Edited since');

    expect((await getVersion(version.id)).json()).toEqual(version);
  });

  it('freezes an archived Persona’s Documents, and lists and reads them', async () => {
    const id = await persona();

    await write(id, 'resume', 'Mine');
    await t.inject({
      method: 'PATCH',
      url: `/api/personas/${id}`,
      payload: { archived: true },
      headers: { cookie },
    });

    const version = await frozen(id, 'resume');

    expect((await list(id, 'resume')).json<SummaryJson[]>()).toHaveLength(1);
    expect((await getVersion(version.id)).json()).toEqual(version);
  });
});

describe('two freezes at once', () => {
  it('make one Version of the same draft, never two or a 500', async () => {
    const id = await persona();

    await write(id, 'resume', 'Same');

    const results = await Promise.all([post(id, 'resume'), post(id, 'resume'), post(id, 'resume')]);

    expect(results.map((res) => res.statusCode)).toEqual([201, 201, 201]);
    expect(new Set(results.map((res) => res.json<VersionJson>().id)).size).toBe(1);
    expect(await storedVersions(id)).toHaveLength(1);
  });

  it('number distinct, consecutive Versions while the draft changes between them', async () => {
    const id = await persona();

    await write(id, 'resume', 'Start');

    // Each writer saves its own text (again, if another saved first) and freezes the draft.
    const writer = async (text: string) => {
      while ((await write(id, 'resume', text)) !== 200);

      return post(id, 'resume');
    };

    const results = await Promise.all(['A', 'B', 'C', 'D', 'E'].map(writer));

    expect(results.map((res) => res.statusCode)).toEqual([201, 201, 201, 201, 201]);

    const numbers = (await storedVersions(id)).map((v) => v.number).sort((a, b) => a - b);

    expect(numbers).toEqual(numbers.map((_, i) => i + 1));
  });

  it('serializes on the Document’s row: a freeze waits for one still open, then numbers after it', async () => {
    const id = await persona();

    await write(id, 'resume', 'Held');

    const freeze = (label: string, holdFor: number) =>
      Effect.runPromise(
        Database.use((db) =>
          db.transaction((tx) =>
            freezeDraft(tx, userId, id, 'resume', label).pipe(
              Effect.tap(() => Effect.sleep(holdFor)),
            ),
          ),
        ).pipe(Effect.provide(database)),
      );

    // The first holds its transaction open; the second, started meanwhile, finds its Version.
    const first = freeze('first', 300);

    await new Promise((resolve) => setTimeout(resolve, 50));

    const second = freeze('second', 0);

    expect((await first)?.id).toBe((await second)?.id);
    expect(await storedVersions(id)).toHaveLength(1);
  });

  it('cannot store two Versions of one Document under one number', async () => {
    const id = await persona();

    await write(id, 'resume', 'One');
    await frozen(id, 'resume');

    await expect(
      t.db
        .insert(documentVersions)
        .values({ personaId: id, kind: 'resume', number: 1, text: 'Duplicate' }),
    ).rejects.toThrow();
  });
});

describe('freezeDraft', () => {
  it('is null for an empty draft, so a caller freezing several can skip it', async () => {
    const id = await persona();

    const result = await Effect.runPromise(
      Database.use((db) =>
        db.transaction((tx) => freezeDraft(tx, userId, id, 'resume', null)),
      ).pipe(Effect.provide(database)),
    );

    expect(result).toBeNull();
  });
});

describe('freezeForSend', () => {
  const freezing = (owner: string, personaId: string) =>
    // An Application with no Forks: freezing alone. Forks are in forks.test.ts.
    Documents.use((documents) =>
      documents.freezeForSend(owner, personaId, '00000000-0000-4000-8000-000000000001'),
    ).pipe(
      Effect.provide(
        Documents.layer.pipe(
          Layer.provide(Personas.layer.pipe(Layer.provide(Archetypes.layer(ARCHETYPE_FILES)))),
          Layer.provideMerge(database),
        ),
      ),
    );

  const freezeOk = (personaId: string) => Effect.runPromise(freezing(userId, personaId));

  /** The error freezing fails with; rejects if it succeeds. */
  const freezeError = (owner: string, personaId: string) =>
    Effect.runPromise(freezing(owner, personaId).pipe(Effect.flip));

  it('freezes both Documents, unlabeled, and answers their Versions’ ids', async () => {
    const id = await persona();

    await write(id, 'resume', 'Resume');
    await write(id, 'cover-letter', 'Letter');

    const sent = await freezeOk(id);
    const stored = await storedVersions(id);

    expect(stored).toHaveLength(2);
    expect(sent).toEqual({
      resume: stored.find((v) => v.kind === 'resume')?.id,
      coverLetter: stored.find((v) => v.kind === 'cover-letter')?.id,
    });
    expect(stored.map((v) => v.label)).toEqual([null, null]);
    expect(await freezeOk(id)).toEqual(sent);
  });

  it('answers null for an empty Document and freezes nothing for it', async () => {
    const id = await persona();

    await write(id, 'cover-letter', 'Letter');

    const sent = await freezeOk(id);

    expect(sent.resume).toBeNull();
    expect(sent.coverLetter).toEqual(expect.any(String));
    expect(await storedVersions(id)).toHaveLength(1);
  });

  it('is PersonaNotFound for another user’s Persona, freezing nothing', async () => {
    const id = await persona();

    await write(id, 'resume', 'Mine');

    const other = await signUp(t);
    expect(Schema.is(PersonaNotFound)(await freezeError(other.user.id, id))).toBe(true);
    expect(Schema.is(PersonaNotFound)(await freezeError(userId, crypto.randomUUID()))).toBe(true);
    expect(await storedVersions(id)).toEqual([]);
  });
});

describe('listing a Document’s Versions', () => {
  it('lists them newest first, without their text, and only that Document’s', async () => {
    const id = await persona();

    for (const text of ['One', 'Two', 'Three']) {
      await write(id, 'resume', text);
      await frozen(id, 'resume');
    }

    await write(id, 'cover-letter', 'Letter');
    await frozen(id, 'cover-letter');

    const res = await list(id, 'resume');

    expect(res.statusCode).toBe(200);

    const listed = res.json<SummaryJson[]>();

    expect(listed.map((v) => v.number)).toEqual([3, 2, 1]);
    expect(listed[0]).toEqual({
      id: expect.any(String),
      personaId: id,
      kind: 'resume',
      number: 3,
      label: null,
      createdAt: expect.any(String),
    });
    expect(() => Schema.decodeSync(Schema.Array(VersionSummary))(listed)).not.toThrow();
  });

  it('lists none for a Document without Versions', async () => {
    const id = await persona();

    expect((await list(id, 'resume')).json()).toEqual([]);
  });
});

describe('which Versions a request can reach', () => {
  it('reads one of the user’s Versions whole, text included', async () => {
    const id = await persona();

    await write(id, 'resume', 'Full text');

    const version = await frozen(id, 'resume', { label: 'Acme' });
    const res = await getVersion(version.id);

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ...version, text: 'Full text', label: 'Acme' });
  });

  it('answers 404 VersionNotFound for another user’s Version and a missing one, 400 for a malformed id', async () => {
    const id = await persona();

    await write(id, 'resume', 'Mine');

    const version = await frozen(id, 'resume');
    const other = await signUp(t);

    for (const res of [
      await getVersion(version.id, other.cookie),
      await getVersion(crypto.randomUUID()),
    ]) {
      expect(res.statusCode).toBe(404);
      expect(Schema.is(VersionNotFound)(decodedError(res))).toBe(true);
    }

    expect((await getVersion('not-a-uuid')).statusCode).toBe(400);
  });

  it('answers 404 PersonaNotFound under another user’s Persona, and freezes nothing', async () => {
    const id = await persona();

    await write(id, 'resume', 'Mine');

    const other = await signUp(t);

    for (const res of [
      await post(id, 'resume', {}, other.cookie),
      await list(id, 'resume', other.cookie),
      await post(crypto.randomUUID(), 'resume'),
      await list(crypto.randomUUID(), 'resume'),
    ]) {
      expect(res.statusCode).toBe(404);
      expect(Schema.is(PersonaNotFound)(decodedError(res))).toBe(true);
    }

    expect(await storedVersions(id)).toEqual([]);
  });

  it('answers 400 for a malformed Persona id or an unknown kind', async () => {
    const id = await persona();

    expect((await post('not-a-uuid', 'resume')).statusCode).toBe(400);
    expect((await list(id, 'portfolio')).statusCode).toBe(400);
  });

  it.each([
    ['POST', versionsUrl(crypto.randomUUID(), 'resume'), {}],
    ['GET', versionsUrl(crypto.randomUUID(), 'resume'), undefined],
    ['GET', `/api/versions/${crypto.randomUUID()}`, undefined],
  ] as const)('%s %s answers 401 without a session', async (method, url, payload) => {
    expect((await t.inject({ method, url, payload })).statusCode).toBe(401);
  });

  it('offers no way to change or delete a Version', async () => {
    const id = await persona();

    await write(id, 'resume', 'Kept');

    const version = await frozen(id, 'resume');

    for (const method of ['PUT', 'PATCH', 'DELETE'] as const) {
      const res = await t.inject({
        method,
        url: `/api/versions/${version.id}`,
        payload: { label: 'x' },
        headers: { cookie },
      });

      expect(res.statusCode).toBe(404);
    }

    expect((await getVersion(version.id)).json()).toEqual(version);
  });
});

describe('when the account is deleted', () => {
  it('its Versions go with it', async () => {
    const id = await persona();

    await write(id, 'resume', 'Mine');
    await frozen(id, 'resume');

    await t.db.delete(users).where(eq(users.id, userId));

    expect(await storedVersions(id)).toEqual([]);
  });
});
