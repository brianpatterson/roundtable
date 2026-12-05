import { useMutation } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18next from 'i18next';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { Button, createSnackbars, useSnackbar } from '../design-system';
import { api } from '../shared/api';
import { serverError, setUpFakeApi } from '../shared/testing/fake-api';
import { Providers, createQueryClient } from './Providers';

function ShowsASnackbar() {
  const showSnackbar = useSnackbar();

  return <Button onClick={() => showSnackbar("Couldn't save.")}>Save</Button>;
}

const ACME_ID = '00000000-0000-4000-8000-000000000001';

/** A module's mutation through the real typed client; it says when it has failed. */
function ChangesStatus({
  errorSnackbar,
  id = ACME_ID,
}: {
  readonly errorSnackbar: boolean;
  readonly id?: string;
}) {
  const change = useMutation({
    mutationFn: () => api.updateApplication(id, { status: 'offer' }),
    meta: errorSnackbar ? { errorSnackbar } : undefined,
  });

  return (
    <>
      <Button onClick={() => change.mutate()}>Change status</Button>
      {change.isError && <p>Change failed</p>}
    </>
  );
}

const fake = setUpFakeApi();

beforeEach(() => {
  fake.seedApplication({ id: ACME_ID });
});

/** The change fails with a 500, which has nothing to do with the session. */
const failChanges = () => fake.on('applications.update', serverError);

/** Renders `children` in the app's providers, with their own snackbars and cache, as main.tsx does. */
const renderInProviders = (children: ReactNode) => {
  const snackbars = createSnackbars();

  render(
    <Providers snackbars={snackbars} queryClient={createQueryClient(snackbars)}>
      {children}
    </Providers>,
  );
};

const changeStatus = async (errorSnackbar: boolean, id?: string) => {
  renderInProviders(<ChangesStatus errorSnackbar={errorSnackbar} id={id} />);
  await userEvent.click(screen.getByRole('button', { name: 'Change status' }));
  // The mutation has settled, and the shell has seen its error.
  await screen.findByText('Change failed');
};

describe('Providers', () => {
  it('mounts the snackbars once for every module inside it', async () => {
    renderInProviders(<ShowsASnackbar />);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect((await screen.findByRole('alert')).textContent).toBe("Couldn't save.");
    // Its close button's words come from the shell's catalog (the design system has none).
    expect(
      within(await screen.findByRole('alertdialog', { hidden: true })).getByRole('button', {
        name: 'Dismiss',
        hidden: true,
      }),
    ).toBeDefined();
  });
});

describe('Providers: which mutation errors reach the snackbar', () => {
  it("shows the error's message for a mutation that opts in", async () => {
    failChanges();
    await changeStatus(true);

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );
  });

  it("shows an API error's text from the errors catalog, not its message", async () => {
    const catalogText = i18next.t('applicationNotFound', { ns: 'errors' });

    // Text unlike the error's English `message`, so a snackbar showing `message` fails.
    i18next.addResource('en', 'errors', 'applicationNotFound', 'Gone from the catalog.');

    try {
      // An application the fake doesn't hold: the API answers ApplicationNotFound.
      await changeStatus(true, crypto.randomUUID());

      expect((await screen.findByRole('alert')).textContent).toBe('Gone from the catalog.');
    } finally {
      i18next.addResource('en', 'errors', 'applicationNotFound', catalogText);
    }
  });

  it('shows nothing for an opted-in mutation that fails because the session ended', async () => {
    fake.endSession();
    await changeStatus(true);

    expect(screen.queryByRole('alert')).toBeNull();
  });

  it("shows nothing for a mutation that doesn't opt in: it shows its own error", async () => {
    failChanges();
    await changeStatus(false);

    expect(screen.queryByRole('alert')).toBeNull();
  });
});
