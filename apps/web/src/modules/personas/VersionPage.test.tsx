import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SnackbarProvider, createSnackbars } from '../../design-system';
import { serverError, setUpFakeApi } from '../../shared/testing/fake-api';
import { createTestRouter, TestRouterProvider } from '../../shared/testing/router';
import { VersionPage, useVersion, versionName, versionTitle } from './index';
import { documentQueryKey, versionQueryKey } from './queries';
import { VersionNotFound } from './VersionPage';

// The page calls the real typed client, answered by the in-memory API (ADR-0071).
const fake = setUpFakeApi();

const MISSING_ID = '00000000-0000-4000-8000-000000000009';

const renderPage = (versionId: string) => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createTestRouter(<VersionPage versionId={versionId} />, '/here');

  render(
    <SnackbarProvider snackbars={createSnackbars()} dismissLabel="Dismiss">
      <QueryClientProvider client={queryClient}>
        <TestRouterProvider router={router} />
      </QueryClientProvider>
    </SnackbarProvider>,
  );

  return { queryClient, router };
};

/** A Persona with a resume draft, and one Version of it. */
const seed = () => {
  const persona = fake.seedPersona({ name: 'Backend engineer' });

  fake.seedDocument(persona.id, 'resume', 'Today’s draft');

  const version = fake.seedVersion(persona.id, 'resume', '# Ada Lovelace\n\nThe one that worked.', {
    label: 'Sent to Acme',
  });

  return { persona, version };
};

const heading = 'Resume v1 – Sent to Acme · Backend engineer';

const copyButton = () => screen.getByRole('button', { name: 'Copy to draft' });

/** An override that holds a request until `release` is called, then answers from memory. */
const hold = () => {
  let release = () => {};

  const held = new Promise<void>((resolve) => {
    release = resolve;
  });

  const override = async () => {
    await held;

    return undefined;
  };

  return { override, release };
};

const confirm = async () => {
  await userEvent.click(copyButton());

  const dialog = await screen.findByRole('alertdialog');

  await userEvent.click(within(dialog).getByRole('button', { name: 'Copy to draft' }));

  return dialog;
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('VersionPage: not found', () => {
  it.each([
    ['a Version that doesn’t exist (or another user’s)', MISSING_ID],
    ['a malformed id', 'not-an-id'],
  ])('says the Version is not found for %s, with a link back', async (_, id) => {
    renderPage(id);

    expect(await screen.findByRole('heading', { name: 'Version not found' })).toBeDefined();
    expect(screen.getByRole('link', { name: 'Back to my personas' }).getAttribute('href')).toBe(
      '/personas',
    );
  });

  it('asks the API nothing for a malformed id', async () => {
    renderPage('not-an-id');

    await screen.findByRole('heading', { name: 'Version not found' });
    expect(fake.received('versions.get')).toEqual([]);
  });

  it('says the Version is not found when its Persona isn’t among the user’s', async () => {
    const { version } = seed();

    fake.on('personas.list', () => Response.json([]));
    renderPage(version.id);

    expect(await screen.findByRole('heading', { name: 'Version not found' })).toBeDefined();
    expect(screen.queryByText('Loading…')).toBeNull();
  });

  // The Comparison page shows it too, at a path under /personas: the link isn't the current page.
  it('doesn’t mark the link back as the current page on a page under it', async () => {
    const router = createTestRouter(
      <VersionNotFound />,
      `/personas/p/documents/resume/compare/${MISSING_ID}`,
    );

    render(<TestRouterProvider router={router} />);

    const link = await screen.findByRole('link', { name: 'Back to my personas' });

    expect(link.getAttribute('aria-current')).toBeNull();
  });

  it('shows the link back as the current page on the personas page itself', async () => {
    const router = createTestRouter(<VersionNotFound />, '/personas');

    render(<TestRouterProvider router={router} />);

    const link = await screen.findByRole('link', { name: 'Back to my personas' });

    expect(link.getAttribute('aria-current')).toBe('page');
  });

  it('shows why the Version couldn’t load', async () => {
    const { version } = seed();

    fake.on('versions.get', serverError);
    renderPage(version.id);

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
  });
});

describe('VersionPage: the Version', () => {
  it('names the Version and its Persona, says when it was saved, and links back to the Document', async () => {
    const { persona, version } = seed();

    renderPage(version.id);

    expect(await screen.findByRole('heading', { name: heading })).toBeDefined();
    expect(
      screen.getByText(`Saved ${version.createdAt.toLocaleDateString()}`, { exact: true }),
    ).toBeDefined();
    expect(screen.getByRole('link', { name: 'Back to Resume' }).getAttribute('href')).toBe(
      `/personas/${persona.id}/documents/resume`,
    );
  });

  it('names the Version’s own Persona when the user has several', async () => {
    fake.seedPersona({ name: 'Academic' });

    const { version } = seed();

    renderPage(version.id);

    expect(await screen.findByRole('heading', { name: heading })).toBeDefined();
  });

  it('waits for the Personas once the Version has loaded', async () => {
    const { version } = seed();
    const personas = hold();

    fake.on('personas.list', personas.override);

    const { queryClient } = renderPage(version.id);

    await waitFor(() => expect(queryClient.getQueryData(versionQueryKey(version.id))).toBeTruthy());
    expect(await screen.findByText('Loading…')).toBeDefined();
    personas.release();

    expect(await screen.findByRole('heading', { name: heading })).toBeDefined();
  });

  it('renders the text read-only', async () => {
    const { version } = seed();

    renderPage(version.id);

    const text = await screen.findByRole('region', { name: 'Text' });

    expect(within(text).getByRole('heading', { name: 'Ada Lovelace' })).toBeDefined();
    expect(within(text).getByText('The one that worked.')).toBeDefined();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('names a Version without a label by its number alone', async () => {
    const persona = fake.seedPersona({ name: 'Backend engineer' });
    const version = fake.seedVersion(persona.id, 'cover-letter', 'Dear Acme,');

    renderPage(version.id);

    expect(
      await screen.findByRole('heading', { name: 'Cover letter v1 · Backend engineer' }),
    ).toBeDefined();
    expect(screen.getByRole('link', { name: 'Back to Cover letter' })).toBeDefined();
  });

  it('prints the page on Download PDF, and says to save it as a PDF', async () => {
    const { version } = seed();
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});

    renderPage(version.id);
    await userEvent.click(await screen.findByRole('button', { name: 'Download PDF' }));

    expect(print).toHaveBeenCalledOnce();
    expect(screen.getByText('In the print dialog, choose “Save as PDF”.')).toBeDefined();
  });
});

describe('VersionPage: Copy to draft', () => {
  it('asks first, saying the draft is replaced, and Cancel changes nothing', async () => {
    const { persona, version } = seed();

    renderPage(version.id);
    await screen.findByRole('heading', { name: heading });
    await userEvent.click(copyButton());

    const dialog = await screen.findByRole('alertdialog', { name: 'Copy v1 to the draft?' });

    expect(dialog.textContent).toContain(
      "This replaces the current draft of the resume with this version's text.",
    );

    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(fake.received('documents.put')).toEqual([]);
    expect(fake.document(persona.id, 'resume')?.text).toBe('Today’s draft');
  });

  it('on confirm, saves the Version’s text from the draft’s revision, updates the cached draft and goes to the Document', async () => {
    const { persona, version } = seed();
    const { queryClient, router } = renderPage(version.id);

    await screen.findByRole('heading', { name: heading });
    await confirm();

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/personas/${persona.id}/documents/resume`),
    );
    // The test router keeps this page at every path, so the dialog would still show if left open.
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(fake.received('documents.put')).toEqual([{ text: version.text, revision: 1 }]);
    expect(fake.document(persona.id, 'resume')).toMatchObject({ text: version.text, revision: 2 });
    expect(queryClient.getQueryData(documentQueryKey(persona.id, 'resume'))).toMatchObject({
      text: version.text,
      revision: 2,
    });
  });

  // How Copy to draft retries is the Draft's (draft.test.ts): here, that its failure shows.
  it('shows the error when the draft changed again on the retry, and stays', async () => {
    const { persona, version } = seed();

    // Every save finds the draft saved from another tab since it was read.
    fake.on('documents.put', () => {
      fake.seedDocument(persona.id, 'resume', 'From the other tab');

      return undefined;
    });

    const { router } = renderPage(version.id);

    await screen.findByRole('heading', { name: heading });

    const dialog = await confirm();

    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      'This document changed in another tab or device. Reload to see the latest.',
    );
    expect(fake.received('documents.put')).toHaveLength(2);
    expect(router.state.location.pathname).toBe('/here');
  });

  it('shows any other failure in the dialog, and stays', async () => {
    const { version } = seed();

    fake.on('documents.put', serverError);

    const { router } = renderPage(version.id);

    await screen.findByRole('heading', { name: heading });

    const dialog = await confirm();

    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(fake.received('documents.put')).toHaveLength(1);
    expect(router.state.location.pathname).toBe('/here');
  });

  it('closes on Escape and changes nothing', async () => {
    const { persona, version } = seed();

    renderPage(version.id);
    await screen.findByRole('heading', { name: heading });
    await userEvent.click(copyButton());
    await screen.findByRole('alertdialog');
    await userEvent.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(fake.received('documents.put')).toEqual([]);
    expect(fake.document(persona.id, 'resume')?.text).toBe('Today’s draft');
  });

  it('stays open on Escape while the copy is in flight, then closes when it’s done', async () => {
    const { persona, version } = seed();
    const put = hold();

    fake.on('documents.put', put.override);

    const { router } = renderPage(version.id);

    await screen.findByRole('heading', { name: heading });

    const dialog = await confirm();

    await waitFor(() => expect(fake.received('documents.put')).toHaveLength(1));
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('alertdialog')).toBe(dialog);
    put.release();

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/personas/${persona.id}/documents/resume`),
    );
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });

  it('opens again without the last attempt’s error', async () => {
    const { version } = seed();

    fake.on('documents.put', serverError);
    renderPage(version.id);
    await screen.findByRole('heading', { name: heading });

    const dialog = await confirm();

    await within(dialog).findByRole('alert');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await userEvent.click(copyButton());

    const reopened = await screen.findByRole('alertdialog');

    expect(within(reopened).queryByRole('alert')).toBeNull();
  });
});

describe('VersionPage: Compare with…', () => {
  const compareWith = () => screen.findByRole('combobox', { name: 'Compare with…' });

  const seedThree = () => {
    const persona = fake.seedPersona();
    const v1 = fake.seedVersion(persona.id, 'resume', 'One');
    const v2 = fake.seedVersion(persona.id, 'resume', 'Two', { label: 'Sent to Acme' });
    const v3 = fake.seedVersion(persona.id, 'resume', 'Three');

    return { persona, v1, v2, v3 };
  };

  it('lists the current draft first, then the Document’s other Versions newest first', async () => {
    const { v2 } = seedThree();

    renderPage(v2.id);
    await userEvent.click(await compareWith());

    expect((await screen.findAllByRole('option')).map((option) => option.textContent)).toEqual([
      'Current draft',
      'Resume v3',
      'Resume v1',
    ]);
  });

  it('picks the Version before this one, and Compare opens the two Versions', async () => {
    const { v2, v1 } = seedThree();
    const { router } = renderPage(v2.id);

    expect((await compareWith()).textContent).toContain('Resume v1');
    await userEvent.click(screen.getByRole('button', { name: 'Compare' }));

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/versions/${v2.id}/compare/${v1.id}`),
    );
  });

  it('picks the current draft for v1, and Compare opens the Version with the draft', async () => {
    const { persona, v1 } = seedThree();
    const { router } = renderPage(v1.id);

    expect((await compareWith()).textContent).toContain('Current draft');
    await userEvent.click(screen.getByRole('button', { name: 'Compare' }));

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        `/personas/${persona.id}/documents/resume/compare/${v1.id}`,
      ),
    );
  });

  it('opens the Version the user chooses', async () => {
    const { v1, v3 } = seedThree();
    const { router } = renderPage(v1.id);

    await userEvent.click(await compareWith());
    await userEvent.click(await screen.findByRole('option', { name: 'Resume v3' }));
    await userEvent.click(screen.getByRole('button', { name: 'Compare' }));

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/versions/${v1.id}/compare/${v3.id}`),
    );
  });

  it('shows why the other Versions couldn’t load', async () => {
    const { version } = seed();

    fake.on('documents.listVersions', serverError);
    renderPage(version.id);

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    expect(screen.getByRole('heading', { name: heading })).toBeDefined();
  });
});

describe('useVersion', () => {
  function VersionText({ id }: { readonly id: string }) {
    const version = useVersion(id);

    if (version.data === null) return <p>Not the user’s</p>;

    return <p>{version.data ? versionName(version.data) : 'Loading'}</p>;
  }

  it('reads one Version through the API', async () => {
    const { version } = seed();

    render(
      <QueryClientProvider client={new QueryClient()}>
        <VersionText id={version.id} />
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Resume v1 – Sent to Acme')).toBeDefined();
    expect(fake.received('versions.get')).toEqual([{ id: version.id }]);
  });

  it('answers null for a Version that isn’t the user’s, without asking again', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <VersionText id={MISSING_ID} />
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Not the user’s')).toBeDefined();
    // A failure would be retried a second later.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(fake.received('versions.get')).toHaveLength(1);
  });
});

describe('versionName', () => {
  it('names a Version by its kind and number, with its label after a dash', () => {
    expect(versionName({ kind: 'resume', number: 3, label: null })).toBe('Resume v3');
    expect(versionName({ kind: 'cover-letter', number: 1, label: 'Final' })).toBe(
      'Cover letter v1 – Final',
    );
  });
});

describe('versionTitle', () => {
  it('names a Version, then its Persona after a dot', () => {
    expect(
      versionTitle({ kind: 'resume', number: 3, label: 'Final' }, { name: 'Backend focus' }),
    ).toBe('Resume v3 – Final · Backend focus');
  });
});
