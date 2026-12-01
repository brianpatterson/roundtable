// The Versions (GLOSSARY.md) an Application is sent with: its Persona's resume and cover letter,
// frozen through personas' `Documents.freezeForSend` when it leaves `saved` (ADR-0044), through
// the API, on the real database.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { Schema } from 'effect';
import { Application, type DocumentKind } from '@roundtable/contract';
import { setupTestApp, signUp, type Json } from '#test/helpers';
import { applications } from './schema.js';

const t = setupTestApp();
let cookie: string;

beforeAll(() => t.migrate());

beforeEach(async () => {
  await t.reset();
  ({ cookie } = await signUp(t));
});

afterAll(() => t.close());

type ApplicationJson = typeof Application.Encoded;

function request(method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, payload?: Json) {
  return t.inject({ method, url, payload, headers: { cookie } });
}

async function createPersona(name = 'Backend engineer') {
  const res = await request('POST', '/api/personas', { name });

  expect(res.statusCode).toBe(201);

  return res.json<{ id: string }>().id;
}

const documentUrl = (personaId: string, kind: DocumentKind) =>
  `/api/personas/${personaId}/documents/${kind}`;

/** Saves the Persona's draft of `kind` as `text`, from the revision it's at now. */
async function write(personaId: string, kind: DocumentKind, text: string) {
  const { revision } = (await request('GET', documentUrl(personaId, kind))).json<{
    revision: number;
  }>();

  const res = await request('PUT', documentUrl(personaId, kind), { text, revision });

  expect(res.statusCode).toBe(200);
}

/** A Persona with a resume and a cover letter, named after the resume (names are unique). */
async function personaWithDocuments(resume = 'My resume', coverLetter = 'Dear Acme') {
  const id = await createPersona(resume);

  await write(id, 'resume', resume);
  await write(id, 'cover-letter', coverLetter);

  return id;
}

/** Every Version of the Persona's Documents, through personas' endpoint (resume first). */
async function versionsOf(personaId: string) {
  const listed = await Promise.all(
    (['resume', 'cover-letter'] as const).map(async (kind) =>
      (await request('GET', `${documentUrl(personaId, kind)}/versions`)).json<
        { kind: DocumentKind }[]
      >(),
    ),
  );

  return listed.flat();
}

/** The Version `id`'s kind and text, through personas' endpoint. */
async function version(id: string | null | undefined) {
  expect(id).toEqual(expect.any(String));

  const res = await request('GET', `/api/versions/${id}`);

  expect(res.statusCode).toBe(200);

  return res.json<{ personaId: string; kind: DocumentKind; text: string; number: number }>();
}

async function created(fields: { readonly [key: string]: Json } = {}) {
  const res = await request('POST', '/api/applications', {
    company: 'Acme',
    jobTitle: 'SWE',
    ...fields,
  });

  expect(res.statusCode).toBe(201);

  return res.json<ApplicationJson>();
}

async function updated(id: string, payload: Json) {
  const res = await request('PATCH', `/api/applications/${id}`, payload);

  expect(res.statusCode).toBe(200);

  return res.json<ApplicationJson>();
}

const read = async (id: string) =>
  (await request('GET', `/api/applications/${id}`)).json<ApplicationJson>();

describe('sending an Application on update', () => {
  it('records new Versions of its Persona’s resume and cover letter when it leaves saved', async () => {
    const personaId = await personaWithDocuments();
    const { id, sentResumeId, sentCoverLetterId } = await created({ status: 'saved', personaId });

    expect({ sentResumeId, sentCoverLetterId }).toEqual({
      sentResumeId: null,
      sentCoverLetterId: null,
    });
    expect(await versionsOf(personaId)).toEqual([]);

    const sent = await updated(id, { status: 'applied' });

    expect(await version(sent.sentResumeId)).toMatchObject({
      personaId,
      kind: 'resume',
      text: 'My resume',
      number: 1,
    });
    expect(await version(sent.sentCoverLetterId)).toMatchObject({
      personaId,
      kind: 'cover-letter',
      text: 'Dear Acme',
    });
    expect(await read(id)).toMatchObject({
      sentResumeId: sent.sentResumeId,
      sentCoverLetterId: sent.sentCoverLetterId,
    });
  });

  it('reuses the latest Version when the draft hasn’t changed since, and freezes a changed one anew', async () => {
    const personaId = await personaWithDocuments();
    const first = await created({ status: 'saved', personaId });
    const firstSent = await updated(first.id, { status: 'applied' });

    await write(personaId, 'cover-letter', 'Dear Globex');

    const second = await created({ status: 'saved', personaId, company: 'Globex' });
    const secondSent = await updated(second.id, { status: 'interviewing' });

    expect(secondSent.sentResumeId).toBe(firstSent.sentResumeId);
    expect(secondSent.sentCoverLetterId).not.toBe(firstSent.sentCoverLetterId);
    expect(await version(secondSent.sentCoverLetterId)).toMatchObject({
      text: 'Dear Globex',
      number: 2,
    });
    expect(await versionsOf(personaId)).toHaveLength(3);
  });

  it('records only the non-empty Document, either way round', async () => {
    const noLetter = await createPersona('No letter');
    await write(noLetter, 'resume', 'Resume only');
    const noResume = await createPersona('No resume');
    await write(noResume, 'resume', 'Emptied');
    await write(noResume, 'resume', '');
    await write(noResume, 'cover-letter', 'Letter only');

    const a = await created({ status: 'saved', personaId: noLetter });
    const sentA = await updated(a.id, { status: 'applied' });

    expect(sentA.sentCoverLetterId).toBeNull();
    expect(await version(sentA.sentResumeId)).toMatchObject({ text: 'Resume only' });
    expect((await versionsOf(noLetter)).map((v) => v.kind)).toEqual(['resume']);

    const b = await created({ status: 'saved', personaId: noResume });
    const sentB = await updated(b.id, { status: 'applied' });

    expect(sentB.sentResumeId).toBeNull();
    expect(await version(sentB.sentCoverLetterId)).toMatchObject({ text: 'Letter only' });
    expect((await versionsOf(noResume)).map((v) => v.kind)).toEqual(['cover-letter']);
  });

  it('records none without a Persona', async () => {
    const { id } = await created({ status: 'saved' });

    expect(await updated(id, { status: 'applied' })).toMatchObject({
      sentResumeId: null,
      sentCoverLetterId: null,
    });
  });

  it('freezes the newly picked Persona’s Documents when one request picks it and sends', async () => {
    const old = await personaWithDocuments('Old resume', 'Old letter');
    const picked = await personaWithDocuments('New resume', 'New letter');
    const { id } = await created({ status: 'saved', personaId: old });

    const sent = await updated(id, { status: 'applied', personaId: picked });

    expect(await version(sent.sentResumeId)).toMatchObject({
      personaId: picked,
      text: 'New resume',
    });
    expect(await version(sent.sentCoverLetterId)).toMatchObject({
      personaId: picked,
      text: 'New letter',
    });
    expect(await versionsOf(old)).toEqual([]);
  });

  it('records none when one request clears the Persona and sends', async () => {
    const personaId = await personaWithDocuments();
    const { id } = await created({ status: 'saved', personaId });

    expect(await updated(id, { status: 'applied', personaId: null })).toMatchObject({
      sentResumeId: null,
      sentCoverLetterId: null,
    });
    expect(await versionsOf(personaId)).toEqual([]);
  });

  it('freezes an archived Persona’s Documents, the one it keeps', async () => {
    const personaId = await personaWithDocuments();
    const { id } = await created({ status: 'saved', personaId });

    expect(
      (await request('PATCH', `/api/personas/${personaId}`, { archived: true })).statusCode,
    ).toBe(200);

    const sent = await updated(id, { status: 'applied' });

    expect(await version(sent.sentResumeId)).toMatchObject({ personaId, kind: 'resume' });
    expect(await version(sent.sentCoverLetterId)).toMatchObject({
      personaId,
      kind: 'cover-letter',
    });
  });

  it('freezes nothing for a newly picked archived Persona it refuses', async () => {
    const archived = await personaWithDocuments();
    expect(
      (await request('PATCH', `/api/personas/${archived}`, { archived: true })).statusCode,
    ).toBe(200);
    const { id } = await created({ status: 'saved' });

    const res = await request('PATCH', `/api/applications/${id}`, {
      status: 'applied',
      personaId: archived,
    });

    expect(res.statusCode).toBe(409);
    expect(await versionsOf(archived)).toEqual([]);
  });
});

describe('a sent Application', () => {
  it('keeps its Versions between sent statuses and when its Persona changes, freezing nothing', async () => {
    const personaId = await personaWithDocuments();
    const other = await personaWithDocuments('Other resume', 'Other letter');
    const { id } = await created({ status: 'saved', personaId });
    const sent = await updated(id, { status: 'applied' });

    const recorded = {
      sentResumeId: sent.sentResumeId,
      sentCoverLetterId: sent.sentCoverLetterId,
    };

    await write(personaId, 'resume', 'Edited since');

    for (const status of ['interviewing', 'offer', 'rejected', 'withdrawn', 'accepted'] as const) {
      expect(await updated(id, { status })).toMatchObject(recorded);
    }

    expect(await updated(id, { personaId: other })).toMatchObject(recorded);
    expect(await updated(id, { personaId: other, status: 'applied' })).toMatchObject(recorded);
    expect(await updated(id, { personaId: null })).toMatchObject(recorded);
    expect(await versionsOf(personaId)).toHaveLength(2);
    expect(await versionsOf(other)).toEqual([]);
  });

  it('clears both when it moves back to saved, and records anew when it’s sent again', async () => {
    const personaId = await personaWithDocuments();
    const { id } = await created({ personaId });

    expect(await updated(id, { status: 'saved' })).toMatchObject({
      sentResumeId: null,
      sentCoverLetterId: null,
    });
    expect(await read(id)).toMatchObject({ sentResumeId: null, sentCoverLetterId: null });

    await write(personaId, 'resume', 'Second resume');

    const again = await updated(id, { status: 'applied' });

    expect(await version(again.sentResumeId)).toMatchObject({ text: 'Second resume' });
  });

  it('records the first send’s Versions when two sends race, the loser’s staying unused', async () => {
    const first = await personaWithDocuments('First resume', 'First letter');
    const second = await personaWithDocuments('Second resume', 'Second letter');
    const { id } = await created({ status: 'saved' });

    // Each picks its own Persona and sends. Whichever transaction runs first moves it out of
    // `saved` and records its Persona's Versions; the other keeps them and only changes the
    // Persona, so the Versions are never the final Persona's.
    await Promise.all([
      updated(id, { status: 'applied', personaId: first }),
      updated(id, { status: 'applied', personaId: second }),
    ]);

    const final = await read(id);
    const resume = await version(final.sentResumeId);
    const coverLetter = await version(final.sentCoverLetterId);

    expect(resume.personaId).not.toBe(final.personaId);
    expect(coverLetter.personaId).toBe(resume.personaId);
  });
});

describe('sending an Application on create', () => {
  it('freezes its Persona’s Documents for any status but saved, none given included', async () => {
    const personaId = await personaWithDocuments();

    for (const status of [undefined, 'applied', 'offer'] as const) {
      const application = await created({ personaId, ...(status && { status }) });

      expect(await version(application.sentResumeId)).toMatchObject({ text: 'My resume' });
      expect(await version(application.sentCoverLetterId)).toMatchObject({ text: 'Dear Acme' });
    }

    // The draft never changed, so each send reused the same two.
    expect(await versionsOf(personaId)).toHaveLength(2);
  });

  it('records none and freezes nothing when saved, or without a Persona', async () => {
    const personaId = await personaWithDocuments();

    expect(await created({ personaId, status: 'saved' })).toMatchObject({
      sentResumeId: null,
      sentCoverLetterId: null,
    });
    expect(await versionsOf(personaId)).toEqual([]);
    expect(await created({ status: 'applied' })).toMatchObject({
      sentResumeId: null,
      sentCoverLetterId: null,
    });
  });
});

describe('Applications sent before Versions were recorded', () => {
  it('read as none, and decode as none from a server that leaves the fields out', async () => {
    const { id } = await created();

    await t.db
      .update(applications)
      .set({ sentResumeId: null, sentCoverLetterId: null })
      .where(eq(applications.id, id));

    const stored = await read(id);

    expect(stored).toMatchObject({ sentResumeId: null, sentCoverLetterId: null });

    const { sentResumeId: _, sentCoverLetterId: __, ...older } = stored;

    expect(Schema.decodeSync(Application)(older)).toMatchObject({
      sentResumeId: null,
      sentCoverLetterId: null,
    });
  });
});
