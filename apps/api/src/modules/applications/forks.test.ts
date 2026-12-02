// Forks (GLOSSARY.md, ADR-0092): a saved Application's own copy of its Persona's resume or cover
// letter, tailored, read, edited and discarded through the applications endpoints, which check the
// Application and ask personas' `Documents` (ADR-0044). Through the API, on the real database.
// Strays and deleting an Application's Forks are in personas' forks.test.ts, which can read the
// table.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Schema } from 'effect';
import {
  ApplicationDocument,
  ApplicationHasForks,
  ApplicationHasNoPersona,
  ApplicationNotFound,
  ApplicationSent,
  DocumentEmpty,
  DraftChanged,
  Fork,
  ForkNotFound,
  ForkSent,
  VersionSummary,
  type DocumentKind,
} from '@roundtable/contract';
import { setupTestApp, signUp, type InjectResponse, type Json } from '#test/helpers';

const t = setupTestApp();
let cookie: string;

beforeAll(() => t.migrate());

beforeEach(async () => {
  await t.reset();
  ({ cookie } = await signUp(t));
});

afterAll(() => t.close());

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
  error:
    | typeof ApplicationNotFound
    | typeof ApplicationSent
    | typeof ApplicationHasNoPersona
    | typeof ApplicationHasForks
    | typeof DocumentEmpty
    | typeof DraftChanged
    | typeof ForkNotFound,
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
async function write(personaId: string, kind: DocumentKind, text: string, as = cookie) {
  const { revision } = (await request('GET', documentUrl(personaId, kind), undefined, as)).json<{
    revision: number;
  }>();

  const res = await request('PUT', documentUrl(personaId, kind), { text, revision }, as);

  expect(res.statusCode).toBe(200);
}

const draft = async (personaId: string, kind: DocumentKind) =>
  (await request('GET', documentUrl(personaId, kind))).json<{ text: string; revision: number }>();

/** The Versions of the Persona's Document, newest first, through personas' endpoint. */
const versionsOf = async (personaId: string, kind: DocumentKind) =>
  (await request('GET', `${documentUrl(personaId, kind)}/versions`)).json<
    (typeof VersionSummary.Encoded)[]
  >();

/** A Persona with a resume and a cover letter, named after the resume (names are unique). */
async function personaWithDocuments(resume = 'My resume', coverLetter = 'Dear Acme', as = cookie) {
  const id = await createPersona(resume, as);

  await write(id, 'resume', resume, as);
  await write(id, 'cover-letter', coverLetter, as);

  return id;
}

async function createApplication(fields: { readonly [key: string]: Json } = {}, as = cookie) {
  const res = await request(
    'POST',
    '/api/applications',
    { company: 'Acme', jobTitle: 'SWE', status: 'saved', ...fields },
    as,
  );

  expect(res.statusCode).toBe(201);

  return res.json<{ id: string; personaId: string | null }>().id;
}

const forkUrl = (applicationId: string, kind: DocumentKind) =>
  `/api/applications/${applicationId}/documents/${kind}/fork`;

const tailor = (applicationId: string, kind: DocumentKind, as = cookie) =>
  request('POST', forkUrl(applicationId, kind), undefined, as);

async function tailored(applicationId: string, kind: DocumentKind = 'resume') {
  const res = await tailor(applicationId, kind);

  expect(res.statusCode).toBe(201);

  return res.json<ForkJson>();
}

const putFork = (applicationId: string, kind: DocumentKind, text: string, revision: number) =>
  request('PUT', forkUrl(applicationId, kind), { text, revision });

describe('tailoring a Fork', () => {
  it('freezes the draft as a Version and copies it at revision 1, leaving the draft as it was', async () => {
    const personaId = await personaWithDocuments();
    const applicationId = await createApplication({ personaId });
    const before = await draft(personaId, 'resume');

    const fork = await tailored(applicationId);

    const [version] = await versionsOf(personaId, 'resume');

    expect(version).toMatchObject({ number: 1, label: null });
    expect(Object.keys(fork).sort()).toEqual(
      [
        'applicationId',
        'id',
        'kind',
        'revision',
        'sentAt',
        'text',
        'updatedAt',
        'versionId',
      ].sort(),
    );
    expect(fork).toMatchObject({
      applicationId,
      kind: 'resume',
      versionId: version?.id,
      text: 'My resume',
      revision: 1,
      sentAt: null,
    });
    expect(() => Schema.decodeSync(Fork)(fork)).not.toThrow();
    expect(await draft(personaId, 'resume')).toEqual(before);
    expect(await versionsOf(personaId, 'cover-letter')).toEqual([]);
  });

  it('reuses the latest Version when the draft hasn’t changed since, and freezes a changed one anew', async () => {
    const personaId = await personaWithDocuments();

    const labeled = await request('POST', `${documentUrl(personaId, 'resume')}/versions`, {
      label: 'Original',
    });

    expect(labeled.statusCode).toBe(201);

    const first = await tailored(await createApplication({ personaId }));

    expect(first.versionId).toBe(labeled.json<{ id: string }>().id);

    await write(personaId, 'resume', 'Edited resume');

    const second = await tailored(await createApplication({ personaId, company: 'Globex' }));
    const [latest] = await versionsOf(personaId, 'resume');

    expect(latest).toMatchObject({ id: second.versionId, number: 2, label: null });
    expect(second.text).toBe('Edited resume');
  });

  it('answers the Fork it has, unchanged, and freezes nothing', async () => {
    const personaId = await personaWithDocuments();
    const applicationId = await createApplication({ personaId });
    const first = await tailored(applicationId);

    expect((await putFork(applicationId, 'resume', 'Tailored', 1)).statusCode).toBe(200);

    await write(personaId, 'resume', 'Changed since');

    const again = await tailored(applicationId);

    expect(again).toMatchObject({ id: first.id, text: 'Tailored', revision: 2 });
    expect(await versionsOf(personaId, 'resume')).toHaveLength(1);
  });

  it('creates one Fork when two tailorings run at once, and both answer it', async () => {
    const personaId = await personaWithDocuments();
    const applicationId = await createApplication({ personaId });

    const [a, b] = await Promise.all([
      tailor(applicationId, 'resume'),
      tailor(applicationId, 'resume'),
    ]);

    expect(a?.statusCode).toBe(201);
    expect(b?.statusCode).toBe(201);
    expect(a?.json<ForkJson>().id).toBe(b?.json<ForkJson>().id);
    expect(await versionsOf(personaId, 'resume')).toHaveLength(1);
  });

  it('tailors each kind on its own', async () => {
    const personaId = await personaWithDocuments();
    const applicationId = await createApplication({ personaId });

    const resume = await tailored(applicationId, 'resume');
    const coverLetter = await tailored(applicationId, 'cover-letter');

    expect(coverLetter).toMatchObject({ kind: 'cover-letter', text: 'Dear Acme' });
    expect(coverLetter.id).not.toBe(resume.id);
  });

  it('is DocumentEmpty for an empty draft, written or not, and creates nothing', async () => {
    const personaId = await createPersona();
    await write(personaId, 'resume', 'Emptied');
    await write(personaId, 'resume', '');
    const applicationId = await createApplication({ personaId });

    expectError(await tailor(applicationId, 'resume'), 409, DocumentEmpty);
    expectError(await tailor(applicationId, 'cover-letter'), 409, DocumentEmpty);
    expect(await versionsOf(personaId, 'resume')).toEqual([]);
    expectError(await request('GET', forkUrl(applicationId, 'resume')), 404, ForkNotFound);
  });

  it('is ApplicationHasNoPersona without a Persona', async () => {
    const applicationId = await createApplication();

    expectError(await tailor(applicationId, 'resume'), 409, ApplicationHasNoPersona);
  });

  it('is ApplicationSent for an Application that isn’t saved, and freezes nothing for it', async () => {
    const personaId = await personaWithDocuments();
    const applicationId = await createApplication({ personaId, status: 'applied' });
    const frozen = await versionsOf(personaId, 'resume');

    await write(personaId, 'resume', 'Changed since');

    expectError(await tailor(applicationId, 'resume'), 409, ApplicationSent);
    expect(await versionsOf(personaId, 'resume')).toEqual(frozen);
  });

  it('tailors an archived Persona’s Document like an active one’s', async () => {
    const personaId = await personaWithDocuments();
    const applicationId = await createApplication({ personaId });

    expect(
      (await request('PATCH', `/api/personas/${personaId}`, { archived: true })).statusCode,
    ).toBe(200);

    expect(await tailored(applicationId)).toMatchObject({ text: 'My resume', revision: 1 });
  });
});

describe('reading a Fork', () => {
  it('answers the Fork, and ForkNotFound for a kind it has none of', async () => {
    const personaId = await personaWithDocuments();
    const applicationId = await createApplication({ personaId });
    const fork = await tailored(applicationId);

    const res = await request('GET', forkUrl(applicationId, 'resume'));

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(fork);
    expectError(await request('GET', forkUrl(applicationId, 'cover-letter')), 404, ForkNotFound);
  });

  it('is ForkNotFound for an Application with no Persona', async () => {
    const applicationId = await createApplication();

    expectError(await request('GET', forkUrl(applicationId, 'resume')), 404, ForkNotFound);
  });

  it('still reads once the Application is sent, marked sent and otherwise unchanged', async () => {
    const personaId = await personaWithDocuments();
    const applicationId = await createApplication({ personaId });
    const fork = await tailored(applicationId);

    expect(
      (await request('PATCH', `/api/applications/${applicationId}`, { status: 'applied' }))
        .statusCode,
    ).toBe(200);

    expect((await request('GET', forkUrl(applicationId, 'resume'))).json()).toEqual({
      ...fork,
      sentAt: expect.any(String),
    });
  });
});

describe('editing a Fork', () => {
  it('saves it as the next revision from the one it’s at, leaving the draft and Version as they were', async () => {
    const personaId = await personaWithDocuments();
    const applicationId = await createApplication({ personaId });
    const fork = await tailored(applicationId);

    expect((await putFork(applicationId, 'resume', 'Second', 1)).statusCode).toBe(200);
    expect((await putFork(applicationId, 'resume', 'Third', 2)).statusCode).toBe(200);

    const res = await putFork(applicationId, 'resume', 'For Acme', 3);

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      id: fork.id,
      versionId: fork.versionId,
      text: 'For Acme',
      revision: 4,
    });
    expect((await request('GET', forkUrl(applicationId, 'resume'))).json()).toMatchObject({
      text: 'For Acme',
      revision: 4,
    });
    expect((await draft(personaId, 'resume')).text).toBe('My resume');

    const version = await request('GET', `/api/versions/${fork.versionId}`);

    expect(version.json()).toMatchObject({ text: 'My resume' });
  });

  it('keeps an empty text', async () => {
    const personaId = await personaWithDocuments();
    const applicationId = await createApplication({ personaId });
    await tailored(applicationId);

    const res = await putFork(applicationId, 'resume', '', 1);

    expect(res.json()).toMatchObject({ text: '', revision: 2 });
  });

  it('is DraftChanged from any other revision, and the Fork is unchanged', async () => {
    const personaId = await personaWithDocuments();
    const applicationId = await createApplication({ personaId });
    const fork = await tailored(applicationId);

    for (const revision of [0, 2, 5]) {
      expectError(await putFork(applicationId, 'resume', 'Stale', revision), 409, DraftChanged);
    }

    expect((await request('GET', forkUrl(applicationId, 'resume'))).json()).toEqual(fork);
  });

  it('saves exactly one of two saves from one revision', async () => {
    const personaId = await personaWithDocuments();
    const applicationId = await createApplication({ personaId });
    await tailored(applicationId);

    const results = await Promise.all([
      putFork(applicationId, 'resume', 'From one tab', 1),
      putFork(applicationId, 'resume', 'From another', 1),
    ]);

    expect(results.map((res) => res.statusCode).sort()).toEqual([200, 409]);
    expect((await request('GET', forkUrl(applicationId, 'resume'))).json()).toMatchObject({
      revision: 2,
    });
  });

  it('is ForkNotFound for a kind it has none of, or with no Persona', async () => {
    const personaId = await personaWithDocuments();
    const applicationId = await createApplication({ personaId });

    expectError(await putFork(applicationId, 'resume', 'Text', 1), 404, ForkNotFound);
    expectError(await putFork(await createApplication(), 'resume', 'Text', 1), 404, ForkNotFound);
  });
});

describe('discarding a Fork', () => {
  it('deletes it and keeps the Version it came from; a second discard is ForkNotFound', async () => {
    const personaId = await personaWithDocuments();
    const applicationId = await createApplication({ personaId });
    const fork = await tailored(applicationId);

    const res = await request('DELETE', forkUrl(applicationId, 'resume'));

    expect(res.statusCode).toBe(204);
    expectError(await request('GET', forkUrl(applicationId, 'resume')), 404, ForkNotFound);
    expect((await request('GET', `/api/versions/${fork.versionId}`)).statusCode).toBe(200);
    expectError(await request('DELETE', forkUrl(applicationId, 'resume')), 404, ForkNotFound);
  });

  it('lets the Application be tailored again from its Persona’s draft', async () => {
    const personaId = await personaWithDocuments();
    const applicationId = await createApplication({ personaId });
    const first = await tailored(applicationId);
    await putFork(applicationId, 'resume', 'Tailored', 1);

    expect((await request('DELETE', forkUrl(applicationId, 'resume'))).statusCode).toBe(204);

    const again = await tailored(applicationId);

    expect(again.id).not.toBe(first.id);
    expect(again).toMatchObject({ text: 'My resume', revision: 1, versionId: first.versionId });
  });
});

describe('a sent Application’s Forks', () => {
  it('can’t be edited or discarded: ApplicationSent, and they stay', async () => {
    const personaId = await personaWithDocuments();
    const applicationId = await createApplication({ personaId });
    const fork = await tailored(applicationId);

    expect(
      (await request('PATCH', `/api/applications/${applicationId}`, { status: 'applied' }))
        .statusCode,
    ).toBe(200);

    expectError(await putFork(applicationId, 'resume', 'Late', 1), 409, ApplicationSent);
    expectError(await request('DELETE', forkUrl(applicationId, 'resume')), 409, ApplicationSent);
    expectError(await tailor(applicationId, 'cover-letter'), 409, ApplicationSent);
    expect((await request('GET', forkUrl(applicationId, 'resume'))).json()).toEqual({
      ...fork,
      sentAt: expect.any(String),
    });
  });
});

const send = async (applicationId: string, status = 'applied') => {
  const res = await request('PATCH', `/api/applications/${applicationId}`, { status });

  expect(res.statusCode).toBe(200);

  return res.json<{ sentResumeId: string | null; sentCoverLetterId: string | null }>();
};

const forkOf = async (applicationId: string, kind: DocumentKind = 'resume') =>
  (await request('GET', forkUrl(applicationId, kind))).json<ForkJson>();

describe('sending an Application with Forks', () => {
  it('records the Fork and marks it sent, and freezes the cover letter draft as today', async () => {
    const personaId = await personaWithDocuments();
    const applicationId = await createApplication({ personaId });
    const fork = await tailored(applicationId);
    await putFork(applicationId, 'resume', 'For Acme', 1);

    const sent = await send(applicationId);
    const [letter] = await versionsOf(personaId, 'cover-letter');

    expect(sent.sentResumeId).toBe(fork.id);
    expect(sent.sentCoverLetterId).toBe(letter?.id);
    expect((await forkOf(applicationId)).sentAt).toEqual(expect.any(String));
    // Only the Version tailoring froze: the Fork's kind freezes nothing more.
    expect(await versionsOf(personaId, 'resume')).toHaveLength(1);
  });

  it('records the Fork once when two sends race', async () => {
    const personaId = await personaWithDocuments();
    const applicationId = await createApplication({ personaId });
    const fork = await tailored(applicationId, 'cover-letter');

    await Promise.all([send(applicationId), send(applicationId, 'interviewing')]);

    const final = (await request('GET', `/api/applications/${applicationId}`)).json<{
      sentCoverLetterId: string;
    }>();

    expect(final.sentCoverLetterId).toBe(fork.id);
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

const documentsOf = async (applicationId: string, as = cookie) => {
  const res = await request('GET', `/api/applications/${applicationId}/documents`, undefined, as);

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
    const [latest] = await versionsOf(personaId, 'cover-letter');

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
    const [resume] = await versionsOf(personaId, 'resume');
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
        },
      },
    ]);

    const letterOnly = await createPersona('Letter only');
    await write(letterOnly, 'cover-letter', 'Dear Globex');

    expect(
      (await documentsOf(await createApplication({ personaId: letterOnly, status: 'applied' })))[0],
    ).toEqual({ kind: 'resume', source: 'none' });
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

    expect((await request('GET', `/api/applications/${applicationId}`)).json()).toMatchObject({
      personaId,
      company: 'Acme',
      status: 'saved',
    });
    expect(await versionsOf(other, 'resume')).toEqual([]);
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
  it('is ApplicationNotFound on every Fork endpoint, as a missing one is', async () => {
    const personaId = await personaWithDocuments();
    const applicationId = await createApplication({ personaId });
    const fork = await tailored(applicationId);
    const other = await signUp(t, 'other@example.com');

    for (const id of [applicationId, MISSING_ID]) {
      for (const [method, payload] of [
        ['POST', undefined],
        ['GET', undefined],
        ['PUT', { text: 'Not yours', revision: 1 }],
        ['DELETE', undefined],
      ] as const) {
        expectError(
          await request(method, forkUrl(id, 'resume'), payload, other.cookie),
          404,
          ApplicationNotFound,
        );
      }
    }

    expect((await request('GET', forkUrl(applicationId, 'resume'))).json()).toEqual(fork);
  });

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
