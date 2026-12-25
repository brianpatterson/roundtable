// The Connector's `save_job_description` tool (ADR-0129): it fills a blank Job description of a
// saved Application, marked as Claude's, and changes nothing else, for the token's user alone. Its
// log line is in connector-logging.test.ts.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Schema } from 'effect';
import { MAX_JOB_DESCRIPTION } from '@roundtable/contract';
import { connectorToken, mcpSession, setupTestApp, signUp, type Json } from '#test/helpers';

const t = setupTestApp();

interface User {
  readonly cookie: string;
  readonly id: string;
}

let me: User;

beforeAll(() => t.migrate());

beforeEach(async () => {
  await t.reset();

  const { cookie, user } = await signUp(t);

  me = { cookie, id: user.id };
});

afterAll(() => t.close());

const POSTING = 'We want someone who has led teams and shipped Rust.';

function request(method: 'GET' | 'POST' | 'PUT', url: string, payload?: Json, as = me) {
  return t.inject({ method, url, payload, headers: { cookie: as.cookie } });
}

/** A new Application of `as`'s, saved unless `status` says otherwise, with `posting` if given. */
async function application(
  fields: { company?: string; status?: string; posting?: string } = {},
  as = me,
) {
  const { posting, ...rest } = fields;

  const created = await request(
    'POST',
    '/api/applications',
    { company: 'Acme', jobTitle: 'SWE', status: 'saved', ...rest },
    as,
  );

  expect(created.statusCode).toBe(201);

  const id = created.json<{ id: string }>().id;

  if (posting !== undefined) {
    const put = await request(
      'PUT',
      `/api/applications/${id}/job-description`,
      { text: posting },
      as,
    );

    expect(put.statusCode).toBe(200);
  }

  return id;
}

/**
 * `as`'s Application as the app reads it: its Job description, whether Claude saved it, and when
 * it was last updated. What a refused call must leave as it was.
 */
async function row(id: string, as = me) {
  const job = await request('GET', `/api/applications/${id}/job-description`, undefined, as);
  const found = await request('GET', `/api/applications/${id}`, undefined, as);
  const { text, savedByClaude } = job.json<{ text: string | null; savedByClaude: boolean }>();

  return {
    jobDescription: text,
    jobDescriptionByClaude: savedByClaude,
    updatedAt: found.json<{ updatedAt: string }>().updatedAt,
  };
}

async function tools(as = me) {
  return mcpSession(t, await connectorToken(t, as.id));
}

const readToolList = Schema.decodeUnknownSync(
  Schema.Struct({
    tools: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        description: Schema.String,
        inputSchema: Schema.Unknown,
        outputSchema: Schema.Unknown,
        annotations: Schema.Record(Schema.String, Schema.Boolean),
      }),
    ),
  }),
);

describe('save_job_description', () => {
  it('is listed as a write that destroys nothing, is not idempotent and stays closed-world', async () => {
    const { tools: listed } = readToolList((await (await tools()).call('tools/list')).result);
    const save = listed.find(({ name }) => name === 'save_job_description');

    expect(save?.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    });
  });

  it('tells the model to save only the posting’s own words, and what to leave out past the limit', async () => {
    const { tools: listed } = readToolList((await (await tools()).call('tools/list')).result);
    const save = listed.find(({ name }) => name === 'save_job_description');

    expect(save?.description).toContain("only the posting's own words");
    expect(save?.description).toContain('menus');
    expect(save?.description).toContain('footers');
    expect(save?.description).toContain('leave out the least relevant parts');

    // Described on the text as sent: one added after the contract's trim would be lost here.
    expect(save?.inputSchema).toMatchObject({
      properties: {
        applicationId: { format: 'uuid', description: expect.stringMatching(/\w/) },
        text: { type: 'string', description: expect.stringContaining(String(MAX_JOB_DESCRIPTION)) },
      },
      required: ['applicationId', 'text'],
    });

    expect(save?.outputSchema).toMatchObject({ required: ['saved'] });
  });

  it('fills a blank, trimmed and marked as Claude’s, moves the Application up the list, and answers saved', async () => {
    const older = await application({ company: 'Older' });

    await application({ company: 'Newer' });

    const before = await row(older);

    const answer = await (
      await tools()
    ).tool('save_job_description', {
      applicationId: older,
      text: `  ${POSTING}\n`,
    });

    expect(answer).toMatchObject({ isError: false, structured: { saved: true } });

    const after = await row(older);

    expect(after).toMatchObject({ jobDescription: POSTING, jobDescriptionByClaude: true });
    expect(new Date(after.updatedAt) > new Date(before.updatedAt)).toBe(true);

    const listed = (await request('GET', '/api/applications')).json<{ company: string }[]>();

    expect(listed.map(({ company }) => company)).toEqual(['Older', 'Newer']);
    expect((await request('GET', `/api/applications/${older}/job-description`)).json()).toEqual({
      text: POSTING,
      savedByClaude: true,
    });
  });

  it('keeps the longest text', async () => {
    const id = await application();
    const longest = 'a'.repeat(MAX_JOB_DESCRIPTION);

    const answer = await (
      await tools()
    ).tool('save_job_description', {
      applicationId: id,
      text: ` ${longest} `,
    });

    expect(answer.isError).toBe(false);
    expect((await row(id))?.jobDescription).toBe(longest);
  });

  it.each([
    ['blank', ' \n\t '],
    ['empty', ''],
    ['too long once trimmed', 'a'.repeat(MAX_JOB_DESCRIPTION + 1)],
    ['holding a NUL', 'Senior\u0000engineer'],
  ])('refuses a %s text as malformed, as a bad id is, saving nothing', async (_name, text) => {
    const id = await application();
    const before = await row(id);

    const answer = await (
      await tools()
    ).call('tools/call', {
      name: 'save_job_description',
      arguments: { applicationId: id, text },
    });

    expect(answer.error).toMatchObject({ code: -32602 });
    expect(answer.result).toBeUndefined();
    expect(await row(id)).toEqual(before);
  });

  it('refuses an id that is not a UUID as malformed', async () => {
    const answer = await (
      await tools()
    ).call('tools/call', {
      name: 'save_job_description',
      arguments: { applicationId: 'nope', text: POSTING },
    });

    expect(answer.error).toEqual({ code: -32602, message: expect.stringContaining('UUID') });
  });

  it.each([
    [
      'the user',
      async (id: string) =>
        request('PUT', `/api/applications/${id}/job-description`, { text: POSTING }),
    ],
    [
      'Claude',
      async (id: string) =>
        (await tools()).tool('save_job_description', { applicationId: id, text: POSTING }),
    ],
  ])('changes nothing when %s already saved one, and says one is saved', async (_who, save) => {
    const id = await application();

    await save(id);

    const before = await row(id);

    const answer = await (
      await tools()
    ).tool('save_job_description', {
      applicationId: id,
      text: 'Something else.',
    });

    expect(answer.isError).toBe(true);
    expect(answer.text).toContain('already has a job description');
    expect(await row(id)).toEqual(before);
  });

  it('answers the same tool error for a missing Application and one that is not saved, changing nothing', async () => {
    const sent = await application({ status: 'applied' });
    const before = await row(sent);
    const mcp = await tools();

    for (const applicationId of [sent, crypto.randomUUID()]) {
      const answer = await mcp.tool('save_job_description', { applicationId, text: POSTING });

      expect(answer.isError).toBe(true);
      expect(answer.text).toContain('No saved Application with that id');
    }

    expect(await row(sent)).toEqual(before);
  });

  it("answers another user's saved Applications, with or without a Job description, as missing, and leaves them as they were", async () => {
    const other = await signUp(t);
    const them = { cookie: other.cookie, id: other.user.id };
    const blank = await application({ company: 'Blank' }, them);
    const filled = await application({ company: 'Filled', posting: POSTING }, them);
    const before = [await row(blank, them), await row(filled, them)];
    const mcp = await tools();

    const missing = await mcp.tool('save_job_description', {
      applicationId: crypto.randomUUID(),
      text: 'Mine.',
    });

    for (const applicationId of [blank, filled]) {
      const answer = await mcp.tool('save_job_description', { applicationId, text: 'Mine.' });

      expect(answer).toEqual(missing);
    }

    expect([await row(blank, them), await row(filled, them)]).toEqual(before);
    expect(before.map(({ jobDescription }) => jobDescription)).toEqual([null, POSTING]);
  });

  it('says to try again when the user clears it between the write and the read that explains it', async () => {
    const id = await application({ posting: POSTING });

    // Clears the Job description as the write starts, after the write's snapshot: the write then
    // finds one and matches nothing, and the read after it finds none, as when the user clears it
    // in between.
    await t.db.$client.query(`
      create function clear_job_description() returns trigger language plpgsql as $$
      begin
        if pg_trigger_depth() = 1 then
          update applications set job_description = null where job_description is not null;
        end if;
        return null;
      end $$;
      create trigger clear_job_description before update on applications
        for each statement execute function clear_job_description();
    `);

    try {
      const answer = await (
        await tools()
      ).tool('save_job_description', {
        applicationId: id,
        text: 'Something else.',
      });

      expect(answer.isError).toBe(true);
      expect(answer.text).toContain('Try again');
    } finally {
      await t.db.$client.query(`
        drop trigger clear_job_description on applications;
        drop function clear_job_description();
      `);
    }

    expect((await row(id))?.jobDescription).toBeNull();
  });
});

describe('the Job description the user saves', () => {
  it.each([
    ['saves', POSTING],
    ['clears', ''],
  ])('is the user’s again once they %s it', async (_how, text) => {
    const id = await application();

    await (await tools()).tool('save_job_description', { applicationId: id, text: 'By Claude.' });

    const put = await request('PUT', `/api/applications/${id}/job-description`, { text });

    expect(put.json()).toEqual({ text: text === '' ? null : text, savedByClaude: false });
    expect((await row(id))?.jobDescriptionByClaude).toBe(false);
  });
});
