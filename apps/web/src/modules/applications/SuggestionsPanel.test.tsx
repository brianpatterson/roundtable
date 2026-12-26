import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import type { Application, Fork, Suggestion } from '@roundtable/contract';
import { describe, expect, it } from 'vitest';
import { serverError, setUpFakeApi } from '../../shared/testing/fake-api';
import { createTestRouter, TestRouterProvider } from '../../shared/testing/router';
import { forkQueryKey, suggestionsQueryKey } from './queries';
import { signedInPages } from './testing-pages';

// The Suggestions panel on the application's page (the Review step's, and the cover letter's below
// the Next step), through the real typed client and the in-memory API, which decides Suggestions
// with the contract's rules (`fitsOnce`, `planAcceptAll`) as the API does. Signed in as Ada inside
// AuthGate, as in the app.
const fake = setUpFakeApi();

const { modules, ApplicationPage, ForkPage } = signedInPages();

const TEXT = 'Engineer at Acme\nShipped Go services.\nLed a team.';

/** Acme's application page, or its resume's Fork's page in its place, as following a link would. */
function EitherPage({ applicationId }: { readonly applicationId: string }) {
  const [onFork, setOnFork] = useState(false);
  const { Button } = modules();

  return (
    <>
      <Button variant="text" onClick={() => setOnFork((was) => !was)}>
        Switch page
      </Button>
      {onFork ? (
        <ForkPage applicationId={applicationId} kind="resume" />
      ) : (
        <ApplicationPage applicationId={applicationId} />
      )}
    </>
  );
}

const renderPage = (applicationId: string) => {
  const { AuthGate, SnackbarProvider, createSnackbars } = modules();
  const snackbars = createSnackbars();

  const queryClient = new QueryClient({
    mutationCache: new MutationCache(),
    defaultOptions: { queries: { retry: false } },
  });

  const router = createTestRouter(<EitherPage applicationId={applicationId} />, '/here');

  render(
    <SnackbarProvider snackbars={snackbars} dismissLabel="Dismiss">
      <QueryClientProvider client={queryClient}>
        <AuthGate>{() => <TestRouterProvider router={router} />}</AuthGate>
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
    jobUrl: 'https://acme.example/jobs/1',
    ...fields,
  });

  const fork = fake.seedFork(application.id, 'resume', version.id, TEXT, forkFields);

  return { application, fork, persona, version };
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

const nextStep = () => screen.getByRole('region', { name: 'Next step' });

const findPanel = () => screen.findByRole('region', { name: /^Suggestions \(\d+\)$/ });

const queryPanel = () => screen.queryByRole('region', { name: /^Suggestions/ });

const cards = () =>
  within(screen.getByRole('region', { name: /^Suggestions/ })).getAllByRole('listitem');

const acceptAll = () => screen.getByRole('button', { name: /^Accept all/ });

const includeNewClaims = () => screen.getByRole('checkbox', { name: 'Include new claims' });

const pageHeading = () => screen.getByRole('heading', { level: 2, name: 'Acme' });

/** The status snackbar's text, once one shows. */
const statusSnackbar = async () =>
  (await screen.findByRole('dialog', { hidden: true })).textContent ?? '';

/** Once a decision is over, Accept all (or, with none left, nothing) is on again. */
const decisionOver = () =>
  waitFor(() => {
    for (const button of screen.queryAllByRole('button', { name: /^(Accept|Dismiss)$/ })) {
      expect(button).toHaveProperty('disabled', false);
    }
  });

const count = (endpoint: Parameters<typeof fake.received>[0]) => fake.received(endpoint).length;

describe('SuggestionsPanel: in the Review step', () => {
  it('shows the cards under “Suggestions (3)” in the Next step, with nothing to expand first', async () => {
    const { application } = seed();

    seedThree(application.id);
    renderPage(application.id);

    const panel = await findPanel();

    expect(nextStep().contains(panel)).toBe(true);
    expect(within(panel).getByRole('heading', { level: 4, name: 'Suggestions (3)' })).toBeDefined();
    expect(within(panel).queryByRole('button', { name: /^Suggestions/ })).toBeNull();
    expect(await within(panel).findAllByRole('listitem')).toHaveLength(3);
    expect(within(nextStep()).getByRole('button', { name: 'I already applied' })).toBeDefined();
  });

  it('says "Suggestions (1)" for one', async () => {
    const { application } = seed();

    fake.seedSuggestion(application.id, 'resume', { passage: 'Engineer' });
    renderPage(application.id);

    expect(
      within(await findPanel()).getByRole('heading', { name: 'Suggestions (1)' }),
    ).toBeDefined();
  });

  it('says it’s loading while the cards load, and that they failed, keeping I already applied', async () => {
    const { application } = seed();

    seedThree(application.id);

    const release = fake.hold('applications.listSuggestions', serverError);

    renderPage(application.id);

    await waitFor(() => expect(within(nextStep()).getByText('Loading…')).toBeDefined());
    expect(within(nextStep()).getByRole('button', { name: 'I already applied' })).toBeDefined();
    expect(queryPanel()).toBeNull();

    release();

    expect((await within(nextStep()).findByRole('alert')).textContent).toBe(
      "Couldn't load the suggestions. Something went wrong. Please try again.",
    );
    expect(within(nextStep()).getByRole('button', { name: 'I already applied' })).toBeDefined();
  });

  it('says it’s loading while the Fork loads, and shows why it failed, keeping I already applied', async () => {
    const { application } = seed();

    seedThree(application.id);

    const release = fake.hold('applications.getFork', serverError);

    renderPage(application.id);

    await waitFor(() => expect(within(nextStep()).getByText('Loading…')).toBeDefined());
    expect(within(nextStep()).getByRole('button', { name: 'I already applied' })).toBeDefined();

    release();

    expect((await within(nextStep()).findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(within(nextStep()).getByRole('button', { name: 'I already applied' })).toBeDefined();
    expect(queryPanel()).toBeNull();
  });

  it('never asks for a Fork the list names without pending Suggestions', async () => {
    const { application } = seed();

    renderPage(application.id);

    expect(await screen.findByRole('button', { name: 'I applied' })).toBeDefined();
    // Only Submit's read of the text it downloads, once it's shown.
    await screen.findByRole('link', { name: 'Download resume and open posting' });
    expect(count('applications.getFork')).toBe(1);
    expect(count('applications.listSuggestions')).toBe(0);
  });
});

describe('SuggestionsPanel: a card', () => {
  it('shows what it replaces and with what, labeled, why, the posting’s words and Accept and Dismiss', async () => {
    const { application } = seed();

    seedThree(application.id);
    renderPage(application.id);
    await findPanel();

    const [first] = cards();

    if (!first) throw new Error('no card');

    expect(first.textContent).toContain('Replace Engineer');
    expect(first.querySelector('del')?.textContent).toBe('Engineer');
    expect(first.textContent).toContain('With Senior engineer');
    expect(first.querySelector('ins')?.textContent).toBe('Senior engineer');
    expect(within(first).getByText('The posting asks for seniority.')).toBeDefined();
    expect(first.querySelector('blockquote')?.textContent).toBe('senior engineers');
    expect(within(first).queryByText('New claim')).toBeNull();
    expect(within(first).queryByText('Updated')).toBeNull();
    expect(within(first).queryByRole('button', { name: 'Show what it replaced' })).toBeNull();
    expect(within(first).getByRole('button', { name: 'Accept' })).toBeDefined();
    expect(within(first).getByRole('button', { name: 'Dismiss' })).toBeDefined();
  });

  it('says it deletes the passage when the replacement is empty, with no quote', async () => {
    const { application } = seed();

    seedThree(application.id);
    renderPage(application.id);
    await findPanel();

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
    renderPage(application.id);
    await findPanel();

    const [unchecked, checked] = cards();
    const note = within(unchecked ?? document.body).getByText('Not checked against the posting');
    const quote = unchecked?.querySelector('blockquote');

    expect(
      (quote?.compareDocumentPosition(note) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      within(checked ?? document.body).queryByText('Not checked against the posting'),
    ).toBeNull();
  });

  it('marks a new claim', async () => {
    const { application } = seed();

    seedThree(application.id);
    renderPage(application.id);
    await findPanel();

    expect(within(cards()[2] ?? document.body).getByText('New claim')).toBeDefined();
  });

  it('says it no longer fits once the passage isn’t in the text exactly once, and offers only Dismiss', async () => {
    const { application } = seed({}, { text: `${TEXT}\nEngineer again.` });

    seedThree(application.id);
    renderPage(application.id);
    await findPanel();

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
    await findPanel();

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
      replaced: { id: crypto.randomUUID(), passage: '*old*', replacement: '<i>older</i>' },
    });
    renderPage(application.id);
    await findPanel();

    const card = cards()[0] ?? document.body;

    await userEvent.click(within(card).getByRole('button', { name: 'Show what it replaced' }));

    expect(card.querySelector('del')?.textContent).toBe(markup);
    expect(card.querySelector('ins')?.textContent).toBe('# Heading <img src=x>');
    expect(within(card).getByText('_why_ <script>alert(1)</script>')).toBeDefined();
    expect(card.querySelector('blockquote')?.textContent).toBe('> quoted `code`');
    expect(card.textContent).toContain('*old*');
    expect(card.textContent).toContain('<i>older</i>');
    expect(card.querySelector('b, strong, em, i, img, script, a, h1, code')).toBeNull();
  });
});

describe('SuggestionsPanel: an updated card', () => {
  const seedUpdated = (applicationId: string, replacement: string) =>
    fake.seedSuggestion(applicationId, 'resume', {
      passage: 'Led a team.',
      replacement: 'Led a team of five engineers.',
      replaced: { id: crypto.randomUUID(), passage: 'Led a team.', replacement },
    });

  it('has an Updated chip, and shows and hides what it replaced as text', async () => {
    const { application } = seed();

    seedUpdated(application.id, 'Led a team of five.');
    renderPage(application.id);
    await findPanel();

    const card = cards()[0] ?? document.body;
    const show = within(card).getByRole('button', { name: 'Show what it replaced' });

    expect(within(card).getByText('Updated')).toBeDefined();
    expect(show.getAttribute('aria-expanded')).toBe('false');

    const old = within(card).getByText('It replaced Led a team.', { exact: false });

    expect(old.closest('[hidden]')).not.toBeNull();

    await userEvent.click(show);

    expect(show.getAttribute('aria-expanded')).toBe('true');
    expect(old.closest('[hidden]')).toBeNull();
    expect(within(card).getByText('with Led a team of five.')).toBeDefined();

    await userEvent.click(show);

    expect(show.getAttribute('aria-expanded')).toBe('false');
    expect(old.closest('[hidden]')).not.toBeNull();
  });

  it('says the one it replaced deleted the passage, when it did', async () => {
    const { application } = seed();

    seedUpdated(application.id, '');
    renderPage(application.id);
    await findPanel();

    const card = cards()[0] ?? document.body;

    await userEvent.click(within(card).getByRole('button', { name: 'Show what it replaced' }));

    expect(within(card).getByText('by deleting it')).toBeDefined();
  });
});

describe('SuggestionsPanel: Accept all', () => {
  it('counts what it would take, following the checkbox, and is off at 0', async () => {
    const { application } = seed();

    seedThree(application.id);
    renderPage(application.id);
    await findPanel();

    expect(acceptAll().textContent).toBe('Accept all (2)');
    expect(includeNewClaims().getAttribute('aria-checked')).toBe('false');

    await userEvent.click(includeNewClaims());
    expect(acceptAll().textContent).toBe('Accept all (3)');
  });

  it('is off when nothing fits', async () => {
    const { application } = seed({}, { text: `${TEXT}\nEngineer. Shipped Go services.` });

    seedThree(application.id).slice(0, 2);
    renderPage(application.id);
    await findPanel();

    await waitFor(() => expect(acceptAll().textContent).toBe('Accept all (0)'));
    expect(acceptAll()).toHaveProperty('disabled', true);
  });

  it('sends the cards shown without new claims, then says how many it took and how many are left', async () => {
    const { application } = seed();
    const seeded = seedThree(application.id);

    renderPage(application.id);
    await findPanel();
    await userEvent.click(acceptAll());

    expect(await statusSnackbar()).toContain('2 accepted, 1 left for you to review');
    expect(fake.received('applications.acceptAllSuggestions')).toEqual([
      { revision: 1, ids: seeded.map((s) => s.id), includeNewClaims: false },
    ]);
    await waitFor(() => expect(cards()).toHaveLength(1));
    expect(fake.fork(application.id, 'resume')?.text).toBe(
      'Senior engineer at Acme\n\nLed a team.',
    );
  });

  it('takes the new claims too when asked, and then says only how many it took', async () => {
    const { application } = seed();

    seedThree(application.id);
    renderPage(application.id);
    await findPanel();
    await userEvent.click(includeNewClaims());
    await userEvent.click(acceptAll());

    expect(await statusSnackbar()).toContain('3 accepted');
    expect(await statusSnackbar()).not.toContain('left');
    expect(fake.received('applications.acceptAllSuggestions')[0]?.includeNewClaims).toBe(true);
    await waitFor(() => expect(queryPanel()).toBeNull());
  });
});

describe('SuggestionsPanel: Accept and Dismiss', () => {
  it('accepts from the Fork’s revision, holds the Fork it answers and shows no snackbar', async () => {
    const { application } = seed();
    const [first] = seedThree(application.id);
    const { queryClient } = renderPage(application.id);

    await findPanel();
    await userEvent.click(
      within(cards()[0] ?? document.body).getByRole('button', { name: 'Accept' }),
    );

    await waitFor(() => expect(cards()).toHaveLength(2));
    expect(fake.received('applications.acceptSuggestion')).toEqual([{ revision: 1 }]);
    expect(fake.suggestions(application.id, 'resume').map((s) => s.id)).not.toContain(first?.id);
    expect(queryClient.getQueryData(forkQueryKey(application.id, 'resume'))).toMatchObject({
      revision: 2,
      text: 'Senior engineer at Acme\nShipped Go services.\nLed a team.',
    });
    expect(screen.queryByRole('dialog', { hidden: true })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Suggestions (2)' })).toBeDefined();
  });

  it('dismisses without a revision, leaving the text, and shows no snackbar', async () => {
    const { application } = seed();

    seedThree(application.id);
    renderPage(application.id);
    await findPanel();
    await userEvent.click(
      within(cards()[1] ?? document.body).getByRole('button', { name: 'Dismiss' }),
    );

    await waitFor(() => expect(cards()).toHaveLength(2));
    expect(count('applications.dismissSuggestion')).toBe(1);
    expect(fake.fork(application.id, 'resume')?.revision).toBe(1);
    expect(screen.queryByRole('dialog', { hidden: true })).toBeNull();
  });

  it('shows another failure in an error snackbar, and asks for the Suggestions again', async () => {
    const { application } = seed();

    seedThree(application.id);
    fake.on('applications.acceptSuggestion', serverError);
    renderPage(application.id);
    await findPanel();
    await userEvent.click(
      within(cards()[0] ?? document.body).getByRole('button', { name: 'Accept' }),
    );

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    await waitFor(() => expect(count('applications.listSuggestions')).toBe(2));
    expect(cards()).toHaveLength(3);
  });

  it('reloads the text and says so when it changed elsewhere first', async () => {
    const { application, fork } = seed();

    seedThree(application.id);
    renderPage(application.id);
    await findPanel();
    // Another tab saves first, so the Fork held is at an old revision.
    fake.seedFork(application.id, 'resume', fork.versionId, 'Engineer at Acme, from the other tab');
    await userEvent.click(
      within(cards()[0] ?? document.body).getByRole('button', { name: 'Accept' }),
    );

    expect(await statusSnackbar()).toContain(
      'The text changed elsewhere, so it was reloaded. Look again before you decide.',
    );
    expect(count('applications.acceptSuggestion')).toBe(1);
    // The reloaded text holds the first passage once, the others not at all.
    await waitFor(() =>
      expect(within(cards()[1] ?? document.body).getByText('No longer fits')).toBeDefined(),
    );
  });

  it('sends the next decision from the revision an Accept answered', async () => {
    const { application } = seed();

    seedThree(application.id);
    renderPage(application.id);
    await findPanel();
    await userEvent.click(
      within(cards()[0] ?? document.body).getByRole('button', { name: 'Accept' }),
    );

    await waitFor(() => expect(cards()).toHaveLength(2));
    await decisionOver();
    await userEvent.click(
      within(cards()[1] ?? document.body).getByRole('button', { name: 'Accept' }),
    );

    await waitFor(() => expect(cards()).toHaveLength(1));
    expect(fake.received('applications.acceptSuggestion')).toEqual([
      { revision: 1 },
      { revision: 2 },
    ]);
  });

  it('keeps the cards, “Include new claims” and focus through an Accept, asking for the Fork no more', async () => {
    const { application } = seed();
    const seeded = seedThree(application.id);

    renderPage(application.id);
    await findPanel();
    await userEvent.click(includeNewClaims());

    const forkReads = count('applications.getFork');
    const panel = screen.getByRole('region', { name: /^Suggestions/ });

    await userEvent.click(
      within(cards()[0] ?? document.body).getByRole('button', { name: 'Accept' }),
    );

    await waitFor(() => expect(cards()).toHaveLength(2));
    await decisionOver();
    expect(screen.getByRole('region', { name: /^Suggestions/ })).toBe(panel);
    expect(includeNewClaims().getAttribute('aria-checked')).toBe('true');
    await waitFor(() =>
      expect(document.activeElement?.closest('li')?.querySelector('del')?.textContent).toBe(
        seeded[1]?.passage,
      ),
    );
    expect(count('applications.getFork')).toBe(forkReads);
  });

  it('shows no snackbar of its own when the session has ended', async () => {
    const { application } = seed();

    seedThree(application.id);
    renderPage(application.id);
    await findPanel();
    fake.endSession();
    await userEvent.click(
      within(cards()[0] ?? document.body).getByRole('button', { name: 'Dismiss' }),
    );

    await waitFor(() => expect(fake.calls().map((call) => call.status)).toContain(401));
    await decisionOver();
    // The page may say what it couldn't load again; no snackbar says why the decision failed.
    await expect(
      waitFor(
        () =>
          expect(
            screen.getAllByRole('alert').some((alert) => !alert.textContent.startsWith("Couldn't")),
          ).toBe(true),
        { timeout: 300 },
      ),
    ).rejects.toThrow();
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
    await findPanel();
    await press(0, 'Dismiss');

    await waitFor(() => expect(cards()).toHaveLength(2));
    await waitFor(() => expect(document.activeElement).toBe(firstActionOf(seeded[1])));
  });

  it('goes to the previous card’s first action after the last', async () => {
    const { application } = seed();
    const seeded = seedThree(application.id);

    renderPage(application.id);
    await findPanel();
    await press(2, 'Dismiss');

    await waitFor(() => expect(cards()).toHaveLength(2));
    await waitFor(() => expect(document.activeElement).toBe(firstActionOf(seeded[1])));
  });

  it('goes to the first card left after Accept all, when Accept all takes nothing more', async () => {
    const { application } = seed();
    const seeded = seedThree(application.id);

    renderPage(application.id);
    await findPanel();
    await userEvent.click(acceptAll());

    await waitFor(() => expect(cards()).toHaveLength(1));
    await waitFor(() => expect(document.activeElement).toBe(firstActionOf(seeded[2])));
  });

  it('shows the next step once the last is decided, with focus on the page’s heading', async () => {
    const { application } = seed();

    fake.seedSuggestion(application.id, 'resume', { passage: 'Engineer' });
    renderPage(application.id);
    await findPanel();
    await press(0, 'Dismiss');

    await waitFor(() => expect(queryPanel()).toBeNull());
    expect(await within(nextStep()).findByRole('button', { name: 'I applied' })).toBeDefined();
    await waitFor(() => expect(document.activeElement).toBe(pageHeading()));
  });
});

describe('SuggestionsPanel: the Job description', () => {
  it('shows it collapsed below the cards, as text with its line breaks', async () => {
    const { application } = seed();

    seedThree(application.id);
    fake.seedJobDescription(application.id, 'We want senior engineers.\n**Go** a plus.');
    renderPage(application.id);

    const panel = await findPanel();
    const toggle = await within(panel).findByRole('button', { name: 'Job description' });

    expect(toggle.getAttribute('aria-expanded')).toBe('false');

    const posting = within(panel).getByText(/We want senior engineers/);

    expect(posting.hidden).toBe(true);

    await userEvent.click(toggle);

    expect(posting.hidden).toBe(false);
    expect(posting.textContent).toBe('We want senior engineers.\n**Go** a plus.');
    expect(posting.querySelector('strong')).toBeNull();
    expect(
      within(panel).getByRole('list').compareDocumentPosition(posting) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('says "Saved by Claude" beside its button when Claude saved it', async () => {
    const { application } = seed();

    seedThree(application.id);
    fake.seedJobDescription(application.id, 'We want senior engineers.', true);
    renderPage(application.id);

    const panel = await findPanel();
    const toggle = await within(panel).findByRole('button', { name: 'Job description' });

    expect(toggle.nextElementSibling?.textContent).toBe('Saved by Claude');
  });
});

describe('SuggestionsPanel: the cover letter', () => {
  const seedCoverLetter = (applicationId: string, versionId: string) => {
    fake.seedFork(applicationId, 'cover-letter', versionId, 'Dear Acme,\nI build things.');

    return [
      fake.seedSuggestion(applicationId, 'cover-letter', {
        passage: 'I build things.',
        replacement: 'I build services.',
      }),
      fake.seedSuggestion(applicationId, 'cover-letter', {
        passage: 'Dear Acme,',
        replacement: 'Dear Acme team,',
      }),
    ];
  };

  it('shows its Suggestions under a heading of their own below the Next step, whichever step it is', async () => {
    const { application, version } = seed();

    seedCoverLetter(application.id, version.id);
    renderPage(application.id);

    const section = await screen.findByRole('region', { name: 'Cover letter suggestions (2)' });

    expect(
      within(section).getByRole('heading', { level: 3, name: 'Cover letter suggestions (2)' }),
    ).toBeDefined();
    expect(nextStep().contains(section)).toBe(false);
    expect(
      nextStep().compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // The resume has none, so the step is Submit.
    expect(within(nextStep()).getByRole('button', { name: 'I applied' })).toBeDefined();
    expect(await within(section).findAllByRole('listitem')).toHaveLength(2);
  });

  it('shows beside the resume’s own Review', async () => {
    const { application, version } = seed();

    seedThree(application.id);
    seedCoverLetter(application.id, version.id);
    renderPage(application.id);

    expect(await screen.findByRole('region', { name: 'Suggestions (3)' })).toBeDefined();
    expect(
      await screen.findByRole('region', { name: 'Cover letter suggestions (2)' }),
    ).toBeDefined();
  });

  it('decides them on the cover letter’s Fork', async () => {
    const { application, version } = seed();

    seedCoverLetter(application.id, version.id);
    renderPage(application.id);

    const section = await screen.findByRole('region', { name: 'Cover letter suggestions (2)' });
    const [first] = await within(section).findAllByRole('listitem');

    await userEvent.click(within(first ?? document.body).getByRole('button', { name: 'Accept' }));

    await waitFor(() =>
      expect(fake.fork(application.id, 'cover-letter')?.text).toBe('Dear Acme,\nI build services.'),
    );
    expect(
      await screen.findByRole('region', { name: 'Cover letter suggestions (1)' }),
    ).toBeDefined();
  });

  it('shows nothing of them with none pending', async () => {
    const { application, version } = seed();

    fake.seedFork(application.id, 'cover-letter', version.id, 'Dear Acme,');
    renderPage(application.id);

    expect(await screen.findByRole('button', { name: 'I applied' })).toBeDefined();
    expect(screen.queryByRole('region', { name: /suggestions/i })).toBeNull();
  });
});

describe('SuggestionsPanel: the Fork it decides on', () => {
  it('waits for a save from the Fork’s page still on its way, and uses the saved text', async () => {
    const { application } = seed();

    seedThree(application.id);
    renderPage(application.id);
    await findPanel();

    // On the Fork's page, an edit that leaves the first passage twice in the text.
    await userEvent.click(screen.getByRole('button', { name: 'Switch page' }));

    const editor = await screen.findByRole('textbox', { name: 'Tailored resume' });
    const release = fake.hold('applications.putFork');

    await userEvent.type(editor, ' Engineer');
    // Leaving the page sends the edit.
    await userEvent.click(screen.getByRole('button', { name: 'Switch page' }));

    await waitFor(() => expect(within(nextStep()).getByText('Loading…')).toBeDefined());
    expect(queryPanel()).toBeNull();

    release();

    await findPanel();
    expect(within(cards()[0] ?? document.body).getByText('No longer fits')).toBeDefined();
  });

  it('asks for the Fork again, once, when the list names a later one, and opens it', async () => {
    const { application, fork } = seed();

    seedThree(application.id);
    renderPage(application.id);
    await findPanel();

    const before = count('applications.getFork');

    // Another tab saves a text in which the first passage occurs twice.
    fake.seedFork(application.id, 'resume', fork.versionId, `${TEXT}\nEngineer again.`);
    act(() => {
      fireEvent.focus(window);
    });

    await waitFor(() =>
      expect(within(cards()[0] ?? document.body).getByText('No longer fits')).toBeDefined(),
    );
    expect(count('applications.getFork')).toBe(before + 1);

    // The list hasn't moved since: the Fork isn't asked for again.
    const documents = count('applications.listDocuments');

    act(() => {
      fireEvent.focus(window);
    });
    await waitFor(() => expect(count('applications.listDocuments')).toBe(documents + 1));
    await decisionOver();
    expect(count('applications.getFork')).toBe(before + 1);
  });

  it('drops a read of the Fork older than the one it holds', async () => {
    const { application, fork } = seed();

    seedThree(application.id);

    const { queryClient } = renderPage(application.id);

    await findPanel();

    // The list names a later save, but the read answers an older revision than the one held.
    fake.seedFork(application.id, 'resume', fork.versionId, TEXT);
    fake.on('applications.getFork', () =>
      Response.json({ ...fork, text: 'Engineer Engineer', revision: 0 }),
    );
    act(() => {
      fireEvent.focus(window);
    });

    await waitFor(() => expect(count('applications.getFork')).toBe(2));
    await decisionOver();
    expect(queryClient.getQueryData(forkQueryKey(application.id, 'resume'))).toMatchObject({
      revision: 1,
      text: TEXT,
    });
    expect(within(cards()[0] ?? document.body).queryByText('No longer fits')).toBeNull();
  });

  it('asks for the Documents again whenever the window gets focus', async () => {
    const { application } = seed();

    renderPage(application.id);
    await screen.findByRole('button', { name: 'I applied' });

    const before = count('applications.listDocuments');

    act(() => {
      fireEvent.focus(window);
    });

    await waitFor(() => expect(count('applications.listDocuments')).toBe(before + 1));
  });

  it('shows Suggestions Claude made while the window was away, once it’s back', async () => {
    const { application } = seed();

    renderPage(application.id);
    await screen.findByRole('button', { name: 'I applied' });

    seedThree(application.id);
    act(() => {
      fireEvent.focus(window);
    });

    expect(await findPanel()).toBeDefined();
  });

  it('never asks for a discarded Fork again', async () => {
    const { application } = seed();

    seedThree(application.id);

    const { queryClient } = renderPage(application.id);

    await findPanel();

    const forkReads = count('applications.getFork');
    const suggestionReads = count('applications.listSuggestions');

    await userEvent.click(screen.getByRole('button', { name: 'Discard tailored resume' }));
    await userEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Discard' }),
    );

    await waitFor(() => expect(queryPanel()).toBeNull());
    await waitFor(() =>
      expect(
        queryClient.getQueryData(suggestionsQueryKey(application.id, 'resume')),
      ).toBeUndefined(),
    );
    expect(count('applications.getFork')).toBe(forkReads);
    expect(count('applications.listSuggestions')).toBe(suggestionReads);
  });
});
