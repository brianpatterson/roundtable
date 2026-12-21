import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { serverError, setUpFakeApi } from '../../shared/testing/fake-api';
import { setUpApp } from '../testing';

// The account menu's Paper size choice (ADR-0126), through the whole shell against the in-memory
// API. How the preferences are read and stored is identity's, tested in its preferences.test.tsx.
const fake = setUpFakeApi();
const renderApp = setUpApp();

/** Holds `endpoint` until the test lets it answer. */
const hold = (endpoint: 'me.getPreferences' | 'me.updatePreferences') => {
  let answer: () => void = () => {};

  const answered = new Promise<undefined>((resolve) => {
    answer = () => resolve(undefined);
  });

  fake.on(endpoint, () => answered);

  return () => answer();
};

/** Opens the app on the Agenda and waits for it, so the session is in. */
const renderShell = async () => {
  const queryClient = await renderApp('/');

  await screen.findByRole('button', { name: 'Account, Ada' });

  return queryClient;
};

/** The account menu's Paper size group, the menu opened first. */
const paperSizeGroup = async () => {
  await userEvent.click(screen.getByRole('button', { name: 'Account, Ada' }));

  return within(await screen.findByRole('menu')).getByRole('group', { name: 'Paper size' });
};

const items = (group: HTMLElement) => within(group).getAllByRole('menuitemradio');

const checked = (group: HTMLElement) =>
  items(group)
    .filter((item) => item.getAttribute('aria-checked') === 'true')
    .map((item) => item.textContent);

const disabled = (group: HTMLElement) =>
  items(group).map((item) => item.getAttribute('aria-disabled') === 'true');

describe('AccountMenu: the Paper size', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('offers Letter and A4 after the Theme, with the stored size checked', async () => {
    fake.seedPaperSize('a4');
    await renderShell();

    const group = await paperSizeGroup();

    expect(items(group).map((item) => item.textContent)).toEqual(['Letter', 'A4']);
    await waitFor(() => expect(checked(group)).toEqual(['A4']));
    expect(disabled(group)).toEqual([false, false]);

    // After the Theme, before the separator and the account page.
    const menu = screen.getByRole('menu');
    const theme = within(menu).getByRole('group', { name: 'Theme' });
    const accountPage = within(menu).getByRole('menuitem', { name: 'Account' });

    expect(theme.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(
      group.compareDocumentPosition(accountPage) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('checks nothing, and is disabled, while the preferences are being read', async () => {
    const release = hold('me.getPreferences');

    await renderShell();

    const group = await paperSizeGroup();

    expect(checked(group)).toEqual([]);
    expect(disabled(group)).toEqual([true, true]);

    await userEvent.click(within(group).getByRole('menuitemradio', { name: 'A4' }));
    expect(fake.received('me.updatePreferences')).toEqual([]);

    release();

    await waitFor(() => expect(checked(group)).toEqual(['Letter']));
    expect(disabled(group)).toEqual([false, false]);
  });

  it('checks Letter, and lets the user choose, once the read has failed for good', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fake.on('me.getPreferences', serverError);
    await renderShell();

    await waitFor(() => expect(fake.received('me.getPreferences')).toHaveLength(1));
    // TanStack waits 1 s, 2 s, then 4 s between retries.
    await vi.advanceTimersByTimeAsync(1000 + 2000 + 4000);
    await waitFor(() => expect(fake.received('me.getPreferences')).toHaveLength(4));

    const group = await paperSizeGroup();

    await waitFor(() => expect(checked(group)).toEqual(['Letter']));
    expect(disabled(group)).toEqual([false, false]);
    // The menu shows no error of its own: the paged preview and Export show the read's.
    expect(screen.queryAllByRole('alertdialog', { hidden: true })).toEqual([]);

    await userEvent.click(within(group).getByRole('menuitemradio', { name: 'A4' }));

    await waitFor(() => expect(checked(group)).toEqual(['A4']));
    expect(fake.received('me.updatePreferences')).toEqual([{ paperSize: 'a4' }]);
  });

  it('stores A4 only once the server answers, the choice shown and disabled meanwhile', async () => {
    const queryClient = await renderShell();
    const group = await paperSizeGroup();

    await waitFor(() => expect(checked(group)).toEqual(['Letter']));

    const release = hold('me.updatePreferences');

    await userEvent.click(within(group).getByRole('menuitemradio', { name: 'A4' }));

    await waitFor(() =>
      expect(fake.received('me.updatePreferences')).toEqual([{ paperSize: 'a4' }]),
    );
    expect(checked(group)).toEqual(['A4']);
    expect(disabled(group)).toEqual([true, true]);
    expect(queryClient.getQueryData(['identity', 'preferences'])).toEqual({ paperSize: 'letter' });

    release();

    await waitFor(() => expect(disabled(group)).toEqual([false, false]));
    expect(checked(group)).toEqual(['A4']);
    expect(queryClient.getQueryData(['identity', 'preferences'])).toEqual({ paperSize: 'a4' });
    expect(screen.queryAllByRole('alertdialog', { hidden: true })).toEqual([]);
  });

  it('keeps Letter checked and shows the error when the server refuses the change', async () => {
    fake.on('me.updatePreferences', serverError);
    const queryClient = await renderShell();
    const group = await paperSizeGroup();

    await waitFor(() => expect(checked(group)).toEqual(['Letter']));
    await userEvent.click(within(group).getByRole('menuitemradio', { name: 'A4' }));

    // In the shell's snackbar, announced through its alert.
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
    await waitFor(() => expect(checked(group)).toEqual(['Letter']));
    expect(disabled(group)).toEqual([false, false]);
    expect(queryClient.getQueryData(['identity', 'preferences'])).toEqual({ paperSize: 'letter' });
  });
});
