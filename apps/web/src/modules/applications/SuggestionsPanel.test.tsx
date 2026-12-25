import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Application, Fork, Suggestion } from '@roundtable/contract';
import { describe, expect, it } from 'vitest';
import { SnackbarProvider, createSnackbars } from '../../design-system';
import { serverError, setUpFakeApi } from '../../shared/testing/fake-api';
import { createTestRouter, TestRouterProvider } from '../../shared/testing/router';
import { ForkPage } from './index';
import { forkQueryKey, suggestionsQueryKey } from './queries';

// The Suggestions panel on the Fork's page, through the real typed client and the in-memory API,
// which decides Suggestions with the contract's rules (`fitsOnce`, `planAcceptAll`) as the API does.
const fake = setUpFakeApi();

const TEXT = 'Engineer at Acme\nShipped Go services.\nLed a team.';

// Autosave waits a real second after the last keystroke, so a save is waited for a little longer.
const SAVED = { timeout: 3000 };

const renderPage = (applicationId: string) => {
  const snackbars = createSnackbars();

  const queryClient = new QueryClient({
    mutationCache: new MutationCache(),
    defaultOptions: { queries: { retry: false } },
  });

  const router = createTestRouter(
    <ForkPage applicationId={applicationId} kind="resume" />,
    '/here',
  );

  render(
    <SnackbarProvider snackbars={snackbars} dismissLabel="Dismiss">
      <QueryClientProvider client={queryClient}>
        <TestRouterProvider router={router} />
      </QueryClientProvider>
    </SnackbarProvider>,
  );

  return { queryClient };
};

/** A saved Application at Acme with a resume Fork of `TEXT`, tailored from its Persona's v1. */
const seed = (fields: Partial<Application> = {}, forkFields: Partial<Fork> = {}) => {
  const persona = fake.seedPersona();
  const version = fake.seedVersion(persona.id, 'resume', 'Engineer at Initech');

  const application = fake.seedApplication({
    company: 'Acme',
    status: 'saved',
    appliedAt: null,
    personaId: persona.id,
    ...fields,
  });

  const fork = fake.seedFork(application.id, 'resume', version.id, TEXT, forkFields);

  return { application, fork };
};

/** Three Suggestions on the Fork: a replacement quoting the posting, a deletion, a new claim. */
const seedThree = (applicationId: string) => [
  fake.seedSuggestion(applicationId, 'resume', {
    passage: 'Engineer',
    replacement: 'Senior engineer',
    reason: 'The posting asks for seniority.',
    jobQuote: 'senior engineers',
  }),
  fake.seedSuggestion(applicationId, 'resume', {
    passage: 'Shipped Go services.',
    replacement: '',
    reason: 'Go isn’t in the posting.',
  }),
  fake.seedSuggestion(applicationId, 'resume', {
    passage: 'Led a team.',
    replacement: 'Led a team of five.',
    reason: 'The posting wants leadership.',
    newClaim: true,
  }),
];

const editor = () => screen.findByRole('textbox', { name: 'Tailored resume' });

const findPanel = () => screen.findByRole('region', { name: /^Suggestions \(\d+\)$/ });

const queryPanel = () => screen.queryByRole('region', { name: /^Suggestions/ });

/** The empty state: what to ask Claude, once the Suggestions have loaded and there are none. */
const queryEmpty = () => screen.queryByText(/^No suggestions yet\./);

/** Opens the panel, once it shows, and returns it. */
const openPanel = async () => {
  const panel = await findPanel();

  await userEvent.click(within(panel).getByRole('button', { name: /^Suggestions/ }));

  return panel;
};

const cards = () => within(screen.getByRole('list')).getAllByRole('listitem');

const acceptAll = () => screen.getByRole('button', { name: /^Accept all/ });

const includeNewClaims = () => screen.getByRole('checkbox', { name: 'Include new claims' });

/** The status snackbar's text, once one shows. */
const statusSnackbar = async () =>
  (await screen.findByRole('dialog', { hidden: true })).textContent ?? '';

const valueOf = (element: HTMLElement) =>
  element instanceof HTMLTextAreaElement ? element.value : undefined;

/** Once a decision is over, the page's Discard is on again. */
const decisionOver = () =>
  waitFor(() =>
    expect(screen.getByRole('button', { name: 'Discard' })).toHaveProperty('disabled', false),
  );

/** Fails if more than `already` alerts show within a moment. */
const noMoreAlerts = async (already = 0) => {
  await expect(
    waitFor(() => expect(screen.getAllByRole('alert').length).toBeGreaterThan(already), {
      timeout: 300,
    }),
  ).rejects.toThrow();
};

describe('SuggestionsPanel: when it shows', () => {
  it('shows above the editor, collapsed, headed by how many are pending', async () => {
    const { application } = seed();

    seedThree(application.id);
    renderPage(application.id);

    const panel = await findPanel();
    const toggle = within(panel).getByRole('button', { name: 'Suggestions (3)' });
    const field = await editor();

    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(within(panel).queryByRole('listitem')).toBeNull();
    // Before the editor in the page's order.
    expect(panel.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await userEvent.click(toggle);

    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(cards()).toHaveLength(3);
  });

  it('says "Suggestions (1)" for one', async () => {
    const { application } = seed();

    fake.seedSuggestion(application.id, 'resume', { passage: 'Engineer' });
    renderPage(application.id);

    expect(
      within(await findPanel()).getByRole('button', { name: 'Suggestions (1)' }),
    ).toBeDefined();
  });

  it('isn’t there when none are pending: what to ask Claude is, with a link to connect it', async () => {
    const { application } = seed();

    renderPage(application.id);

    expect(
      await screen.findByText(
        'No suggestions yet. In Claude, ask “Suggest edits to my resume for Acme”, and they’ll show here for you to accept or dismiss.',
      ),
    ).toBeDefined();
    expect(queryPanel()).toBeNull();
    expect(screen.getByRole('link', { name: 'Connect Claude' }).getAttribute('href')).toBe(
      '/account#connect-claude',
    );
  });

  it('says what to ask once the last one is decided', async () => {
    const { application } = seed();

    fake.seedSuggestion(application.id, 'resume', { passage: 'Engineer' });
    renderPage(application.id);
    const panel = await openPanel();

    expect(queryEmpty()).toBeNull();

    await userEvent.click(within(panel).getByRole('button', { name: 'Dismiss' }));

    expect(await screen.findByText(/^No suggestions yet\./)).toBeDefined();
  });

  it('isn’t there while they load, nor when they fail to', async () => {
    const { application } = seed();

    seedThree(application.id);

    const release = fake.hold('applications.listSuggestions', serverError);
    renderPage(application.id);
    await editor();
    expect(queryPanel()).toBeNull();

    release();
    await waitFor(() =>
      expect(
        fake
          .calls()
          .filter((call) => call.endpoint === 'applications.listSuggestions')
          .at(-1)?.status,
      ).toBe(500),
    );

    expect(queryPanel()).toBeNull();
    expect(queryEmpty()).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('isn’t there on a Fork that can’t change', async () => {
    const { application } = seed({}, { sentAt: new Date() });

    renderPage(application.id);
    await screen.findByRole('region', { name: 'Text' });

    expect(queryPanel()).toBeNull();
    expect(queryEmpty()).toBeNull();
  });

  it('goes once the Draft is locked, sent in another tab', async () => {
    const { application } = seed();

    seedThree(application.id);
    renderPage(application.id);
    await findPanel();

    fake.changeApplication(application.id, { status: 'applied' });
    await userEvent.type(await editor(), '!');
    await screen.findByRole('alert', {}, SAVED);

    expect(queryPanel()).toBeNull();
  });
});

describe('SuggestionsPanel: a card', () => {
  it('shows what it replaces and with what, labeled, why, the posting’s words and Accept and Dismiss', async () => {
    const { application } = seed();

    seedThree(application.id);
    renderPage(application.id);
    await openPanel();

    const [first] = cards();

    if (!first) throw new Error('no card');

    expect(first.textContent).toContain('Replace Engineer');
    expect(first.querySelector('del')?.textContent).toBe('Engineer');
    expect(first.textContent).toContain('With Senior engineer');
    expect(first.querySelector('ins')?.textContent).toBe('Senior engineer');
    expect(within(first).getByText('The posting asks for seniority.')).toBeDefined();
    expect(first.querySelector('blockquote')?.textContent).toBe('senior engineers');
    expect(within(first).queryByText('New claim')).toBeNull();
    expect(within(first).getByRole('button', { name: 'Accept' })).toBeDefined();
    expect(within(first).getByRole('button', { name: 'Dismiss' })).toBeDefined();
  });

  it('says it deletes the passage when the replacement is empty, with no quote', async () => {
    const { application } = seed();

    seedThree(application.id);
    renderPage(application.id);
    await openPanel();

    const second = cards()[1];

    if (!second) throw new Error('no card');

    expect(second.querySelector('del')?.textContent).toBe('Shipped Go services.');
    expect(within(second).getByText('Deletes this passage')).toBeDefined();
    expect(second.querySelector('ins')).toBeNull();
    expect(second.querySelector('blockquote')).toBeNull();
  });

  it('says a quote wasn’t checked against the posting under it, only when it wasn’t', async () => {
    const { application } = seed();

    fake.seedSuggestion(application.id, 'resume', {
      passage: 'Engineer',
      replacement: 'Senior engineer',
      jobQuote: 'senior engineers',
      jobQuoteChecked: false,
    });
    fake.seedSuggestion(application.id, 'resume', {
      passage: 'Led a team.',
      replacement: 'Led a team of five.',
      jobQuote: 'leadership',
    });
    fake.seedSuggestion(application.id, 'resume', {
      passage: 'Shipped Go services.',
      replacement: '',
    });
    renderPage(application.id);
    await openPanel();

    const [unchecked, checked, unquoted] = cards();
    const note = within(unchecked ?? document.body).getByText('Not checked against the posting');

    // Under its quote.
    const quote = unchecked?.querySelector('blockquote');

    expect(
      (quote?.compareDocumentPosition(note) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      within(checked ?? document.body).queryByText('Not checked against the posting'),
    ).toBeNull();
    expect(
      within(unquoted ?? document.body).queryByText('Not checked against the posting'),
    ).toBeNull();
  });

  it('marks a new claim', async () => {
    const { application } = seed();

    seedThree(application.id);
    renderPage(application.id);
    await openPanel();

    expect(within(cards()[2] ?? document.body).getByText('New claim')).toBeDefined();
  });

  it('says it no longer fits once the passage isn’t in the text exactly once, as the user types, and offers only Dismiss', async () => {
    const { application } = seed();

    seedThree(application.id);
    renderPage(application.id);
    await openPanel();
    await userEvent.type(await editor(), ' Engineer');

    const first = cards()[0] ?? document.body;

    expect(within(first).getByText('No longer fits')).toBeDefined();
    expect(within(first).queryByRole('button', { name: 'Accept' })).toBeNull();
    expect(within(first).getByRole('button', { name: 'Dismiss' })).toBeDefined();
    expect(within(cards()[1] ?? document.body).queryByText('No longer fits')).toBeNull();
  });

  it('lists the cards in the order the API answers them', async () => {
    const { application } = seed();
    const seeded = seedThree(application.id);
    const reordered = [seeded[2], seeded[0], seeded[1]];

    fake.on('applications.listSuggestions', () => Response.json(reordered));
    renderPage(application.id);
    await openPanel();

    expect(cards().map((card) => card.querySelector('del')?.textContent)).toEqual([
      'Led a team.',
      'Engineer',
      'Shipped Go services.',
    ]);
  });

  it('shows every text as text, never as HTML or Markdown', async () => {
    const markup = '**Lead** <b>engineer</b> [link](https://example.com)';
    const { application } = seed({}, { text: `Engineer\n${markup}` });

    fake.seedSuggestion(application.id, 'resume', {
      passage: markup,
      replacement: '# Heading <img src=x>',
      reason: '_why_ <script>alert(1)</script>',
      jobQuote: '> quoted `code`',
    });
    renderPage(application.id);
    await openPanel();

    const card = cards()[0] ?? document.body;

    expect(card.querySelector('del')?.textContent).toBe(markup);
    expect(card.querySelector('ins')?.textContent).toBe('# Heading <img src=x>');
    expect(within(card).getByText('_why_ <script>alert(1)</script>')).toBeDefined();
    expect(card.querySelector('blockquote')?.textContent).toBe('> quoted `code`');
    expect(card.querySelector('b, strong, em, img, script, a, h1, code')).toBeNull();
  });
});

describe('SuggestionsPanel: Accept all', () => {
  it('counts what it would take, following the text and the checkbox, and is off at 0', async () => {
    const { application } = seed();

    seedThree(application.id);
    renderPage(application.id);
    await openPanel();

    expect(acceptAll().textContent).toBe('Accept all (2)');
    expect(includeNewClaims().getAttribute('aria-checked')).toBe('false');

    await userEvent.click(includeNewClaims());
    expect(acceptAll().textContent).toBe('Accept all (3)');

    await userEvent.click(includeNewClaims());
    await userEvent.type(await editor(), ' Engineer Shipped Go services.');
    expect(acceptAll().textContent).toBe('Accept all (0)');
    expect(acceptAll()).toHaveProperty('disabled', true);
  });

  it('sends the cards shown without new claims, then says how many it took and how many are left', async () => {
    const { application } = seed();
    const seeded = seedThree(application.id);

    renderPage(application.id);
    await openPanel();
    await userEvent.click(acceptAll());

    expect(await statusSnackbar()).toContain('2 accepted, 1 left for you to review');
    expect(fake.received('applications.acceptAllSuggestions')).toEqual([
      { revision: 1, ids: seeded.map((s) => s.id), includeNewClaims: false },
    ]);
    await waitFor(async () =>
      expect(valueOf(await editor())).toBe('Senior engineer at Acme\n\nLed a team.'),
    );
    await waitFor(() => expect(cards()).toHaveLength(1));
  });

  it('takes the new claims too when asked, and then says only how many it took', async () => {
    const { application } = seed();

    seedThree(application.id);
    renderPage(application.id);
    await openPanel();
    await userEvent.click(includeNewClaims());
    await userEvent.click(acceptAll());

    expect(await statusSnackbar()).toContain('3 accepted');
    expect(await statusSnackbar()).not.toContain('left');
    expect(fake.received('applications.acceptAllSuggestions')[0]?.includeNewClaims).toBe(true);
    await waitFor(async () =>
      expect(valueOf(await editor())).toBe('Senior engineer at Acme\n\nLed a team of five.'),
    );
    await waitFor(() => expect(queryPanel()).toBeNull());
  });

  it('counts what it accepted, not the ids it sent less those it skipped', async () => {
    const { application, fork } = seed();
    const [gone, taken, skipped] = seedThree(application.id);

    // The first was dismissed elsewhere after the panel read its list: in neither list.
    fake.on('applications.acceptAllSuggestions', () =>
      Response.json({
        fork: { ...fork, text: 'Engineer at Acme\n\nLed a team.', revision: 2 },
        accepted: [taken?.id],
        skipped: [skipped?.id],
      }),
    );
    renderPage(application.id);
    await openPanel();
    await userEvent.click(acceptAll());

    expect(await statusSnackbar()).toContain('1 accepted, 1 left for you to review');
    expect(fake.received('applications.acceptAllSuggestions')[0]?.ids).toContain(gone?.id);
  });
});

describe('SuggestionsPanel: Accept and Dismiss', () => {
  it('accepts from the Fork’s revision, shows the text it answers and shows no snackbar', async () => {
    const { application } = seed();
    const [first] = seedThree(application.id);
    const { queryClient } = renderPage(application.id);

    await openPanel();
    await userEvent.click(
      within(cards()[0] ?? document.body).getByRole('button', { name: 'Accept' }),
    );

    await waitFor(async () =>
      expect(valueOf(await editor())).toBe(
        'Senior engineer at Acme\nShipped Go services.\nLed a team.',
      ),
    );
    await waitFor(() => expect(cards()).toHaveLength(2));
    expect(fake.received('applications.acceptSuggestion')).toEqual([{ revision: 1 }]);
    expect(fake.suggestions(application.id, 'resume').map((s) => s.id)).not.toContain(first?.id);
    expect(queryClient.getQueryData(forkQueryKey(application.id, 'resume'))).toMatchObject({
      revision: 2,
    });
    expect(screen.queryByRole('dialog', { hidden: true })).toBeNull();
    expect(screen.getByRole('button', { name: 'Suggestions (2)' })).toBeDefined();
  });

  it('keeps a replacement holding $& exactly as written', async () => {
    const { application } = seed();

    fake.seedSuggestion(application.id, 'resume', {
      passage: 'Led a team.',
      replacement: 'Led R&D for $& and $$5.',
    });
    renderPage(application.id);
    await openPanel();
    await userEvent.click(screen.getByRole('button', { name: 'Accept' }));

    await waitFor(async () =>
      expect(valueOf(await editor())).toBe(
        'Engineer at Acme\nShipped Go services.\nLed R&D for $& and $$5.',
      ),
    );
  });

  it('dismisses without a revision, leaving the text, and shows no snackbar', async () => {
    const { application } = seed();

    seedThree(application.id);
    renderPage(application.id);
    await openPanel();
    await userEvent.click(
      within(cards()[1] ?? document.body).getByRole('button', { name: 'Dismiss' }),
    );

    await waitFor(() => expect(cards()).toHaveLength(2));
    expect(fake.received('applications.dismissSuggestion')).toHaveLength(1);
    expect(fake.fork(application.id, 'resume')?.revision).toBe(1);
    expect(valueOf(await editor())).toBe(TEXT);
    expect(screen.queryByRole('dialog', { hidden: true })).toBeNull();
  });

  it('saves the pending edit first, and accepts against the text it saved', async () => {
    const { application } = seed();

    seedThree(application.id);
    renderPage(application.id);
    await openPanel();
    await userEvent.type(await editor(), '\nKnows SQL.');
    await userEvent.click(
      within(cards()[0] ?? document.body).getByRole('button', { name: 'Accept' }),
    );

    await waitFor(async () =>
      expect(valueOf(await editor())).toBe(
        'Senior engineer at Acme\nShipped Go services.\nLed a team.\nKnows SQL.',
      ),
    );
    expect(fake.received('applications.acceptSuggestion')).toEqual([{ revision: 2 }]);
  });

  it('shows another failure in an error snackbar, and asks for the Suggestions again', async () => {
    const { application } = seed();

    seedThree(application.id);
    fake.on('applications.acceptSuggestion', serverError);
    renderPage(application.id);
    await openPanel();
    await userEvent.click(
      within(cards()[0] ?? document.body).getByRole('button', { name: 'Accept' }),
    );

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    await waitFor(() => expect(fake.received('applications.listSuggestions')).toHaveLength(2));
    expect(valueOf(await editor())).toBe(TEXT);
    expect(cards()).toHaveLength(3);
  });

  it('reloads the text and says so when it changed elsewhere first', async () => {
    const { application, fork } = seed();

    seedThree(application.id);
    renderPage(application.id);
    await openPanel();
    // Another tab saves first, so the Fork's cached revision is old.
    fake.seedFork(application.id, 'resume', fork.versionId, 'Engineer at Acme, from the other tab');
    await userEvent.click(
      within(cards()[0] ?? document.body).getByRole('button', { name: 'Accept' }),
    );

    expect(await statusSnackbar()).toContain(
      'The text changed elsewhere, so it was reloaded. Look again before you decide.',
    );
    await waitFor(async () =>
      expect(valueOf(await editor())).toBe('Engineer at Acme, from the other tab'),
    );
    expect(fake.received('applications.listSuggestions').length).toBeGreaterThan(1);
    expect((await editor()).hasAttribute('readonly')).toBe(false);
  });
});

describe('SuggestionsPanel: what a decision leaves behind', () => {
  it('sends the next decision from the revision an Accept answered', async () => {
    const { application } = seed();

    seedThree(application.id);
    renderPage(application.id);
    await openPanel();
    await userEvent.click(
      within(cards()[0] ?? document.body).getByRole('button', { name: 'Accept' }),
    );

    await waitFor(() => expect(cards()).toHaveLength(2));
    await decisionOver();
    await userEvent.click(
      within(cards()[0] ?? document.body).getByRole('button', { name: 'Accept' }),
    );

    await waitFor(() => expect(cards()).toHaveLength(1));
    expect(fake.received('applications.acceptSuggestion')).toEqual([
      { revision: 1 },
      { revision: 2 },
    ]);
  });

  it('sends the next decision from the revision Accept all answered', async () => {
    const { application } = seed();

    seedThree(application.id);
    renderPage(application.id);
    await openPanel();
    await userEvent.click(acceptAll());

    await waitFor(() => expect(cards()).toHaveLength(1));
    await decisionOver();
    await userEvent.click(screen.getByRole('button', { name: 'Accept' }));

    await waitFor(() => expect(queryPanel()).toBeNull());
    expect(fake.received('applications.acceptSuggestion')).toEqual([{ revision: 2 }]);
  });

  it.each(['Accept', 'Dismiss'])(
    'asks again only for the Suggestions after %s, not the Application or its Fork',
    async (name) => {
      const { application } = seed();

      seedThree(application.id);
      renderPage(application.id);
      await openPanel();

      const before = {
        application: fake.received('applications.get').length,
        fork: fake.received('applications.getFork').length,
        suggestions: fake.received('applications.listSuggestions').length,
      };

      await userEvent.click(within(cards()[0] ?? document.body).getByRole('button', { name }));

      await waitFor(() => expect(cards()).toHaveLength(2));
      await decisionOver();
      expect({
        application: fake.received('applications.get').length,
        fork: fake.received('applications.getFork').length,
        suggestions: fake.received('applications.listSuggestions').length,
      }).toEqual({ ...before, suggestions: before.suggestions + 1 });
    },
  );

  it('shows no snackbar of its own when the session has ended', async () => {
    const { application } = seed();

    seedThree(application.id);
    renderPage(application.id);
    await openPanel();
    fake.endSession();
    await userEvent.click(
      within(cards()[0] ?? document.body).getByRole('button', { name: 'Dismiss' }),
    );

    await waitFor(() => expect(fake.calls().map((call) => call.status)).toContain(401));
    await decisionOver();
    await noMoreAlerts();
  });

  it('goes quietly when the save before an Accept finds the Draft locked', async () => {
    const { application } = seed();

    seedThree(application.id);
    renderPage(application.id);
    await openPanel();
    fake.changeApplication(application.id, { status: 'applied' });
    await userEvent.type(await editor(), '!');
    await userEvent.click(
      within(cards()[0] ?? document.body).getByRole('button', { name: 'Accept' }),
    );

    await waitFor(() => expect(queryPanel()).toBeNull());
    await decisionOver();
    expect(fake.received('applications.acceptSuggestion')).toEqual([]);
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    await noMoreAlerts(1);
  });

  it('goes quietly when the save before Accept all finds the Draft locked', async () => {
    const { application } = seed();

    seedThree(application.id);
    renderPage(application.id);
    await openPanel();
    fake.changeApplication(application.id, { status: 'applied' });
    await userEvent.type(await editor(), '!');
    await userEvent.click(acceptAll());

    await waitFor(() => expect(queryPanel()).toBeNull());
    await decisionOver();
    expect(fake.received('applications.acceptAllSuggestions')).toEqual([]);
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    await noMoreAlerts(1);
  });
});

describe('SuggestionsPanel: while a decision is in flight', () => {
  it('makes the editor read-only before the save it waits for lands, with Compare, Discard and every decision off', async () => {
    const { application } = seed();

    seedThree(application.id);
    renderPage(application.id);
    await openPanel();

    const field = await editor();

    await userEvent.type(field, '!');

    const release = fake.hold('applications.putFork');

    await userEvent.click(
      within(cards()[0] ?? document.body).getByRole('button', { name: 'Accept' }),
    );

    expect(field).toHaveProperty('readOnly', true);
    expect(fake.received('applications.acceptSuggestion')).toEqual([]);
    expect(screen.getByRole('button', { name: 'Compare with v1' })).toHaveProperty(
      'disabled',
      true,
    );
    expect(screen.getByRole('button', { name: 'Discard' })).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: 'Export' })).toHaveProperty('disabled', false);
    expect(acceptAll()).toHaveProperty('disabled', true);
    expect(includeNewClaims().getAttribute('aria-disabled')).toBe('true');

    for (const button of screen.getAllByRole('button', { name: /^(Accept|Dismiss)$/ })) {
      expect(button).toHaveProperty('disabled', true);
    }

    // Typing now changes nothing, so the reload loses nothing.
    await userEvent.type(field, '?');
    expect(valueOf(field)).toBe(`${TEXT}!`);

    release();

    await waitFor(() => expect(field).toHaveProperty('readOnly', false));
    expect(valueOf(field)).toBe('Senior engineer at Acme\nShipped Go services.\nLed a team.!');
  });

  it('stops when the save before it fails, sending nothing, and lifts read-only', async () => {
    const { application } = seed();

    seedThree(application.id);
    fake.on('applications.putFork', serverError);
    renderPage(application.id);
    await openPanel();

    const field = await editor();

    await userEvent.type(field, '!');
    await userEvent.click(
      within(cards()[0] ?? document.body).getByRole('button', { name: 'Accept' }),
    );

    await waitFor(() => expect(fake.received('applications.putFork').length).toBeGreaterThan(0));
    await waitFor(() => expect(field).toHaveProperty('readOnly', false));
    expect(fake.received('applications.acceptSuggestion')).toEqual([]);
    expect(fake.received('applications.listSuggestions')).toHaveLength(1);
    expect(valueOf(field)).toBe(`${TEXT}!`);
    expect(cards()).toHaveLength(3);
  });
});

describe('SuggestionsPanel: focus after a decision', () => {
  const press = async (card: number, name: 'Accept' | 'Dismiss') => {
    await userEvent.click(within(cards()[card] ?? document.body).getByRole('button', { name }));
  };

  const firstActionOf = (suggestion: Suggestion | undefined) => {
    const card = cards().find(
      (item) => item.querySelector('del')?.textContent === suggestion?.passage,
    );

    return card ? within(card).getAllByRole('button')[0] : undefined;
  };

  it('goes to the next card’s first action', async () => {
    const { application } = seed();
    const seeded = seedThree(application.id);

    renderPage(application.id);
    await openPanel();
    await press(0, 'Accept');

    await waitFor(() => expect(cards()).toHaveLength(2));
    await waitFor(() => expect(document.activeElement).toBe(firstActionOf(seeded[1])));
  });

  it('goes to the previous card’s first action after the last', async () => {
    const { application } = seed();
    const seeded = seedThree(application.id);

    renderPage(application.id);
    await openPanel();
    await press(2, 'Dismiss');

    await waitFor(() => expect(cards()).toHaveLength(2));
    await waitFor(() => expect(document.activeElement).toBe(firstActionOf(seeded[1])));
  });

  it('goes to the first card left after Accept all, when Accept all takes nothing more', async () => {
    const { application } = seed();
    const seeded = seedThree(application.id);

    renderPage(application.id);
    await openPanel();
    await userEvent.click(acceptAll());

    await waitFor(() => expect(cards()).toHaveLength(1));
    await waitFor(() => expect(document.activeElement).toBe(firstActionOf(seeded[2])));
  });

  it('goes to Accept all when none of the cards shown is left but others came', async () => {
    const { application } = seed();
    const [only] = seedThree(application.id).slice(0, 1);

    fake.on('applications.listSuggestions', () => Response.json(only ? [only] : []));
    renderPage(application.id);
    await openPanel();
    fake.off('applications.listSuggestions');
    await press(0, 'Dismiss');

    await waitFor(() => expect(cards()).toHaveLength(2));
    await waitFor(() => expect(document.activeElement).toBe(acceptAll()));
  });

  it('goes to the page’s heading when the panel goes', async () => {
    const { application } = seed();

    fake.seedSuggestion(application.id, 'resume', { passage: 'Engineer' });
    renderPage(application.id);
    await openPanel();
    await press(0, 'Dismiss');

    await waitFor(() => expect(queryPanel()).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('heading', { level: 2, name: 'Resume, tailored from v1 · Acme' }),
      ),
    );
  });
});

describe('SuggestionsPanel: the Job description', () => {
  it('shows it collapsed below the cards, as text with its line breaks', async () => {
    const { application } = seed();

    seedThree(application.id);
    fake.seedJobDescription(application.id, 'We want senior engineers.\n**Go** a plus.');
    renderPage(application.id);

    const panel = await openPanel();
    const toggle = await within(panel).findByRole('button', { name: 'Job description' });

    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    const posting = within(panel).getByText(/We want senior engineers/);

    expect(posting.hidden).toBe(true);

    await userEvent.click(toggle);

    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(posting.hidden).toBe(false);
    expect(posting.textContent).toBe('We want senior engineers.\n**Go** a plus.');
    expect(posting.querySelector('strong')).toBeNull();
    expect(
      screen.getByRole('list').compareDocumentPosition(posting) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('isn’t there when the Application has none', async () => {
    const { application } = seed();

    seedThree(application.id);
    renderPage(application.id);

    const panel = await openPanel();

    await waitFor(() => expect(fake.received('applications.getJobDescription')).toHaveLength(1));
    expect(within(panel).queryByRole('button', { name: 'Job description' })).toBeNull();
  });

  it('says "Saved by Claude" beside its button when Claude saved it, collapsed or not', async () => {
    const { application } = seed();

    seedThree(application.id);
    fake.seedJobDescription(application.id, 'We want senior engineers.', true);
    renderPage(application.id);

    const panel = await openPanel();
    const toggle = await within(panel).findByRole('button', { name: 'Job description' });
    const chip = within(panel).getByText('Saved by Claude');

    expect(toggle.nextElementSibling?.contains(chip)).toBe(true);
    // Shown while the posting is collapsed, and still once it's open.
    expect(chip.closest('[hidden]')).toBeNull();

    await userEvent.click(toggle);

    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(within(panel).getByText('Saved by Claude').closest('[hidden]')).toBeNull();
  });

  it('says nothing of Claude when the user saved it', async () => {
    const { application } = seed();

    seedThree(application.id);
    fake.seedJobDescription(application.id, 'We want senior engineers.');
    renderPage(application.id);

    const panel = await openPanel();

    await within(panel).findByRole('button', { name: 'Job description' });
    expect(within(panel).queryByText('Saved by Claude')).toBeNull();
  });
});

describe('SuggestionsPanel: Discard', () => {
  it('drops the Fork’s Suggestions from the cache with it', async () => {
    const { application } = seed();

    seedThree(application.id);

    const { queryClient } = renderPage(application.id);

    await findPanel();
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }));
    await userEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Discard' }),
    );

    await waitFor(() => expect(fake.fork(application.id, 'resume')).toBeUndefined());
    await waitFor(() =>
      expect(
        queryClient.getQueryData(suggestionsQueryKey(application.id, 'resume')),
      ).toBeUndefined(),
    );
  });
});
