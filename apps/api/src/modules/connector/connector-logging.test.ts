// What the Connector's tool calls leave behind (ADR-0096): one log line each, with the tool, its
// outcome, how long it took and the user's id, never its arguments or result; and a tool error,
// an expected outcome, reaches no one in Sentry. Its own file: one app per process may capture
// Sentry events (`errorEvents`).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ErrorEvent } from '@sentry/node';
import { Option, Schema } from 'effect';
import {
  connectorToken,
  mcpPost,
  mcpSession,
  setupTestApp,
  signUp,
  type RpcMessage,
} from '#test/helpers';
import { MCP_REQUESTS_PER_MINUTE, SUGGEST_CALLS_PER_HOUR } from './rate-limit.js';

const INITIALIZE: RpcMessage = {
  jsonrpc: '2.0',
  id: 0,
  method: 'initialize',
  params: {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'roundtable-test', version: '0' },
  },
};

/** A marker no log line may contain: it's in the Job description and the resume. */
const SECRET = 'marker-7f3a9c';

const LogLine = Schema.fromJsonString(
  Schema.Struct({
    msg: Schema.String,
    limit: Schema.optional(Schema.Number),
    per: Schema.optional(Schema.String),
    tool: Schema.optional(Schema.String),
    outcome: Schema.optional(Schema.String),
    ms: Schema.optional(Schema.Number),
    userId: Schema.optional(Schema.String),
  }),
);

const readLogLine = Schema.decodeUnknownOption(LogLine);

describe("the Connector's tool calls", () => {
  const lines: string[] = [];
  const errorEvents: ErrorEvent[] = [];

  const t = setupTestApp({ logStream: { write: (line) => void lines.push(line) }, errorEvents });

  /** The log lines whose message is `msg`. */
  const logged = (msg: string) =>
    lines.flatMap((line) => {
      const entry = readLogLine(line);

      return Option.isSome(entry) && entry.value.msg === msg ? [entry.value] : [];
    });

  const toolCalls = () => logged('Connector tool call');

  beforeAll(() => t.migrate());

  beforeEach(async () => {
    await t.reset();
    lines.length = 0;
    errorEvents.length = 0;
  });

  afterAll(() => t.close());

  it('log one line each, ok or not, without arguments or results, and report no tool error', async () => {
    const { cookie, user } = await signUp(t);

    const persona = await t.inject({
      method: 'POST',
      url: '/api/personas',
      payload: { name: 'Backend' },
      headers: { cookie },
    });

    const personaId = persona.json<{ id: string }>().id;

    await t.inject({
      method: 'PUT',
      url: `/api/personas/${personaId}/documents/resume`,
      payload: { text: `Resume ${SECRET}`, revision: 0 },
      headers: { cookie },
    });

    const created = await t.inject({
      method: 'POST',
      url: '/api/applications',
      payload: { company: 'Acme', jobTitle: 'SWE', status: 'saved', personaId },
      headers: { cookie },
    });

    const id = created.json<{ id: string }>().id;

    await t.inject({
      method: 'PUT',
      url: `/api/applications/${id}/job-description`,
      payload: { text: `Posting ${SECRET}` },
      headers: { cookie },
    });

    const mcp = await mcpSession(t, await connectorToken(t, user.id));
    const found = await mcp.tool('get_application', { id });
    const missing = await mcp.tool('get_application', { id: crypto.randomUUID() });

    expect(found.text).toContain(SECRET);
    expect(missing.isError).toBe(true);

    expect(toolCalls()).toEqual([
      expect.objectContaining({ tool: 'get_application', outcome: 'ok', userId: user.id }),
      expect.objectContaining({ tool: 'get_application', outcome: 'error', userId: user.id }),
    ]);

    // How long the call took, not a time of day.
    for (const call of toolCalls()) {
      expect(call.ms).toBeGreaterThanOrEqual(0);
      expect(call.ms).toBeLessThan(60_000);
    }

    expect(lines.join('\n')).not.toContain(SECRET);
    expect(errorEvents).toEqual([]);
  });

  it('log save_job_description’s calls, ok or refused, never with the text', async () => {
    const { cookie, user } = await signUp(t);

    const created = await t.inject({
      method: 'POST',
      url: '/api/applications',
      payload: { company: 'Acme', jobTitle: 'SWE', status: 'saved' },
      headers: { cookie },
    });

    const applicationId = created.json<{ id: string }>().id;
    const mcp = await mcpSession(t, await connectorToken(t, user.id));
    const text = `Posting ${SECRET}`;
    const saved = await mcp.tool('save_job_description', { applicationId, text });
    const refused = await mcp.tool('save_job_description', { applicationId, text });

    expect(saved.isError).toBe(false);
    expect(refused.isError).toBe(true);

    expect(toolCalls()).toEqual([
      expect.objectContaining({ tool: 'save_job_description', outcome: 'ok', userId: user.id }),
      expect.objectContaining({ tool: 'save_job_description', outcome: 'error', userId: user.id }),
    ]);
    expect(lines.join('\n')).not.toContain(SECRET);
    expect(errorEvents).toEqual([]);
  });

  it('log a call the client cancels as cancelled', async () => {
    const { user } = await signUp(t);
    const token = await connectorToken(t, user.id);
    const init = await mcpPost(t, token, INITIALIZE);
    const session = init.headers.get('mcp-session-id') ?? undefined;

    await init.text();
    await (
      await mcpPost(t, token, { jsonrpc: '2.0', method: 'notifications/initialized' }, session)
    ).text();

    // Holding the Applications table, so the call waits on its query until the client cancels it.
    const lock = await t.db.$client.connect();
    let call: Promise<Response> | undefined;

    try {
      await lock.query('begin');
      await lock.query('lock table applications in access exclusive mode');

      call = mcpPost(
        t,
        token,
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'list_applications', arguments: {} },
        },
        session,
      );

      await waitForQueryWaitingOnLock();

      await (
        await mcpPost(
          t,
          token,
          { jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 1 } },
          session,
        )
      ).text();
    } finally {
      await lock.query('rollback');
      lock.release();
    }

    await (await call).text();

    expect(toolCalls()).toEqual([
      expect.objectContaining({ tool: 'list_applications', outcome: 'cancelled', userId: user.id }),
    ]);
  });

  /** Waits until a query on the test database is blocked on a lock. */
  async function waitForQueryWaitingOnLock() {
    for (let tries = 0; tries < 500; tries++) {
      const { rows } = await t.db.$client.query<{ waiting: number }>(
        `select count(*)::int as waiting from pg_stat_activity
         where datname = current_database() and wait_event_type = 'Lock'`,
      );

      if ((rows[0]?.waiting ?? 0) > 0) return;

      await new Promise((resolve) => setTimeout(resolve, 10));
    }

    throw new Error('no query waited on the lock');
  }

  it('log a request refused for the limit, with the user', async () => {
    const { user } = await signUp(t);
    const token = await connectorToken(t, user.id);

    const init = await mcpPost(t, token, INITIALIZE);
    const session = init.headers.get('mcp-session-id') ?? undefined;

    await init.text();

    for (let i = 0; i < MCP_REQUESTS_PER_MINUTE; i++) {
      await (await mcpPost(t, token, { jsonrpc: '2.0', id: 1, method: 'ping' }, session)).text();
    }

    expect(logged('Connector rate limited')).toEqual([
      expect.objectContaining({
        limit: MCP_REQUESTS_PER_MINUTE,
        per: 'requests a minute',
        userId: user.id,
      }),
    ]);
  });

  it('log a suggest call refused for the hour, with the user', async () => {
    const { user } = await signUp(t);
    const tools = await mcpSession(t, await connectorToken(t, user.id));

    const missing = {
      applicationId: '00000000-0000-4000-8000-000000000000',
      kind: 'resume',
      suggestions: [{ passage: 'a', replacement: 'b', reason: 'c', newClaim: false }],
    };

    for (let i = 0; i <= SUGGEST_CALLS_PER_HOUR; i++) await tools.tool('suggest', missing);

    expect(logged('Connector rate limited')).toEqual([
      expect.objectContaining({
        limit: SUGGEST_CALLS_PER_HOUR,
        per: 'suggest calls an hour',
        userId: user.id,
      }),
    ]);

    // Each call, the refused one included, is logged as suggest's.
    expect(toolCalls()).toHaveLength(SUGGEST_CALLS_PER_HOUR + 1);
    expect(toolCalls()).toEqual(
      Array.from({ length: SUGGEST_CALLS_PER_HOUR + 1 }, () =>
        expect.objectContaining({ tool: 'suggest', outcome: 'error', userId: user.id }),
      ),
    );
    expect(errorEvents).toEqual([]);
  });
});
