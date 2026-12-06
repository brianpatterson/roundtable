import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type ComponentType } from 'react';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { setUpFakeApi } from '../../shared/testing/fake-api';
import type { FrameProps } from './types';

// Changing Frame keeps the page, the shell's dialogs and the page's header (ADR-0112): the page is
// rendered once into the stable host, which the new Frame attaches; nothing remounts. Corporate's
// Frame is replaced by a stand-in through the signed-in shell's test-only `frame` prop, in a
// harness of the shell's own parts against the in-memory API.
const fake = setUpFakeApi();

afterEach(() => {
  window.history.replaceState(null, '', '/');
  window.localStorage.clear();
  delete document.documentElement.dataset.mode;
  delete document.documentElement.dataset.theme;
});

// Better Auth's session store unsubscribes from `window` a second after the last test unmounts it.
afterAll(() => new Promise((resolve) => setTimeout(resolve, 1100)));

/** Swaps the Frame the harness shows; `undefined` puts the Theme's back. */
let showFrame: (frame: ComponentType<FrameProps> | undefined) => void = () => {};

/**
 * Opens the signed-in app at `path` in the harness: the real providers, `AuthGate`, `Routes` and
 * `SignedInShell`, with fresh modules (Better Auth's session store outlives a test). Returns the
 * stand-in Frame, built from this render's design system so its slot shares the shell's context.
 */
const renderShell = async (path: string) => {
  window.history.replaceState(null, '', path);
  vi.resetModules();
  const { Providers, createQueryClient } = await import('../Providers');
  const { Routes } = await import('../router');
  const { SignedInShell } = await import('../SignedInShell');
  const { AuthGate } = await import('../../modules/identity');
  const { createSnackbars, PageHeaderSlot } = await import('../../design-system');
  const snackbars = createSnackbars();

  function StandInFrame({ page, accountButtonRef, newApplicationButtonRef }: FrameProps) {
    return (
      <>
        <header aria-label="Stand-in bar">
          <button type="button" ref={newApplicationButtonRef}>
            Stand-in new application
          </button>
          <button type="button" ref={accountButtonRef}>
            Stand-in account
          </button>
        </header>
        <main aria-label="Stand-in page">
          <PageHeaderSlot />
          {page}
        </main>
      </>
    );
  }

  function Harness() {
    const [frame, setFrame] = useState<{ readonly frame?: ComponentType<FrameProps> }>({});

    showFrame = (next) => setFrame({ frame: next });

    return (
      <AuthGate>
        {(account) => (
          <Routes
            shell={(page) => <SignedInShell account={account} page={page} frame={frame.frame} />}
          />
        )}
      </AuthGate>
    );
  }

  render(
    <Providers snackbars={snackbars} queryClient={createQueryClient(snackbars)}>
      <Harness />
    </Providers>,
  );

  return StandInFrame;
};

const replaceFrame = (frame: ComponentType<FrameProps>) => act(() => showFrame(frame));

const standInButton = (name: string) =>
  within(screen.getByRole('banner', { name: 'Stand-in bar', hidden: true })).getByRole('button', {
    name,
    hidden: true,
  });

describe('Frames: changing Frame', () => {
  it("keeps what was typed in the page, and moves focus to the new Frame's account button", async () => {
    const persona = fake.seedPersona();
    const StandIn = await renderShell(`/personas/${persona.id}/documents/resume`);
    const field = await screen.findByRole('textbox', { name: 'Resume' });

    await userEvent.type(field, 'Ada Lovelace');
    expect(document.activeElement).toBe(field);

    await replaceFrame(StandIn);

    expect(screen.queryByRole('button', { name: 'Account' })).toBeNull();
    const page = screen.getByRole('main', { name: 'Stand-in page' });
    const still = within(page).getByRole('textbox', { name: 'Resume' });

    // The same element, not a new one with the value restored.
    expect(still).toBe(field);
    expect(still).toHaveProperty('value', 'Ada Lovelace');
    expect(document.activeElement).toBe(standInButton('Stand-in account'));
  });

  it("keeps the New application dialog open with what was typed, then returns focus to the new Frame's button", async () => {
    const persona = fake.seedPersona();
    const StandIn = await renderShell(`/personas/${persona.id}/documents/resume`);

    await screen.findByRole('textbox', { name: 'Resume' });
    // The Document page has no button of its own by that name: this is the Frame's.
    await userEvent.click(screen.getByRole('button', { name: 'New application' }));
    const dialog = await screen.findByRole('dialog', { name: 'New application' });
    const company = within(dialog).getByLabelText('Company');

    await userEvent.type(company, 'Globex');

    await replaceFrame(StandIn);

    expect(screen.getByRole('dialog', { name: 'New application' })).toBe(dialog);
    expect(within(dialog).getByLabelText<HTMLInputElement>('Company').value).toBe('Globex');
    expect(dialog.contains(document.activeElement)).toBe(true);

    await userEvent.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(standInButton('Stand-in new application')),
    );
  });

  it("returns focus from the Personas page's New persona dialog to the same button, in the new Frame's header", async () => {
    const StandIn = await renderShell('/personas');
    const newPersona = await screen.findByRole('button', { name: 'New persona' });

    await userEvent.click(newPersona);
    await screen.findByRole('dialog', { name: 'New persona' });

    await replaceFrame(StandIn);

    const page = screen.getByRole('main', { name: 'Stand-in page', hidden: true });

    // The header moved into the stand-in's slot: the same button, not a remounted one.
    expect(within(page).getByRole('button', { name: 'New persona', hidden: true })).toBe(
      newPersona,
    );

    await userEvent.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(newPersona));
  });
});
