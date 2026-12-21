// The Connector's `suggest` tool (ADR-0096) and the guidance served with it, the MCP prompt
// `suggest` and the MCP skill: what it saves, the Fork it tailors first, each tool error, the
// hour's limit, and that it acts for the token's user alone. Its log line is in
// connector-logging.test.ts.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Schema } from 'effect';
import { MAX_PENDING_SUGGESTIONS, MAX_VERSIONS, type DocumentKind } from '@roundtable/contract';
import { connectorToken, env, mcpSession, setupTestApp, signUp, type Json } from '#test/helpers';
import { SUGGEST_CALLS_PER_HOUR } from './rate-limit.js';

const t = setupTestApp();
const ORIGIN = new URL(env.BETTER_AUTH_URL).origin;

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

const RESUME = 'Ada Lovelace\nLed a team of five.';
const POSTING = 'We want someone who has led teams and shipped Rust.';

function request(method: 'GET' | 'POST' | 'PUT', url: string, payload?: Json, as = me) {
  return t.inject({ method, url, payload, headers: { cookie: as.cookie } });
}

/** A new Persona of `as`'s, with these drafts. */
async function persona(
  drafts: Partial<Record<DocumentKind, string>> = { resume: RESUME },
  as = me,
) {
  const created = await request('POST', '/api/personas', { name: 'Backend' }, as);

  expect(created.statusCode).toBe(201);

  const id = created.json<{ id: string }>().id;

  for (const [kind, text] of Object.entries(drafts)) {
    const saved = await request(
      'PUT',
      `/api/personas/${id}/documents/${kind}`,
      { text, revision: 0 },
      as,
    );

    expect(saved.statusCode).toBe(200);
  }

  return id;
}

/** A new Application of `as`'s, saved unless `status` says otherwise, with the posting. */
async function application(
  fields: { personaId?: string; status?: string; posting?: string | null } = {},
  as = me,
) {
  const { posting = POSTING, ...rest } = fields;

  const created = await request(
    'POST',
    '/api/applications',
    { company: 'Acme', jobTitle: 'SWE', status: 'saved', ...rest },
    as,
  );

  expect(created.statusCode).toBe(201);

  const id = created.json<{ id: string }>().id;

  if (posting !== null) {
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

/** Whether `as`'s Application has a Fork of `kind`. */
async function hasFork(applicationId: string, kind: DocumentKind = 'resume', as = me) {
  const res = await request(
    'GET',
    `/api/applications/${applicationId}/documents/${kind}/fork`,
    undefined,
    as,
  );

  return res.statusCode === 200;
}

/** The Fork's pending Suggestions, as the web app lists them. */
async function pendingOn(applicationId: string, kind: DocumentKind = 'resume', as = me) {
  const res = await request(
    'GET',
    `/api/applications/${applicationId}/documents/${kind}/fork/suggestions`,
    undefined,
    as,
  );

  return res.statusCode === 200 ? res.json<unknown[]>().length : 0;
}

const LEAD = {
  passage: 'Led a team of five.',
  replacement: 'Led a team of five engineers shipping Rust services.',
  reason: 'The posting asks for team leadership and Rust.',
  jobQuote: 'led teams and shipped Rust',
  newClaim: true,
};

async function suggest(args: { readonly [key: string]: Json }, as = me) {
  return (await mcpSession(t, await connectorToken(t, as.id))).tool('suggest', args);
}

describe('suggest', () => {
  it('tailors a Fork from the draft, saves the Suggestions, and says where to decide them', async () => {
    const id = await application({ personaId: await persona() });

    const first = await suggest({ applicationId: id, kind: 'resume', suggestions: [LEAD] });

    expect(first).toMatchObject({
      isError: false,
      structured: {
        tailored: true,
        saved: 1,
        pending: 1,
        max: MAX_PENDING_SUGGESTIONS.resume,
        page: `${ORIGIN}/applications/${id}/documents/resume`,
      },
    });

    const second = await suggest({
      applicationId: id,
      kind: 'resume',
      suggestions: [
        { passage: 'Ada Lovelace', replacement: 'Ada King', reason: 'Her title.', newClaim: false },
      ],
    });

    expect(second.structured).toMatchObject({ tailored: false, saved: 1, pending: 2 });
    expect(await pendingOn(id)).toBe(2);
  });

  it("answers the same tool error for another user's, a sent and a missing Application, tailoring and saving nothing", async () => {
    const other = await signUp(t);
    const them = { cookie: other.cookie, id: other.user.id };
    const theirs = await application({ personaId: await persona(undefined, them) }, them);
    const sent = await application({ personaId: await persona(), status: 'applied' });

    const answers = await Promise.all(
      [theirs, sent, '00000000-0000-4000-8000-000000000000'].map((applicationId) =>
        suggest({ applicationId, kind: 'resume', suggestions: [LEAD] }),
      ),
    );

    for (const answer of answers) {
      expect(answer.isError).toBe(true);
      expect(answer.text).toContain('No saved Application with that id');
    }

    expect(await hasFork(theirs, 'resume', them)).toBe(false);
    expect(await hasFork(sent)).toBe(false);
  });

  it('asks for a Persona when the Application has none', async () => {
    const answer = await suggest({
      applicationId: await application(),
      kind: 'resume',
      suggestions: [LEAD],
    });

    expect(answer.isError).toBe(true);
    expect(answer.text).toContain('has no Persona');
  });

  it("asks for the draft when the Persona's is empty", async () => {
    const id = await application({ personaId: await persona({ resume: RESUME }) });
    const answer = await suggest({ applicationId: id, kind: 'cover-letter', suggestions: [LEAD] });

    expect(answer.isError).toBe(true);
    expect(answer.text).toContain("The Persona's cover letter is empty");
    expect(await hasFork(id, 'cover-letter')).toBe(false);
  });

  it('asks the user to delete Versions when tailoring would pass the limit', async () => {
    const personaId = await persona();

    await t.db.$client.query(
      `insert into document_versions (persona_id, kind, number, text)
       select $1, 'resume', n, 'Filler ' || n from generate_series(1, $2::int) as n`,
      [personaId, MAX_VERSIONS],
    );

    const id = await application({ personaId });
    const answer = await suggest({ applicationId: id, kind: 'resume', suggestions: [LEAD] });

    expect(answer.isError).toBe(true);
    expect(answer.text).toContain('too many saved Versions');
    expect(await hasFork(id)).toBe(false);
  });

  it("keeps the Fork it tailored when a Suggestion doesn't fit, and says so", async () => {
    const id = await application({ personaId: await persona() });

    const answer = await suggest({
      applicationId: id,
      kind: 'resume',
      suggestions: [LEAD, { ...LEAD, passage: 'Not in the resume.' }],
    });

    expect(answer.isError).toBe(true);
    expect(answer.text).toContain("suggestion 2's passage doesn't occur exactly once");
    expect(answer.text).toContain('was kept');
    expect(await hasFork(id)).toBe(true);
    expect(await pendingOn(id)).toBe(0);
  });

  it('says when a jobQuote is not in the posting, saving nothing', async () => {
    const id = await application({ personaId: await persona() });

    const answer = await suggest({
      applicationId: id,
      kind: 'resume',
      suggestions: [{ ...LEAD, jobQuote: 'Go and Kubernetes' }],
    });

    expect(answer.text).toContain("suggestion 1's jobQuote isn't in the job description");
    expect(await pendingOn(id)).toBe(0);
  });

  it('says how many fit past the pending limit, saving nothing', async () => {
    const letter = 'Dear Acme,\none two three four five six';
    const id = await application({ personaId: await persona({ 'cover-letter': letter }) });
    const words = ['one', 'two', 'three', 'four', 'five'];

    const filled = await suggest({
      applicationId: id,
      kind: 'cover-letter',
      suggestions: words.map((word) => ({
        passage: word,
        replacement: word.toUpperCase(),
        reason: 'Louder.',
        newClaim: false,
      })),
    });

    expect(filled.structured).toMatchObject({ saved: 5, pending: 5, max: 5 });

    const over = await suggest({
      applicationId: id,
      kind: 'cover-letter',
      suggestions: [{ passage: 'six', replacement: 'SIX', reason: 'Louder.', newClaim: false }],
    });

    expect(over.isError).toBe(true);
    expect(over.text).toContain(
      'already has 5 pending Suggestions of at most 5, so send at most 0',
    );
    expect(await pendingOn(id, 'cover-letter')).toBe(5);
  });

  it(`refuses the ${SUGGEST_CALLS_PER_HOUR + 1}th call in an hour, every call counted`, async () => {
    const session = await mcpSession(t, await connectorToken(t, me.id));

    const missing = {
      applicationId: '00000000-0000-4000-8000-000000000000',
      kind: 'resume',
      suggestions: [LEAD],
    };

    for (let i = 0; i < SUGGEST_CALLS_PER_HOUR; i++) {
      expect((await session.tool('suggest', missing)).text).toContain('No saved Application');
    }

    const refused = await session.tool('suggest', missing);

    expect(refused.isError).toBe(true);
    expect(refused.text).toMatch(
      /More than 30 suggest calls in an hour\. The next is allowed in 60 minutes/,
    );

    // Another user has their own hour.
    const other = await signUp(t);

    expect((await suggest(missing, { cookie: other.cookie, id: other.user.id })).text).toContain(
      'No saved Application',
    );
  });
});

const PromptAnswer = Schema.Struct({
  messages: Schema.Array(Schema.Struct({ content: Schema.Struct({ text: Schema.String }) })),
});

const PromptList = Schema.Struct({
  prompts: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      title: Schema.optional(Schema.String),
      description: Schema.optional(Schema.String),
      arguments: Schema.optional(
        Schema.Array(
          Schema.Struct({
            name: Schema.String,
            description: Schema.optional(Schema.String),
            required: Schema.optional(Schema.Boolean),
          }),
        ),
      ),
    }),
  ),
});

const ResourceAnswer = Schema.Struct({
  contents: Schema.Array(Schema.Struct({ uri: Schema.String, text: Schema.String })),
});

const ToolList = Schema.Struct({
  tools: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      annotations: Schema.optional(
        Schema.Struct({
          readOnlyHint: Schema.optional(Schema.Boolean),
          destructiveHint: Schema.optional(Schema.Boolean),
          idempotentHint: Schema.optional(Schema.Boolean),
          openWorldHint: Schema.optional(Schema.Boolean),
        }),
      ),
    }),
  ),
});

describe('the guidance', () => {
  it('lists suggest as writing, but not destructively', async () => {
    const session = await mcpSession(t, await connectorToken(t, me.id));
    const { tools } = Schema.decodeUnknownSync(ToolList)((await session.call('tools/list')).result);

    expect(tools.find((tool) => tool.name === 'suggest')?.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    });
  });

  it('serves the MCP prompt suggest, naming the Application when given one', async () => {
    const session = await mcpSession(t, await connectorToken(t, me.id));

    const answer = await session.call('prompts/get', {
      name: 'suggest',
      arguments: { application: 'Acme' },
    });

    const { messages } = Schema.decodeUnknownSync(PromptAnswer)(answer.result);
    const text = messages.map((message) => message.content.text).join('');

    expect(text).toContain('Find my saved Application in Roundtable for: Acme');
    expect(text).toContain('Never invent experience');
  });

  it("lists the prompt's application as optional, and serves it without one", async () => {
    const session = await mcpSession(t, await connectorToken(t, me.id));

    const { prompts } = Schema.decodeUnknownSync(PromptList)(
      (await session.call('prompts/list')).result,
    );

    expect(prompts.find((prompt) => prompt.name === 'suggest')?.arguments).toEqual([
      expect.objectContaining({ name: 'application', required: false }),
    ]);

    const answer = await session.call('prompts/get', { name: 'suggest' });
    const { messages } = Schema.decodeUnknownSync(PromptAnswer)(answer.result);

    expect(messages.map((message) => message.content.text).join('')).toContain(
      'Pick one of my saved Applications in Roundtable with me',
    );
  });

  // A client shows these when the user picks a prompt and fills in its argument.
  it('lists the prompt with a title and description, and describes its application', async () => {
    const session = await mcpSession(t, await connectorToken(t, me.id));

    const { prompts } = Schema.decodeUnknownSync(PromptList)(
      (await session.call('prompts/list')).result,
    );

    const described = expect.stringMatching(/\w/);

    expect(prompts.find((prompt) => prompt.name === 'suggest')).toEqual({
      name: 'suggest',
      title: described,
      description: described,
      arguments: [{ name: 'application', description: described, required: false }],
    });
  });

  it('serves the MCP skill', async () => {
    const session = await mcpSession(t, await connectorToken(t, me.id));

    const answer = await session.call('resources/read', {
      uri: 'skill://roundtable/tailoring/SKILL.md',
    });

    const { contents } = Schema.decodeUnknownSync(ResourceAnswer)(answer.result);

    expect(contents[0]?.text).toContain('name: tailoring');
    expect(contents[0]?.text).toContain('Never invent experience');
  });
});
