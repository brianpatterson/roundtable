// Importing a file into a Persona's Document (GLOSSARY.md): the draft is frozen as a Version, then
// replaced, in one transaction, so a refused import leaves both as they were. The limit on
// Versions is covered in `version-limit.test.ts`, with every other way a Version is frozen.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Schema } from 'effect';
import {
  DraftChanged,
  PersonaNotFound,
  VersionSummary,
  type DocumentKind,
} from '@roundtable/contract';
import { setupTestApp, signUp, type Json } from '#test/helpers';

const t = setupTestApp();
let cookie: string;

beforeAll(() => t.migrate());

beforeEach(async () => {
  await t.reset();
  ({ cookie } = await signUp(t));
});

afterAll(() => t.close());

function request(
  method: 'GET' | 'POST' | 'PATCH' | 'PUT',
  url: string,
  payload?: Json,
  as = cookie,
) {
  return t.inject({ method, url, payload, headers: { cookie: as } });
}

const documentUrl = (personaId: string, kind: DocumentKind) =>
  `/api/personas/${personaId}/documents/${kind}`;

const importUrl = (personaId: string, kind: DocumentKind) =>
  `${documentUrl(personaId, kind)}/import`;

const versionsUrl = (personaId: string, kind: DocumentKind) =>
  `${documentUrl(personaId, kind)}/versions`;

async function createPersona(name: string, as = cookie) {
  const res = await request('POST', '/api/personas', { name }, as);

  expect(res.statusCode).toBe(201);

  return res.json<{ id: string }>().id;
}

interface StoredDocument {
  readonly text: string;
  readonly revision: number;
}

async function draftOf(personaId: string, kind: DocumentKind = 'resume', as = cookie) {
  const res = await request('GET', documentUrl(personaId, kind), undefined, as);

  expect(res.statusCode).toBe(200);

  return res.json<StoredDocument>();
}

/** Saves the draft as `text`, from the revision it's at now. */
async function write(personaId: string, text: string, kind: DocumentKind = 'resume', as = cookie) {
  const { revision } = await draftOf(personaId, kind, as);
  const res = await request('PUT', documentUrl(personaId, kind), { text, revision }, as);

  expect(res.statusCode).toBe(200);
}

async function freeze(
  personaId: string,
  label: string | null = null,
  kind: DocumentKind = 'resume',
) {
  const res = await request('POST', versionsUrl(personaId, kind), { label });

  expect(res.statusCode).toBe(201);

  return res.json<{ id: string; number: number }>();
}

async function versionsOf(personaId: string, kind: DocumentKind = 'resume', as = cookie) {
  const res = await request('GET', versionsUrl(personaId, kind), undefined, as);

  expect(res.statusCode).toBe(200);

  return res.json<Array<{ id: string; number: number; label: string | null }>>();
}

describe('importing a file into a draft', () => {
  it('freezes a changed draft as the next Version with the label, then saves the new text', async () => {
    const personaId = await createPersona('Backend');

    await write(personaId, 'First');
    await freeze(personaId);
    await write(personaId, 'Old');

    const res = await request('POST', importUrl(personaId, 'resume'), {
      text: 'New',
      revision: 2,
      label: 'Before import',
    });

    expect(res.statusCode).toBe(200);

    const body = res.json<{ document: StoredDocument; version: { id: string } }>();

    expect(body.document).toMatchObject({ personaId, kind: 'resume', text: 'New', revision: 3 });
    expect(body.version).toMatchObject({
      personaId,
      kind: 'resume',
      number: 2,
      label: 'Before import',
    });
    expect(() => Schema.decodeUnknownSync(VersionSummary)(body.version)).not.toThrow();
    expect(body.version).not.toHaveProperty('text');

    const frozen = await request('GET', `/api/versions/${body.version.id}`);

    expect(frozen.json()).toMatchObject({ number: 2, label: 'Before import', text: 'Old' });
    expect(await draftOf(personaId)).toMatchObject({ text: 'New', revision: 3 });
  });

  it('reuses the latest Version, its own label kept, when the draft equals it', async () => {
    const personaId = await createPersona('Backend');

    await write(personaId, 'Same');

    const latest = await freeze(personaId, 'Mine');

    const res = await request('POST', importUrl(personaId, 'resume'), {
      text: 'New',
      revision: 1,
      label: 'Before import',
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      document: { text: 'New', revision: 2 },
      version: { id: latest.id, number: 1, label: 'Mine' },
    });
    expect(await versionsOf(personaId)).toHaveLength(1);
  });

  it('freezes nothing and answers no Version for a draft never written', async () => {
    const personaId = await createPersona('Backend');

    const res = await request('POST', importUrl(personaId, 'resume'), {
      text: 'New',
      revision: 0,
      label: 'Before import',
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ document: { text: 'New', revision: 1 }, version: null });
    expect(await versionsOf(personaId)).toEqual([]);
  });

  it('freezes nothing and answers no Version for a draft saved empty', async () => {
    const personaId = await createPersona('Backend');

    await write(personaId, '');

    const res = await request('POST', importUrl(personaId, 'resume'), {
      text: 'New',
      revision: 1,
      label: '',
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ document: { text: 'New', revision: 2 }, version: null });
    expect(await versionsOf(personaId)).toEqual([]);
  });

  it('stores a blank label as none', async () => {
    const personaId = await createPersona('Backend');

    await write(personaId, 'Old');

    const res = await request('POST', importUrl(personaId, 'resume'), {
      text: 'New',
      revision: 1,
      label: '   ',
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ version: { number: 1, label: null } });
  });

  it('imports empty text, as a save would', async () => {
    const personaId = await createPersona('Backend');

    await write(personaId, 'Old');

    const res = await request('POST', importUrl(personaId, 'resume'), {
      text: '',
      revision: 1,
      label: '',
    });

    expect(res.statusCode).toBe(200);
    expect(await draftOf(personaId)).toMatchObject({ text: '', revision: 2 });
  });

  it('imports into an archived Persona’s draft as into any other', async () => {
    const personaId = await createPersona('Backend');

    await write(personaId, 'Old');

    expect(
      (await request('PATCH', `/api/personas/${personaId}`, { archived: true })).statusCode,
    ).toBe(200);

    const res = await request('POST', importUrl(personaId, 'resume'), {
      text: 'New',
      revision: 1,
      label: 'Before import',
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ document: { text: 'New' }, version: { number: 1 } });
  });

  it('touches only the Document of its kind', async () => {
    const personaId = await createPersona('Backend');

    await write(personaId, 'Letter', 'cover-letter');

    await request('POST', importUrl(personaId, 'resume'), {
      text: 'New',
      revision: 0,
      label: '',
    });

    expect(await draftOf(personaId, 'cover-letter')).toMatchObject({ text: 'Letter', revision: 1 });
    expect(await versionsOf(personaId, 'cover-letter')).toEqual([]);
  });
});

describe('refusing an import', () => {
  it('refuses a stale revision with DraftChanged, creating no Version and leaving the draft', async () => {
    const personaId = await createPersona('Backend');

    await write(personaId, 'One');
    await write(personaId, 'Two');
    await write(personaId, 'Three');

    const res = await request('POST', importUrl(personaId, 'resume'), {
      text: 'New',
      revision: 2,
      label: 'Before import',
    });

    expect(res.statusCode).toBe(409);
    expect(() => Schema.decodeUnknownSync(DraftChanged)(res.json())).not.toThrow();
    expect(await draftOf(personaId)).toMatchObject({ text: 'Three', revision: 3 });
    expect(await versionsOf(personaId)).toEqual([]);
  });

  it('answers 404 for another user’s Persona, changing nothing of theirs', async () => {
    const other = await signUp(t);
    const theirs = await createPersona('Theirs', other.cookie);

    await write(theirs, 'Their draft', 'resume', other.cookie);

    const res = await request('POST', importUrl(theirs, 'resume'), {
      text: 'Mine',
      revision: 1,
      label: 'Before import',
    });

    expect(res.statusCode).toBe(404);
    expect(() => Schema.decodeUnknownSync(PersonaNotFound)(res.json())).not.toThrow();
    expect(await draftOf(theirs, 'resume', other.cookie)).toMatchObject({
      text: 'Their draft',
      revision: 1,
    });
    expect(await versionsOf(theirs, 'resume', other.cookie)).toEqual([]);
  });

  it('answers 401 without a session', async () => {
    const personaId = await createPersona('Backend');

    const res = await request(
      'POST',
      importUrl(personaId, 'resume'),
      { text: 'New', revision: 0, label: '' },
      '',
    );

    expect(res.statusCode).toBe(401);
    expect(await draftOf(personaId)).toMatchObject({ revision: 0 });
  });

  it.each<[string, { readonly [key: string]: Json }, string?]>([
    ['text over the limit', { text: 'a'.repeat(50_001), revision: 1, label: '' }],
    ['NUL in the text', { text: 'a\u0000b', revision: 1, label: '' }],
    ['NUL in the label', { text: 'New', revision: 1, label: 'a\u0000b' }],
    [
      'a label over 80 characters once trimmed',
      { text: 'New', revision: 1, label: `  ${'a'.repeat(81)}  ` },
    ],
    ['a missing label', { text: 'New', revision: 1 }],
    ['an unknown kind', { text: 'New', revision: 1, label: '' }, 'letter'],
  ])('answers 400 for %s, storing nothing', async (_, payload, kind = 'resume') => {
    const personaId = await createPersona('Backend');

    await write(personaId, 'Old');

    const res = await request(
      'POST',
      `/api/personas/${personaId}/documents/${kind}/import`,
      payload,
    );

    expect(res.statusCode).toBe(400);
    expect(await draftOf(personaId)).toMatchObject({ text: 'Old', revision: 1 });
    expect(await versionsOf(personaId)).toEqual([]);
  });

  it('accepts a label of exactly 80 characters once trimmed', async () => {
    const personaId = await createPersona('Backend');

    await write(personaId, 'Old');

    const label = 'a'.repeat(80);

    const res = await request('POST', importUrl(personaId, 'resume'), {
      text: 'New',
      revision: 1,
      label: `  ${label}  `,
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ version: { label } });
  });
});
