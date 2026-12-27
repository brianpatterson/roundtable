import { eq } from 'drizzle-orm';
import { Cause, Effect, ErrorReporter, Schema } from 'effect';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  APPLICATION_STATUSES,
  ApplicationNotFound,
  MAX_JOB_DESCRIPTION,
  type Application,
} from '@roundtable/contract';
import { setupTestApp, signUp, type InjectResponse, type Json } from '#test/helpers';
import { JobDescriptionAlreadySaved, JobDescriptionChanged } from './job-description.js';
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

function request(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH',
  url: string,
  payload?: Json,
  as = cookie,
) {
  return t.inject({ method, url, payload, headers: { cookie: as } });
}

async function create(fields: { readonly [key: string]: Json } = {}) {
  const res = await request('POST', '/api/applications', {
    company: 'Acme',
    jobTitle: 'SWE',
    ...fields,
  });

  return res.json<ApplicationJson>();
}

const expectNotFound = (res: InjectResponse) => {
  expect(res.statusCode).toBe(404);
  expect(() => Schema.decodeUnknownSync(ApplicationNotFound)(res.json())).not.toThrow();
};

const url = (id: string) => `/api/applications/${id}/job-description`;

const getApplication = async (id: string) =>
  (await request('GET', `/api/applications/${id}`)).json<ApplicationJson>();

describe('an Application’s Job description', () => {
  it('is null until one is saved', async () => {
    const { id } = await create();
    const res = await request('GET', url(id));

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ text: null, savedByClaude: false });
  });

  it('is saved trimmed, and read back the same', async () => {
    const { id } = await create();
    const res = await request('PUT', url(id), { text: '  Senior engineer…\n' });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ text: 'Senior engineer…', savedByClaude: false });
    expect((await request('GET', url(id))).json()).toEqual({
      text: 'Senior engineer…',
      savedByClaude: false,
    });
  });

  it.each([
    ['empty', ''],
    ['only whitespace', ' \n\t '],
  ])('is cleared by %s text, stored as null', async (_name, text) => {
    const { id } = await create();

    await request('PUT', url(id), { text: 'Senior engineer' });

    const res = await request('PUT', url(id), { text });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ text: null, savedByClaude: false });
    expect((await request('GET', url(id))).json()).toEqual({ text: null, savedByClaude: false });

    const [row] = await t.db
      .select({ jobDescription: applications.jobDescription })
      .from(applications)
      .where(eq(applications.id, id));

    expect(row?.jobDescription).toBeNull();
  });

  it('keeps the longest text once trimmed', async () => {
    const { id } = await create();
    const longest = 'a'.repeat(MAX_JOB_DESCRIPTION);
    const res = await request('PUT', url(id), { text: ` ${longest}\n` });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ text: longest, savedByClaude: false });
  });

  it.each([
    ['too long once trimmed', 'a'.repeat(MAX_JOB_DESCRIPTION + 1)],
    ['holding a NUL', 'Senior\u0000engineer'],
  ])('refuses text %s with a 400, and changes nothing', async (_name, text) => {
    const { id } = await create();

    await request('PUT', url(id), { text: 'Senior engineer' });

    const before = await getApplication(id);
    const res = await request('PUT', url(id), { text });

    expect(res.statusCode).toBe(400);
    expect((await request('GET', url(id))).json()).toEqual({
      text: 'Senior engineer',
      savedByClaude: false,
    });
    expect((await getApplication(id)).updatedAt).toBe(before.updatedAt);
  });

  it('refuses text over the limit in the database too', async () => {
    const { id } = await create();

    await expect(
      t.db
        .update(applications)
        .set({ jobDescription: 'a'.repeat(MAX_JOB_DESCRIPTION + 1) })
        .where(eq(applications.id, id)),
    ).rejects.toThrow();
  });

  it.each(APPLICATION_STATUSES)('is saved on an Application that is %s', async (status) => {
    const { id } = await create({ status });
    const res = await request('PUT', url(id), { text: 'Senior engineer' });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ text: 'Senior engineer', savedByClaude: false });
    expect((await getApplication(id)).status).toBe(status);
  });

  it('moves the Application’s updatedAt on every save, the same text included', async () => {
    const { id, updatedAt: created } = await create();

    await request('PUT', url(id), { text: 'Senior engineer' });

    const first = (await getApplication(id)).updatedAt;

    await request('PUT', url(id), { text: 'Senior engineer' });

    const second = (await getApplication(id)).updatedAt;

    expect(new Date(first) > new Date(created)).toBe(true);
    expect(new Date(second) > new Date(first)).toBe(true);
  });

  it('moves the Application to the top of the list', async () => {
    const first = await create({ company: 'First' });

    await create({ company: 'Second' });
    await request('PUT', url(first.id), { text: 'Senior engineer' });

    const list = (await request('GET', '/api/applications')).json<ApplicationJson[]>();

    expect(list.map((a) => a.company)).toEqual(['First', 'Second']);
  });

  it('is ApplicationNotFound for a missing Application', async () => {
    const missing = crypto.randomUUID();

    for (const res of [
      await request('GET', url(missing)),
      await request('PUT', url(missing), { text: 'Senior engineer' }),
    ]) {
      expectNotFound(res);
    }
  });

  it('is ApplicationNotFound for another user’s Application, and theirs is left as it was', async () => {
    const { id } = await create();

    await request('PUT', url(id), { text: 'Senior engineer' });

    const { cookie: other } = await signUp(t);

    for (const res of [
      await request('GET', url(id), undefined, other),
      await request('PUT', url(id), { text: 'Something else' }, other),
    ]) {
      expectNotFound(res);
    }

    expect((await request('GET', url(id))).json()).toEqual({
      text: 'Senior engineer',
      savedByClaude: false,
    });
  });

  it('never rides along with the Application in its answers', async () => {
    const created = await create();

    await request('PUT', url(created.id), { text: 'Senior engineer' });

    const updated = await request('PATCH', `/api/applications/${created.id}`, { status: 'offer' });
    const listed = (await request('GET', '/api/applications')).json<ApplicationJson[]>();
    const second = await create({ company: 'Globex' });

    for (const answer of [
      created,
      updated.json<object>(),
      ...listed,
      await getApplication(created.id),
      second,
    ]) {
      expect(answer).not.toHaveProperty('jobDescription');
    }
  });
});

// Claude's save refusing to replace a Job description, or losing a race with the user, is an
// expected outcome, not a fault: error tracking must never send either to Sentry.
describe('the refusals of Claude’s save', () => {
  const reported = (cause: Cause.Cause<unknown>) => {
    const errors: string[] = [];

    const reporter = ErrorReporter.layer([
      ErrorReporter.make(({ error }) => void errors.push(error.name)),
    ]);

    Effect.runSync(ErrorReporter.report(cause).pipe(Effect.provide(reporter)));

    return errors;
  };

  it('reports an unexpected failure, so the reporter below is listening', () => {
    expect(reported(Cause.die(new TypeError('unexpected')))).toEqual(['TypeError']);
  });

  it.each([
    ['JobDescriptionAlreadySaved', new JobDescriptionAlreadySaved()],
    ['JobDescriptionChanged', new JobDescriptionChanged()],
  ])('never reports %s', (_name, error) => {
    expect(reported(Cause.fail(error))).toEqual([]);
  });
});
