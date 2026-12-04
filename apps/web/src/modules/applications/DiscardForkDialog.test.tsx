import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { serverError, setUpFakeApi } from '../../shared/testing/fake-api';
import { DiscardForkDialog } from './DiscardForkDialog';

// The pages that open it (ForkPage, ApplicationDocuments) cover discarding itself; these cover what
// the dialog does on its own, as its caller sees it: what it shows and when it asks to close.
const fake = setUpFakeApi();

/** A saved Application with a resume Fork, tailored from its Persona's only Version. */
const seed = () => {
  const persona = fake.seedPersona({ name: 'Backend engineer' });
  const version = fake.seedVersion(persona.id, 'resume', 'Ada Lovelace');

  const application = fake.seedApplication({
    company: 'Acme',
    status: 'saved',
    appliedAt: null,
    personaId: persona.id,
  });

  fake.seedFork(application.id, 'resume', version.id, 'Ada Lovelace, for Acme');

  return application;
};

/** The dialog for `applicationId`'s resume Fork, opened; `setOpen` opens or closes it again. */
const renderDialog = (applicationId: string) => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onOpenChange = vi.fn<(open: boolean) => void>();

  const dialog = (open: boolean) => (
    <QueryClientProvider client={queryClient}>
      <DiscardForkDialog
        applicationId={applicationId}
        kind="resume"
        open={open}
        onOpenChange={onOpenChange}
        onDiscarded={() => {}}
      />
    </QueryClientProvider>
  );

  const { rerender } = render(dialog(true));

  return { onOpenChange, setOpen: (open: boolean) => rerender(dialog(open)) };
};

describe('DiscardForkDialog', () => {
  it('opens asking the question, with no failure shown', async () => {
    const application = seed();

    renderDialog(application.id);

    const dialog = await screen.findByRole('alertdialog', {
      name: 'Discard the tailored resume?',
    });

    expect(within(dialog).queryByRole('alert')).toBeNull();
  });

  it('asks its caller to close on Escape, without discarding', async () => {
    const application = seed();
    const { onOpenChange } = renderDialog(application.id);

    await screen.findByRole('alertdialog');
    await userEvent.keyboard('{Escape}');

    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
    expect(fake.received('applications.discardFork')).toEqual([]);
  });

  it('forgets a failure once closed, so it asks afresh when it opens again', async () => {
    const application = seed();

    fake.on('applications.discardFork', serverError);

    const { onOpenChange, setOpen } = renderDialog(application.id);
    const dialog = await screen.findByRole('alertdialog');

    await userEvent.click(within(dialog).getByRole('button', { name: 'Discard' }));
    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      'Something went wrong. Please try again.',
    );

    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);

    setOpen(false);
    setOpen(true);

    const reopened = await screen.findByRole('alertdialog');

    expect(within(reopened).queryByRole('alert')).toBeNull();
  });
});
