// Covers: applications, identity, personas
import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { CONNECTOR_TOKEN_PORT } from './paths';
import { openMore } from './application-page';
import { checkLooks, expect, test } from './support';

// Suggestions reviewed on the application page, and the resume's preview (ADR-0124), with
// Suggestions made the way Claude makes
// them: the Connector's `suggest` tool on /mcp (ADR-0096), with a token from the test API's own
// listener in place of claude.ai's sign-in.

const RESUME = '# Ada Lovelace\n\nAnalyst of engines.\n\n- Notes on the Analytical Engine';
const COVER_LETTER = 'Dear team,\n\nI would like to apply.\n\nAda';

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

  await writeDocument(page, id, 'resume', RESUME);

  return id;
}

/** Writes Persona `personaId`'s draft of `kind` as `want`, unless it already says that. */
async function writeDocument(
  page: Page,
  personaId: string,
  kind: 'resume' | 'cover-letter',
  want: string,
) {
  const current = await page.request.get(`/api/personas/${personaId}/documents/${kind}`);

  // SAFETY: GET .../documents/:kind answers the contract's Document, with its text and revision.
  const { text, revision } = (await current.json()) as { text: string; revision: number };

  if (text === want) return;

  const written = await page.request.put(`/api/personas/${personaId}/documents/${kind}`, {
    data: { text: want, revision },
  });

  expect(written.status()).toBe(200);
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
  readonly replaces?: string;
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

/** Calls the Connector's `suggest` in an MCP `session`. */
async function suggest(session: McpSession, args: SuggestArgs): Promise<Suggested> {
  // SAFETY: a `suggest` call answers `suggest`'s success schema (apps/api/src/modules/connector/tools.ts).
  return (await session.call({ name: 'suggest', arguments: args })) as Suggested;
}

/** An MCP session: each call of one of the Connector's tools answers its structured result. */
interface McpSession {
  readonly call: (call: ToolCall) => Promise<ToolResult>;
}

/**
 * Opens an MCP session as a client does, with initialize and its notification. A test opens one
 * and reuses it, as a client does: a user may open only 10 in any 10 minutes (the Connector's
 * `MCP_NEW_SESSIONS_PER_TEN_MINUTES`), and every test signs in as the same user.
 */
async function mcpSession(request: APIRequestContext, token: string): Promise<McpSession> {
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

  // Each request in the session has its own JSON-RPC id.
  let lastId = 0;

  return {
    call: async (call) => {
      lastId += 1;

      const called = await post(
        { jsonrpc: '2.0', id: lastId, method: 'tools/call', params: call },
        session,
      );

      const text = await called.text();
      const json = text.startsWith('{') ? text : /^data: (.*)$/m.exec(text)?.[1];

      if (!json) throw new Error(`no JSON-RPC answer: ${called.status()} ${text}`);

      // SAFETY: /mcp answers JSON-RPC, and tools/call's result is MCP's CallToolResult.
      const { result, error } = JSON.parse(json) as RpcAnswer;

      if (!result?.structuredContent || result.isError)
        throw new Error(`${call.name} failed: ${error?.message ?? text}`);

      return result.structuredContent;
    },
  };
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

test('Connect Claude on the account page shows the address to give Claude', async ({
  page,
}, testInfo) => {
  await page.goto('/account#connect-claude');

  const connect = page.getByRole('region', { name: 'Connect Claude' });

  await expect(connect).toBeInViewport();
  await expect(connect.getByText(new URL('/mcp', page.url()).href)).toBeVisible();

  await checkLooks(page, testInfo, 'account-connect-claude');
});

test('Suggestions made through /mcp are reviewed on the application page, and the preview shows the accepted one', async ({
  page,
}, testInfo) => {
  // Each project and each retry adds its own, so no attempt finds another's.
  const suffix = `${testInfo.project.name} ${testInfo.retry}`;
  const company = `Lovelace ${suffix}`;
  const id = await savedApplication(page, `Suggester ${testInfo.project.name}`, company);

  // `suggest` tailors the Fork itself, as it does for an Application that has none yet.
  const answer = await suggest(await mcpSession(page.request, await connectorToken(page)), {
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
  expect(new URL(answer.page).pathname).toBe(`/applications/${id}`);

  // The Fork's page sends the user to the application page to review them.
  await page.goto(`/applications/${id}/documents/resume`);

  const toReview = page.getByRole('link', { name: '2 suggestions to review' });

  await expect(toReview).toBeVisible();
  await toReview.click();
  await expect(page).toHaveURL(`/applications/${id}`);

  // The Review step shows the cards in place, open.
  const panel = page.getByRole('region', { name: 'Suggestions (2)' });

  await expect(panel.getByRole('listitem')).toHaveCount(2);
  await expect(panel.getByText('New claim', { exact: true })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Suggestions (2)' })).toHaveCount(0);

  await checkLooks(page, testInfo, 'application-page-suggestions');

  await panel.getByRole('listitem').first().getByRole('button', { name: 'Accept' }).click();

  const left = page.getByRole('region', { name: 'Suggestions (1)' });

  await expect(left.getByRole('listitem')).toHaveCount(1);
  await expect(left.getByText('Saying they were published shows reach.')).toBeVisible();

  // The preview shows the Fork with the accepted Suggestion, and not the pending one.
  const previewButton = page.getByRole('button', { name: 'Preview resume' });
  const dialog = page.getByRole('dialog', { name: 'Resume, as it will be sent' });

  const openPreview = async () => {
    await previewButton.click();
    await expect(
      dialog.getByText('Analyst of computing engines.', { exact: true }).filter({ visible: true }),
    ).toBeVisible();
  };

  await openPreview();
  await expect(dialog.getByText('Suggestions you haven’t accepted aren’t in it.')).toBeVisible();
  await expect(
    dialog.getByText('Notes on the Analytical Engine', { exact: true }).filter({ visible: true }),
  ).toBeVisible();

  await checkLooks(page, testInfo, 'resume-preview', openPreview);

  if (!(await dialog.isVisible())) await openPreview();

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(previewButton).toBeFocused();

  await openPreview();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();
  await expect(previewButton).toBeFocused();

  // On a phone the preview covers the whole screen, so only a wider one has an outside to click.
  if (testInfo.project.name === 'desktop') {
    await openPreview();
    await page.mouse.click(4, 4);
    await expect(dialog).toBeHidden();
    await expect(previewButton).toBeFocused();
  }
});

test('a replaced Suggestion says it was updated, and the cover letter’s show under their own heading', async ({
  page,
}, testInfo) => {
  const suffix = `${testInfo.project.name} ${testInfo.retry}`;
  const personaName = `Letter writer ${testInfo.project.name}`;
  const personaId = await personaWithResume(page, personaName);

  await writeDocument(page, personaId, 'cover-letter', COVER_LETTER);

  const id = await savedApplication(page, personaName, `Babbage ${suffix}`);
  const session = await mcpSession(page.request, await connectorToken(page));

  await suggest(session, {
    applicationId: id,
    kind: 'resume',
    suggestions: [
      {
        passage: 'Analyst of engines.',
        replacement: 'Analyst of engines and looms.',
        reason: 'Looms show breadth.',
        newClaim: false,
      },
    ],
  });

  const listed = await page.request.get(
    `/api/applications/${id}/documents/resume/fork/suggestions`,
  );

  // SAFETY: GET .../fork/suggestions answers the contract's Suggestion list, each with an id.
  const [first] = (await listed.json()) as { id: string }[];

  // Claude takes the first one's place with a better one, on the same passage.
  await suggest(session, {
    applicationId: id,
    kind: 'resume',
    suggestions: [
      {
        passage: 'Analyst of engines.',
        replacement: 'Analyst of computing engines.',
        reason: 'The posting asks for computing engines.',
        jobQuote: 'computing engines',
        newClaim: false,
        replaces: first?.id,
      },
    ],
  });

  await suggest(session, {
    applicationId: id,
    kind: 'cover-letter',
    suggestions: [
      {
        passage: 'I would like to apply.',
        replacement: 'I would like to apply to build your computing engines.',
        reason: 'Name what the posting asks for.',
        newClaim: false,
      },
    ],
  });

  await page.goto(`/applications/${id}`);

  const resume = page.getByRole('region', { name: 'Suggestions (1)', exact: true });
  const card = resume.getByRole('listitem');

  await expect(card.getByText('Updated', { exact: true })).toBeVisible();

  const showReplaced = async () => {
    const toggle = card.getByRole('button', { name: 'Show what it replaced' });

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  };

  await showReplaced();
  await expect(card.getByText('Analyst of engines and looms.')).toBeVisible();

  // The cover letter's, named, below the Next step.
  const coverLetter = page.getByRole('region', { name: /^.+ suggestions \(1\)$/ });

  await expect(coverLetter.getByRole('listitem')).toHaveCount(1);
  await expect(coverLetter.getByText('Name what the posting asks for.')).toBeVisible();

  await checkLooks(page, testInfo, 'application-page-updated-and-cover-letter-suggestions', () =>
    showReplaced(),
  );
});

/**
 * Clicks a link that opens Claude: on the phone project (a coarse pointer) claude.ai in a new tab,
 * which closes again; on desktop Claude Desktop's `claude://` link, which Playwright can't follow,
 * so the click does everything but leave the page.
 */
async function openClaude(page: Page, link: Locator, phone: boolean) {
  if (phone) {
    const tab = page.context().waitForEvent('page');

    await link.click();
    await (await tab).close();

    return;
  }

  await link.evaluate((anchor) =>
    anchor.addEventListener('click', (event) => event.preventDefault(), { once: true }),
  );
  await link.click();
}

test('Tailor with Claude opens Claude with the prompt, then shows its Suggestions as they come', async ({
  page,
}, testInfo) => {
  const phone = testInfo.project.name === 'phone';
  const suffix = `${testInfo.project.name} ${testInfo.retry}`;
  const company = `Somerville ${suffix}`;
  const id = await savedApplication(page, `Suggester ${testInfo.project.name}`, company);

  // An app connected first, so the step is Tailor with Claude; claude.ai answered here.
  const session = await mcpSession(page.request, await connectorToken(page));

  await page
    .context()
    .route('https://claude.ai/**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/html', body: '<title>Claude</title>' }),
    );

  await page.goto(`/applications/${id}`);

  const step = page.getByRole('region', { name: 'Next step' });
  const tailor = step.getByRole('link', { name: 'Tailor with Claude' });
  const prompt = `Use Roundtable to suggest edits to my resume for Engineer at ${company}. (Application ${id})`;
  const browserLink = `https://claude.ai/new?q=${encodeURIComponent(prompt)}`;

  await expect(tailor).toHaveAttribute(
    'href',
    phone ? browserLink : `claude://claude.ai/new?q=${encodeURIComponent(prompt)}`,
  );
  await expect(step.getByRole('button', { name: 'Tailor it yourself' })).toBeVisible();

  await checkLooks(page, testInfo, 'next-step-tailor-with-claude');

  await openClaude(page, tailor, phone);

  const waiting = step.getByRole('status');

  await expect(waiting).toHaveText('Waiting for suggestions from Claude');
  await expect(step.getByRole('button', { name: 'Copy prompt' })).toBeVisible();
  // On the phone the browser's link was the main action already.
  await expect(step.getByRole('link', { name: 'Use Claude in the browser' })).toHaveCount(
    phone ? 0 : 1,
  );

  await checkLooks(page, testInfo, 'next-step-waiting-for-claude', () =>
    openClaude(page, tailor, phone),
  );

  if ((await waiting.textContent()) === '') await openClaude(page, tailor, phone);

  // Claude suggests through /mcp: the Review step shows them, with no reload.
  await suggest(session, {
    applicationId: id,
    kind: 'resume',
    suggestions: [
      {
        passage: 'Analyst of engines.',
        replacement: 'Analyst of engines and looms.',
        reason: 'Looms show breadth.',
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

  const panel = page.getByRole('region', { name: 'Suggestions (2)' });

  await expect(panel.getByRole('listitem')).toHaveCount(2, { timeout: 15_000 });
  await expect(waiting).toHaveText('');

  const listed = await page.request.get(
    `/api/applications/${id}/documents/resume/fork/suggestions`,
  );

  // SAFETY: GET .../fork/suggestions answers the contract's Suggestion list, each with an id and passage.
  const suggestions = (await listed.json()) as { id: string; passage: string }[];
  const looms = suggestions.find(({ passage }) => passage === 'Analyst of engines.');

  await panel
    .getByRole('listitem')
    .filter({ hasText: 'Looms show breadth.' })
    .getByRole('button', { name: 'Accept' })
    .focus();

  // Claude replaces the focused one: focus goes to its replacement.
  await suggest(session, {
    applicationId: id,
    kind: 'resume',
    suggestions: [
      {
        passage: 'Analyst of engines.',
        replacement: 'Analyst of computing engines.',
        reason: 'The posting asks for computing engines.',
        jobQuote: 'computing engines',
        newClaim: false,
        replaces: looms?.id,
      },
    ],
  });

  const replacement = panel
    .getByRole('listitem')
    .filter({ hasText: 'The posting asks for computing engines.' });

  await expect(replacement.getByText('Updated', { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(replacement.getByRole('button', { name: 'Accept' })).toBeFocused();
});

test('a Job description Claude saved through /mcp says so, and an unchecked quote says it wasn’t checked', async ({
  page,
}, testInfo) => {
  const suffix = `${testInfo.project.name} ${testInfo.retry}`;
  const company = `Menabrea ${suffix}`;
  const id = await savedApplication(page, `Suggester ${testInfo.project.name}`, company, false);
  const session = await mcpSession(page.request, await connectorToken(page));

  // Suggested before any posting is saved, so its quote is taken as given; then Claude saves the
  // posting it read, as the guidance says.
  await suggest(session, {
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
    await session.call({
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

  // The Review step, above More, shows the card in place.
  await page.reload();

  const panel = page.getByRole('region', { name: 'Suggestions (1)' });

  await expect(panel.getByRole('listitem')).toHaveCount(1);
  await expect(
    panel.getByRole('listitem').getByText('Not checked against the posting', { exact: true }),
  ).toBeVisible();
  await expect(panel.getByText('Saved by Claude', { exact: true })).toBeVisible();

  await checkLooks(page, testInfo, 'suggestions-quote-not-checked');
});
