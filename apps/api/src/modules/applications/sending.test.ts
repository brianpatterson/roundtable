// Sending an Application (GLOSSARY.md, ADR-0092), the rules of ./sending.ts: what a create or an
// update that moves it out of `saved` freezes and records (its Forks, marked sent, and its
// Persona's drafts frozen as Versions), what moving it back to saved clears, the Persona change
// it refuses while it has Forks, and what it sends or sent. Through the API, on the real database.
// A send or a move back to saved that failed halfway is in personas' forks.test.ts, which can
// write the Forks' table.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { Schema } from 'effect';
import {
  Application,
  ApplicationDocument,
  ApplicationHasForks,
  ApplicationNotFound,
  ApplicationSent,
  Fork,
  ForkSent,
  VersionSummary,
  type DocumentKind,
} from '@roundtable/contract';
import { setupTestApp, signUp, type InjectResponse, type Json } from '#test/helpers';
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

type ForkJson = typeof Fork.Encoded;

const MISSING_ID = '00000000-0000-4000-8000-000000000000';

function request(
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  url: string,
  payload?: Json,
  as = cookie,
) {
  return t.inject({ method, url, payload, headers: { cookie: as } });
}

const expectError = (
  res: InjectResponse,
  status: number,
  error: typeof ApplicationNotFound | typeof ApplicationHasForks,
) => {
  expect(res.statusCode).toBe(status);
  expect(() => Schema.decodeUnknownSync(error)(res.json())).not.toThrow();
};

async function createPersona(name = 'Backend engineer', as = cookie) {
  const res = await request('POST', '/api/personas', { name }, as);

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

/** The Versions of the Persona's Documents of `kinds`, through personas' endpoint, newest first. */
async function versionsOf(
  personaId: string,
  kinds: readonly DocumentKind[] = ['resume', 'cover-letter'],
) {
  const listed = await Promise.all(
    kinds.map(async (kind) =>
      (await request('GET', `${documentUrl(personaId, kind)}/versions`)).json<
        (typeof VersionSummary.Encoded)[]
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

/** A saved Application's id, unless `fields` say otherwise. */
const createApplication = async (fields: { readonly [key: string]: Json } = {}) =>
  (await created({ status: 'saved', ...fields })).id;

async function updated(id: string, payload: Json) {
  const res = await request('PATCH', `/api/applications/${id}`, payload);

  expect(res.statusCode).toBe(200);

  return res.json<ApplicationJson>();
}

const send = (id: string, status = 'applied') => updated(id, { status });

const read = async (id: string) =>
  (await request('GET', `/api/applications/${id}`)).json<ApplicationJson>();

const forkUrl = (applicationId: string, kind: DocumentKind) =>
  `/api/applications/${applicationId}/documents/${kind}/fork`;

async function tailored(applicationId: string, kind: DocumentKind = 'resume') {
  const res = await request('POST', forkUrl(applicationId, kind));

  expect(res.statusCode).toBe(201);

  return res.json<ForkJson>();
}

const putFork = (applicationId: string, kind: DocumentKind, text: string, revision: number) =>
  request('PUT', forkUrl(applicationId, kind), { text, revision });

const forkOf = async (applicationId: string, kind: DocumentKind = 'resume') =>
  (await request('GET', forkUrl(applicationId, kind))).json<ForkJson>();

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

describe('a saved Application, updated without being sent', () => {
  it('freezes and records nothing when only its Persona changes', async () => {
    const personaId = await personaWithDocuments();
    const other = await personaWithDocuments('Other resume', 'Other letter');
    const { id } = await created({ status: 'saved', personaId });

    expect(await updated(id, { personaId: other })).toMatchObject({
      status: 'saved',
      personaId: other,
      appliedAt: null,
      sentResumeId: null,
      sentCoverLetterId: null,
    });
    expect(await versionsOf(other)).toEqual([]);
  });

  it('isn’t given an applied date by a change to anything else', async () => {
    const { id } = await created({ status: 'saved' });

    expect(await updated(id, { jobTitle: 'Staff' })).toMatchObject({
      status: 'saved',
      appliedAt: null,
    });
  });

  it('freezes nothing and leaves its Forks unmarked when it’s set to saved again', async () => {
    const personaId = await personaWithDocuments();
    const applicationId = await createApplication({ personaId });
    await tailored(applicationId);

    expect(await send(applicationId, 'saved')).toMatchObject({
      sentResumeId: null,
      sentCoverLetterId: null,
    });
    expect(await versionsOf(personaId, ['cover-letter'])).toEqual([]);
    expect((await forkOf(applicationId)).sentAt).toBeNull();
  });
});

describe('an applied date the user gives (ADR-0130)', () => {
  const LAST_WEEK = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

  it('dates a saved Application sent with it on that day', async () => {
    const { id } = await created({ status: 'saved' });

    const sent = await updated(id, { status: 'applied', appliedAt: LAST_WEEK });

    expect(sent).toMatchObject({ status: 'applied', appliedAt: LAST_WEEK });
    expect(await read(id)).toMatchObject({ appliedAt: LAST_WEEK });
  });

  it('dates it now when the day given is later than the server’s clock', async () => {
    const { id } = await created({ status: 'saved' });
    const before = Date.now();

    const sent = await updated(id, {
      status: 'interviewing',
      appliedAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    });

    const at = Date.parse(sent.appliedAt ?? '');

    expect(at).toBeGreaterThanOrEqual(before - 1000);
    expect(at).toBeLessThanOrEqual(Date.now() + 1000);
  });

  it('is ignored for one already sent', async () => {
    const { id, appliedAt } = await created({ status: 'applied' });

    expect(await updated(id, { status: 'interviewing', appliedAt: LAST_WEEK })).toMatchObject({
      status: 'interviewing',
      appliedAt,
    });
  });

  it('is judged on the row the update locks: ignored when a send wins the race', async () => {
    const { id } = await created({ status: 'saved' });
    const won = new Date('2026-01-02T12:00:00Z');

    const final = await updatedWhile(
      id,
      { status: 'applied', appliedAt: LAST_WEEK },
      { status: 'applied', appliedAt: won },
    );

    expect(final).toMatchObject({ appliedAt: won.toISOString() });
  });

  it('dates it now without one, as before', async () => {
    const { id } = await created({ status: 'saved' });
    const before = Date.now();

    const sent = await send(id);

    expect(Date.parse(sent.appliedAt ?? '')).toBeGreaterThanOrEqual(before - 1000);
  });

  it('is a 400 without a status, with saved, or before 2000, and changes nothing', async () => {
    const { id } = await created({ status: 'saved' });

    for (const payload of [
      { appliedAt: LAST_WEEK },
      { appliedAt: LAST_WEEK, jobTitle: 'Staff' },
      { status: 'saved', appliedAt: LAST_WEEK },
      { status: 'applied', appliedAt: '1999-12-31T23:59:59.999Z' },
      { status: 'applied', appliedAt: 'last week' },
    ]) {
      const res = await request('PATCH', `/api/applications/${id}`, payload);

      expect(res.statusCode).toBe(400);
    }

    expect(await read(id)).toMatchObject({ status: 'saved', jobTitle: 'SWE', appliedAt: null });
    expect(
      await updated(id, { status: 'applied', appliedAt: '2000-01-01T00:00:00.000Z' }),
    ).toMatchObject({ appliedAt: '2000-01-01T00:00:00.000Z' });
  });

  it('is the same 404 on another user’s Application, which stays unchanged', async () => {
    const { id } = await created({ status: 'saved' });
    const other = await signUp(t, 'other@example.com');

    for (const target of [id, MISSING_ID]) {
      expectError(
        await request(
          'PATCH',
          `/api/applications/${target}`,
          { status: 'applied', appliedAt: LAST_WEEK },
          other.cookie,
        ),
        404,
        ApplicationNotFound,
      );
    }

    expect(await read(id)).toMatchObject({ status: 'saved', appliedAt: null });
  });
});

describe('an Application’s Persona, with Forks, changed on its own', () => {
  it('can’t be changed or cleared without a status: ApplicationHasForks', async () => {
    const personaId = await personaWithDocuments();
    const other = await personaWithDocuments('Other resume', 'Other letter');
    const applicationId = await createApplication({ personaId });
    await tailored(applicationId);

    for (const change of [{ personaId: other }, { personaId: null }]) {
      expectError(
        await request('PATCH', `/api/applications/${applicationId}`, change),
        409,
        ApplicationHasForks,
      );
    }

    expect(await read(applicationId)).toMatchObject({ personaId });
  });
});

/** How many reads of an Application's row for update wait on another transaction's lock. */
async function waitingUpdates() {
  const { rows } = await t.db.$client.query<{ waiting: number }>(
    `select count(*)::int as waiting from pg_stat_activity
     where datname = current_database() and wait_event_type = 'Lock'
       and query ilike 'select %from "applications"%for update'`,
  );

  return rows[0]?.waiting;
}

/**
 * Updates the Application `id` with `payload` while another transaction holds its row: the update
 * reads the row and freezes before its own transaction, then waits on the lock while `between`
 * changes the row, as a request racing it would. Answers the update's response.
 */
async function updatedWhile(
  id: string,
  payload: Json,
  between: Partial<typeof applications.$inferInsert>,
) {
  let update: ReturnType<typeof request> | undefined;

  await t.db.transaction(async (tx) => {
    await tx.select().from(applications).where(eq(applications.id, id)).for('update');

    update = request('PATCH', `/api/applications/${id}`, payload);

    await expect.poll(waitingUpdates).toBe(1);
    await tx.update(applications).set(between).where(eq(applications.id, id));
  });

  const res = await update;

  expect(res?.statusCode).toBe(200);

  return res?.json<ApplicationJson>();
}

describe('a send racing another change', () => {
  it('records none for one read as sent but moved back to saved before it records', async () => {
    const personaId = await personaWithDocuments();
    const { id } = await created({ status: 'applied', personaId });

    const final = await updatedWhile(
      id,
      { status: 'interviewing' },
      { status: 'saved', appliedAt: null, sentResumeId: null, sentCoverLetterId: null },
    );

    expect(final).toMatchObject({
      status: 'interviewing',
      appliedAt: expect.any(String),
      sentResumeId: null,
      sentCoverLetterId: null,
    });
  });

  it('records none of what it froze when the Persona changed before it records', async () => {
    const personaId = await personaWithDocuments();
    const other = await personaWithDocuments('Other resume', 'Other letter');
    const { id } = await created({ status: 'saved', personaId });

    const final = await updatedWhile(id, { status: 'applied' }, { personaId: other });

    // It froze its Persona's Documents, which aren't the ones the Application now has.
    expect(await versionsOf(personaId)).toHaveLength(2);
    expect(final).toMatchObject({
      status: 'applied',
      personaId: other,
      sentResumeId: null,
      sentCoverLetterId: null,
    });
  });

  it('keeps what a send that won the race recorded, its own frozen Versions staying unused', async () => {
    const personaId = await personaWithDocuments('Old resume', 'Old letter');
    const won = await created({ status: 'saved', personaId, company: 'Globex' });
    const winner = await updated(won.id, { status: 'applied' });

    await write(personaId, 'resume', 'New resume');
    await write(personaId, 'cover-letter', 'New letter');

    const { id } = await created({ status: 'saved', personaId });

    const recorded = {
      sentResumeId: winner.sentResumeId,
      sentCoverLetterId: winner.sentCoverLetterId,
    };

    const final = await updatedWhile(
      id,
      { status: 'interviewing' },
      { status: 'applied', appliedAt: new Date(), ...recorded },
    );

    // It froze the new drafts, but the send that won recorded the old ones.
    expect(await versionsOf(personaId)).toHaveLength(4);
    expect(final).toMatchObject({ status: 'interviewing', ...recorded });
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

describe('sending an Application with Forks', () => {
  it('records the Fork and marks it sent, and freezes the cover letter draft as today', async () => {
    const personaId = await personaWithDocuments();
    const applicationId = await createApplication({ personaId });
    const fork = await tailored(applicationId);
    await putFork(applicationId, 'resume', 'For Acme', 1);

    const sent = await send(applicationId);
    const [letter] = await versionsOf(personaId, ['cover-letter']);

    expect(sent.sentResumeId).toBe(fork.id);
    expect(sent.sentCoverLetterId).toBe(letter?.id);
    expect((await forkOf(applicationId)).sentAt).toEqual(expect.any(String));
    // Only the Version tailoring froze: the Fork's kind freezes nothing more.
    expect(await versionsOf(personaId, ['resume'])).toHaveLength(1);
  });

  it('records the Fork once when two sends race', async () => {
    const personaId = await personaWithDocuments();
    const applicationId = await createApplication({ personaId });
    const fork = await tailored(applicationId, 'cover-letter');

    await Promise.all([send(applicationId), send(applicationId, 'interviewing')]);

    expect((await read(applicationId)).sentCoverLetterId).toBe(fork.id);
    expect((await forkOf(applicationId, 'cover-letter')).sentAt).toEqual(expect.any(String));
  });

  it('sends an edit made at once whole or refuses it, never changing a Fork it marked', async () => {
    const personaId = await personaWithDocuments();
    const applicationId = await createApplication({ personaId });
    const fork = await tailored(applicationId);

    const [edit, sent] = await Promise.all([
      putFork(applicationId, 'resume', 'Edited while sending', 1),
      send(applicationId),
    ]);

    const final = await forkOf(applicationId);

    expect(sent.sentResumeId).toBe(fork.id);
    expect(final.sentAt).toEqual(expect.any(String));

    if (edit.statusCode === 200) {
      // Saved before the send took the Fork's lock: the send recorded the edited Fork.
      expect(final).toMatchObject({ text: 'Edited while sending', revision: 2 });
    } else {
      // Waited for the send, then found the Fork marked (or the Application sent): unchanged.
      expect(edit.statusCode).toBe(409);
      expect(() =>
        Schema.decodeUnknownSync(Schema.Union([ForkSent, ApplicationSent]))(edit.json()),
      ).not.toThrow();
      expect(final).toMatchObject({ text: 'My resume', revision: 1 });
    }
  });

  it('keeps the Fork marked and recorded between sent statuses', async () => {
    const personaId = await personaWithDocuments();
    const applicationId = await createApplication({ personaId });
    const fork = await tailored(applicationId);
    const sent = await send(applicationId);
    const { sentAt } = await forkOf(applicationId);

    for (const status of ['interviewing', 'offer', 'rejected']) {
      expect(await send(applicationId, status)).toMatchObject({ sentResumeId: fork.id });
    }

    expect(sent.sentResumeId).toBe(fork.id);
    expect((await forkOf(applicationId)).sentAt).toBe(sentAt);
  });

  it('unmarks the Forks and clears the record when it moves back to saved, so they can be edited', async () => {
    const personaId = await personaWithDocuments();
    const applicationId = await createApplication({ personaId });
    await tailored(applicationId);
    await tailored(applicationId, 'cover-letter');
    await send(applicationId);

    expect(await send(applicationId, 'saved')).toMatchObject({
      sentResumeId: null,
      sentCoverLetterId: null,
    });
    expect((await forkOf(applicationId)).sentAt).toBeNull();
    expect((await forkOf(applicationId, 'cover-letter')).sentAt).toBeNull();
    expect((await putFork(applicationId, 'resume', 'Edited again', 1)).statusCode).toBe(200);
  });
});

type DocumentsJson = (typeof ApplicationDocument.Encoded)[];

const documentsOf = async (applicationId: string) => {
  const res = await request('GET', `/api/applications/${applicationId}/documents`);

  expect(res.statusCode).toBe(200);

  const listed = res.json<DocumentsJson>();

  expect(() => Schema.decodeSync(Schema.Array(ApplicationDocument))(listed)).not.toThrow();

  return listed;
};

describe('what an Application sends', () => {
  it('is none of each kind without a Persona, saved or sent', async () => {
    const none = [
      { kind: 'resume', source: 'none' },
      { kind: 'cover-letter', source: 'none' },
    ];

    expect(await documentsOf(await createApplication())).toEqual(none);
    expect(await documentsOf(await createApplication({ status: 'applied' }))).toEqual(none);
  });

  it('is a saved Application’s Fork, and the draft with the Version sending would record', async () => {
    const personaId = await personaWithDocuments();
    const applicationId = await createApplication({ personaId });
    const fork = await tailored(applicationId);

    expect(await documentsOf(applicationId)).toEqual([
      {
        kind: 'resume',
        source: 'fork',
        fork: {
          id: fork.id,
          versionId: fork.versionId,
          versionNumber: 1,
          sentAt: null,
          updatedAt: fork.updatedAt,
          pendingSuggestions: 0,
        },
      },
      { kind: 'cover-letter', source: 'draft', personaId, versionNumber: 1, unchanged: false },
    ]);
  });

  it('numbers the draft as the latest Version when it’s unchanged, else one more', async () => {
    const personaId = await personaWithDocuments();
    const applicationId = await createApplication({ personaId });

    for (const label of ['v1', 'v2']) {
      await write(personaId, 'cover-letter', `Letter ${label}`);
      await request('POST', `${documentUrl(personaId, 'cover-letter')}/versions`, { label });
    }

    const coverLetter = async () => (await documentsOf(applicationId))[1];

    expect(await coverLetter()).toMatchObject({ versionNumber: 2, unchanged: true });

    await write(personaId, 'cover-letter', 'Letter v3');

    expect(await coverLetter()).toMatchObject({ versionNumber: 3, unchanged: false });

    // What sending records is what the entry said.
    const sent = await send(applicationId);
    const [latest] = await versionsOf(personaId, ['cover-letter']);

    expect(latest).toMatchObject({ id: sent.sentCoverLetterId, number: 3 });
  });

  it('is none for an empty draft', async () => {
    const personaId = await createPersona();
    await write(personaId, 'resume', 'Resume');
    await write(personaId, 'cover-letter', 'Emptied');
    await write(personaId, 'cover-letter', '');

    expect((await documentsOf(await createApplication({ personaId })))[1]).toEqual({
      kind: 'cover-letter',
      source: 'none',
    });
  });

  it('is a sent Application’s recorded Fork and Version, and none for what it recorded nothing of', async () => {
    const personaId = await personaWithDocuments();
    const applicationId = await createApplication({ personaId });
    const fork = await tailored(applicationId, 'cover-letter');
    const sent = await send(applicationId);
    const [resume] = await versionsOf(personaId, ['resume']);
    const { sentAt } = await forkOf(applicationId, 'cover-letter');

    expect(resume?.id).toBe(sent.sentResumeId);

    // Changed since: a sent Application shows what it recorded, not the draft.
    await write(personaId, 'resume', 'Changed since');

    expect(await documentsOf(applicationId)).toEqual([
      { kind: 'resume', source: 'version', version: resume },
      {
        kind: 'cover-letter',
        source: 'fork',
        fork: {
          id: fork.id,
          versionId: fork.versionId,
          versionNumber: 1,
          sentAt,
          updatedAt: expect.any(String),
          pendingSuggestions: 0,
        },
      },
    ]);

    const letterOnly = await createPersona('Letter only');
    await write(letterOnly, 'cover-letter', 'Dear Globex');

    expect(
      (await documentsOf(await createApplication({ personaId: letterOnly, status: 'applied' })))[0],
    ).toEqual({ kind: 'resume', source: 'none' });
  });

  it('is none for a record that names no Fork or Version of the user’s', async () => {
    const other = await signUp(t, 'other@example.com');
    const theirs = await request('POST', '/api/personas', { name: 'Theirs' }, other.cookie);
    const theirPersona = theirs.json<{ id: string }>().id;

    const theirDraft = await request(
      'PUT',
      documentUrl(theirPersona, 'cover-letter'),
      { text: 'Their letter', revision: 0 },
      other.cookie,
    );

    expect(theirDraft.statusCode).toBe(200);

    const theirVersion = await request(
      'POST',
      `${documentUrl(theirPersona, 'cover-letter')}/versions`,
      {},
      other.cookie,
    );

    expect(theirVersion.statusCode).toBe(201);

    const { id } = await created({ status: 'applied' });

    // Sending records only the user's own, so only a direct write can name these.
    await t.db
      .update(applications)
      .set({ sentResumeId: MISSING_ID, sentCoverLetterId: theirVersion.json<{ id: string }>().id })
      .where(eq(applications.id, id));

    expect(await documentsOf(id)).toEqual([
      { kind: 'resume', source: 'none' },
      { kind: 'cover-letter', source: 'none' },
    ]);
  });
});

describe('an Application’s Persona, with Forks', () => {
  it('can’t be changed or cleared: ApplicationHasForks, and nothing changes', async () => {
    const personaId = await personaWithDocuments();
    const other = await personaWithDocuments('Other resume', 'Other letter');
    const applicationId = await createApplication({ personaId });
    await tailored(applicationId, 'cover-letter');

    for (const change of [{ personaId: other }, { personaId: null }]) {
      expectError(
        await request('PATCH', `/api/applications/${applicationId}`, {
          ...change,
          company: 'Globex',
          status: 'applied',
        }),
        409,
        ApplicationHasForks,
      );
    }

    expect(await read(applicationId)).toMatchObject({
      personaId,
      company: 'Acme',
      status: 'saved',
    });
    expect(await versionsOf(other, ['resume'])).toEqual([]);
  });

  it('is unaffected by a change naming the Persona it has, or none', async () => {
    const personaId = await personaWithDocuments();
    const applicationId = await createApplication({ personaId });
    await tailored(applicationId);

    for (const change of [{ personaId, company: 'Globex' }, { jobTitle: 'Staff' }]) {
      expect(
        (await request('PATCH', `/api/applications/${applicationId}`, change)).statusCode,
      ).toBe(200);
    }
  });

  it('can be changed once its Forks are discarded', async () => {
    const personaId = await personaWithDocuments();
    const other = await createPersona('Other');
    const applicationId = await createApplication({ personaId });
    await tailored(applicationId);

    expect((await request('DELETE', forkUrl(applicationId, 'resume'))).statusCode).toBe(204);

    const res = await request('PATCH', `/api/applications/${applicationId}`, {
      personaId: other,
    });

    expect(res.statusCode).toBe(200);
  });
});

describe('another user’s Application', () => {
  it('is ApplicationNotFound for what it sends, as a missing one is', async () => {
    const personaId = await personaWithDocuments();
    const applicationId = await createApplication({ personaId });
    await tailored(applicationId);
    const other = await signUp(t, 'other@example.com');

    for (const id of [applicationId, MISSING_ID]) {
      expectError(
        await request('GET', `/api/applications/${id}/documents`, undefined, other.cookie),
        404,
        ApplicationNotFound,
      );
    }
  });

  it('is ApplicationNotFound when changing its Persona, before Forks are checked', async () => {
    const personaId = await personaWithDocuments();
    const applicationId = await createApplication({ personaId });
    await tailored(applicationId);
    const other = await signUp(t, 'other@example.com');
    const theirs = await createPersona('Theirs', other.cookie);

    expectError(
      await request(
        'PATCH',
        `/api/applications/${applicationId}`,
        { personaId: theirs },
        other.cookie,
      ),
      404,
      ApplicationNotFound,
    );
  });
});
