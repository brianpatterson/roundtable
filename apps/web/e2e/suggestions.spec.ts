// Covers: applications, identity
import type { APIRequestContext, Page } from '@playwright/test';
import { CONNECTOR_TOKEN_PORT } from './paths';
import { openMore } from './application-page';
import { checkLooks, expect, test } from './support';

// The Suggestions panel on a Fork's page (ADR-0124), with Suggestions made the way Claude makes
// them: the Connector's `suggest` tool on /mcp (ADR-0096), with a token from the test API's own
// listener in place of claude.ai's sign-in.

const RESUME = '# Ada Lovelace\n\nAnalyst of engines.\n\n- Notes on the Analytical Engine';

/**
 * The Persona `name`, with its resume written: made the first time, then reused, since a user has
 * at most 20 Personas (`MAX_PERSONAS`) and every browser test signs in as the same one. Returns
 * its id.
 */
async function personaWithResume(page: Page, name: string) {
  const listed = await page.request.get('/api/personas');

  // SAFETY: GET /api/personas answers the contract's Persona list, each with an id and a name.
  const personas = (await listed.json()) as { id: string; name: string }[];
  const found = personas.find((persona) => persona.name === name);

  const id =
    found?.id ??
    (await (async () => {
      const created = await page.request.post('/api/personas', { data: { name } });

      expect(created.status()).toBe(201);

      // SAFETY: a 201 from POST /api/personas is the contract's Persona, which has an id.
      return ((await created.json()) as { id: string }).id;
    })());

  const resume = await page.request.get(`/api/personas/${id}/documents/resume`);

  // SAFETY: GET .../documents/resume answers the contract's Document, with its text and revision.
  const { text, revision } = (await resume.json()) as { text: string; revision: number };

  if (text !== RESUME) {
    const written = await page.request.put(`/api/personas/${id}/documents/resume`, {
      data: { text: RESUME, revision },
    });

    expect(written.status()).toBe(200);
  }

  return id;
}

/**
 * A saved Application at `company`, with the Persona `personaName` (its resume written) and,
 * unless `withPosting` is false, a Job description the user saved, all through the API. Returns
 * the Application's id.
 */
async function savedApplication(
  page: Page,
  personaName: string,
  company: string,
  withPosting = true,
) {
  const personaId = await personaWithResume(page, personaName);

  const created = await page.request.post('/api/applications', {
    data: { company, jobTitle: 'Engineer', status: 'saved', personaId },
  });

  expect(created.status()).toBe(201);

  // SAFETY: a 201 from POST /api/applications is the contract's Application, which has an id.
  const { id } = (await created.json()) as { id: string };

  if (!withPosting) return id;

  const posted = await page.request.put(`/api/applications/${id}/job-description`, {
    data: { text: 'We want an engineer who knows computing engines.' },
  });

  expect(posted.status()).toBe(200);

  return id;
}

/** A Connector token for the signed-in user, from the test API's listener. */
async function connectorToken(page: Page) {
  const session = await page.request.get('/api/auth/get-session');

  // SAFETY: a signed-in get-session answers Better Auth's session, whose user has an id.
  const { user } = (await session.json()) as { user: { id: string } };

  const issued = await page.request.post(`http://127.0.0.1:${CONNECTOR_TOKEN_PORT}/`, {
    data: { userId: user.id },
  });

  expect(issued.status()).toBe(201);

  // SAFETY: the listener answers 201 with `{ token }` (apps/api/test/browser-server.ts).
  return ((await issued.json()) as { token: string }).token;
}

/** A JSON-RPC answer from /mcp, sent as JSON or as one server-sent event. */
interface RpcAnswer {
  readonly result?: { readonly isError?: boolean; readonly structuredContent?: ToolResult };
  readonly error?: { readonly message: string };
}

/** What `suggest` answers (apps/api/src/modules/connector/tools.ts). */
interface Suggested {
  readonly tailored: boolean;
  readonly saved: number;
  readonly pending: number;
  readonly max: number;
  readonly page: string;
}

/** One Suggestion as `suggest` takes it: the contract's `NewSuggestion`. */
interface NewSuggestion {
  readonly passage: string;
  readonly replacement: string;
  readonly reason: string;
  readonly jobQuote?: string;
  readonly newClaim: boolean;
}

/** `suggest`'s arguments. */
interface SuggestArgs {
  readonly applicationId: string;
  readonly kind: 'resume' | 'cover-letter';
  readonly suggestions: readonly NewSuggestion[];
}

/** What `save_job_description` answers. */
interface SavedJobDescription {
  readonly saved: true;
}

/** What a tool this client calls answers. */
type ToolResult = Suggested | SavedJobDescription;

/** `save_job_description`'s arguments. */
interface SaveJobDescriptionArgs {
  readonly applicationId: string;
  readonly text: string;
}

/** A tool this client calls, with its arguments. */
type ToolCall =
  | { readonly name: 'suggest'; readonly arguments: SuggestArgs }
  | { readonly name: 'save_job_description'; readonly arguments: SaveJobDescriptionArgs };

/** A JSON-RPC message this client sends: `initialize`, its notification, or `tools/call`. */
interface RpcMessage {
  readonly jsonrpc: '2.0';
  readonly id?: number;
  readonly method: 'initialize' | 'notifications/initialized' | 'tools/call';
  readonly params?:
    | {
        readonly protocolVersion: string;
        readonly capabilities: Record<never, never>;
        readonly clientInfo: { readonly name: string; readonly version: string };
      }
    | ToolCall;
}

/** Calls the Connector's `suggest` as an MCP client does: initialize, then the tool. */
async function suggest(
  request: APIRequestContext,
  token: string,
  args: SuggestArgs,
): Promise<Suggested> {
  // SAFETY: a `suggest` call answers `suggest`'s success schema (apps/api/src/modules/connector/tools.ts).
  return (await callTool(request, token, { name: 'suggest', arguments: args })) as Suggested;
}

/** Calls one of the Connector's tools as an MCP client does, and answers its structured result. */
async function callTool(
  request: APIRequestContext,
  token: string,
  call: ToolCall,
): Promise<ToolResult> {
  const post = (body: RpcMessage, session?: string) =>
    request.post('/mcp', {
      headers: {
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': '2025-06-18',
        authorization: `Bearer ${token}`,
        ...(session && { 'mcp-session-id': session }),
      },
      data: body,
    });

  const init = await post({
    jsonrpc: '2.0',
    id: 0,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'roundtable-browser-test', version: '0' },
    },
  });

  expect(init.status()).toBe(200);

  const session = init.headers()['mcp-session-id'];

  await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, session);

  const called = await post({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: call }, session);

  const text = await called.text();
  const json = text.startsWith('{') ? text : /^data: (.*)$/m.exec(text)?.[1];

  if (!json) throw new Error(`no JSON-RPC answer: ${called.status()} ${text}`);

  // SAFETY: /mcp answers JSON-RPC, and tools/call's result is MCP's CallToolResult.
  const { result, error } = JSON.parse(json) as RpcAnswer;

  if (!result?.structuredContent || result.isError)
    throw new Error(`${call.name} failed: ${error?.message ?? text}`);

  return result.structuredContent;
}

// Every test signs in as one user, whose Connected apps `connector.spec.ts` expects empty: the
// token's client is disconnected after each test, however it ends.
test.afterEach(async ({ page }) => {
  const listed = await page.request.get('/api/me/connected-apps');

  // SAFETY: GET /api/me/connected-apps answers the contract's ConnectedApp list, each with an id.
  for (const { id } of (await listed.json()) as { id: string }[]) {
    expect((await page.request.delete(`/api/me/connected-apps/${id}`)).status()).toBe(204);
  }
});

test('a Fork without Suggestions says what to ask Claude, and links to Connect Claude', async ({
  page,
}, testInfo) => {
  // Each project and each retry adds its own, so no attempt finds another's.
  const suffix = `${testInfo.project.name} ${testInfo.retry}`;
  const company = `Babbage ${suffix}`;
  const id = await savedApplication(page, `Suggester ${testInfo.project.name}`, company);

  const tailored = await page.request.post(`/api/applications/${id}/documents/resume/fork`);

  expect(tailored.status()).toBe(201);

  await page.goto(`/applications/${id}/documents/resume`);
  await expect(
    page.getByText(`In Claude, ask “Suggest edits to my resume for ${company}”`, { exact: false }),
  ).toBeVisible();

  await checkLooks(page, testInfo, 'suggestions-empty');

  await page.getByRole('link', { name: 'Connect Claude' }).click();

  await expect(page).toHaveURL('/account#connect-claude');

  const connect = page.getByRole('region', { name: 'Connect Claude' });

  await expect(connect).toBeInViewport();
  await expect(connect.getByText(new URL('/mcp', page.url()).href)).toBeVisible();

  await checkLooks(page, testInfo, 'account-connect-claude');
});

test('Suggestions made through /mcp show on the Fork’s page, and Accept applies one', async ({
  page,
}, testInfo) => {
  const suffix = `${testInfo.project.name} ${testInfo.retry}`;
  const company = `Lovelace ${suffix}`;
  const id = await savedApplication(page, `Suggester ${testInfo.project.name}`, company);

  // `suggest` tailors the Fork itself, as it does for an Application that has none yet.
  const answer = await suggest(page.request, await connectorToken(page), {
    applicationId: id,
    kind: 'resume',
    suggestions: [
      {
        passage: 'Analyst of engines.',
        replacement: 'Analyst of computing engines.',
        reason: 'The posting asks for computing engines.',
        jobQuote: 'computing engines',
        newClaim: false,
      },
      {
        passage: '- Notes on the Analytical Engine',
        replacement: '- Published notes on the Analytical Engine',
        reason: 'Saying they were published shows reach.',
        newClaim: true,
      },
    ],
  });

  expect(answer).toMatchObject({ tailored: true, saved: 2, pending: 2 });
  expect(new URL(answer.page).pathname).toBe(`/applications/${id}/documents/resume`);

  await page.goto(`/applications/${id}/documents/resume`);

  const panel = page.getByRole('region', { name: 'Suggestions (2)' });
  const toggle = panel.getByRole('button', { name: 'Suggestions (2)' });

  // Opens the panel, collapsed again when another Theme reloads the page.
  const open = async () => {
    if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();

    await expect(panel.getByRole('listitem')).toHaveCount(2);
  };

  await open();
  await expect(panel.getByText('New claim', { exact: true })).toBeVisible();

  await checkLooks(page, testInfo, 'suggestions-panel', open);

  await panel.getByRole('listitem').first().getByRole('button', { name: 'Accept' }).click();

  await expect(page.getByRole('textbox', { name: 'Tailored resume' })).toHaveValue(
    /Analyst of computing engines\./,
  );
  await expect(page.getByRole('region', { name: 'Suggestions (1)' })).toBeVisible();
});

test('a Job description Claude saved through /mcp says so, and an unchecked quote says it wasn’t checked', async ({
  page,
}, testInfo) => {
  const suffix = `${testInfo.project.name} ${testInfo.retry}`;
  const company = `Menabrea ${suffix}`;
  const id = await savedApplication(page, `Suggester ${testInfo.project.name}`, company, false);
  const token = await connectorToken(page);

  // Suggested before any posting is saved, so its quote is taken as given; then Claude saves the
  // posting it read, as the guidance says.
  await suggest(page.request, token, {
    applicationId: id,
    kind: 'resume',
    suggestions: [
      {
        passage: 'Analyst of engines.',
        replacement: 'Analyst of computing engines.',
        reason: 'The posting asks for computing engines.',
        jobQuote: 'computing engines',
        newClaim: false,
      },
    ],
  });

  expect(
    await callTool(page.request, token, {
      name: 'save_job_description',
      arguments: { applicationId: id, text: 'We want an engineer who knows computing engines.' },
    }),
  ).toEqual({ saved: true });

  await page.goto(`/applications/${id}`);
  await openMore(page);

  const posting = page.getByRole('region', { name: 'Job description' });

  await expect(posting.getByText('We want an engineer who knows computing engines.')).toBeVisible();
  await expect(posting.getByText('Saved by Claude', { exact: true })).toBeVisible();

  await checkLooks(page, testInfo, 'job-description-saved-by-claude', () => openMore(page));

  await page.goto(`/applications/${id}/documents/resume`);

  const panel = page.getByRole('region', { name: 'Suggestions (1)' });
  const toggle = panel.getByRole('button', { name: 'Suggestions (1)' });

  // Opens the panel, collapsed again when another Theme reloads the page.
  const open = async () => {
    if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();

    await expect(panel.getByRole('listitem')).toHaveCount(1);
  };

  await open();
  await expect(
    panel.getByRole('listitem').getByText('Not checked against the posting', { exact: true }),
  ).toBeVisible();
  await expect(panel.getByText('Saved by Claude', { exact: true })).toBeVisible();

  await checkLooks(page, testInfo, 'suggestions-quote-not-checked', open);
});
