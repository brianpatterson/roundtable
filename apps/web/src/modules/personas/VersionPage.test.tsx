import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SnackbarProvider, createSnackbars } from '../../design-system';
import { serverError, setUpFakeApi } from '../../shared/testing/fake-api';
import { createTestRouter, TestRouterProvider } from '../../shared/testing/router';
import { VersionPage, useVersion, versionName, versionTitle } from './index';
import { documentQueryKey } from './queries';

// The page calls the real typed client, answered by the in-memory API (ADR-0071).
const fake = setUpFakeApi();

const MISSING_ID = '00000000-0000-4000-8000-000000000009';

const renderPage = (versionId: string) => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createTestRouter(<VersionPage versionId={versionId} />, '/here');

  render(
    <SnackbarProvider snackbars={createSnackbars()}>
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
    expect(fake.received('documents.put')).toEqual([{ text: version.text, revision: 1 }]);
    expect(fake.document(persona.id, 'resume')).toMatchObject({ text: version.text, revision: 2 });
    expect(queryClient.getQueryData(documentQueryKey(persona.id, 'resume'))).toMatchObject({
      text: version.text,
      revision: 2,
    });
  });

  it('tries once more from the fresh revision when the draft changed meanwhile', async () => {
    const { persona, version } = seed();
    let saves = 0;

    // The first save finds the draft saved from another tab since it was read.
    fake.on('documents.put', () => {
      saves += 1;

      if (saves === 1) fake.seedDocument(persona.id, 'resume', 'From the other tab');

      return undefined;
    });

    const { router } = renderPage(version.id);

    await screen.findByRole('heading', { name: heading });
    await confirm();

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/personas/${persona.id}/documents/resume`),
    );
    expect(fake.received('documents.put')).toEqual([
      { text: version.text, revision: 1 },
      { text: version.text, revision: 2 },
    ]);
    expect(fake.document(persona.id, 'resume')).toMatchObject({ text: version.text, revision: 3 });
  });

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
