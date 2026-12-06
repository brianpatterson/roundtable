import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { setUpFakeApi } from '../shared/testing/fake-api';
import { setUpApp } from './testing';

// Where the shell puts a page's header (ADR-0112): in the Frame's slot at the top of the page's
// card in `main`, not inside the page, though the page renders it through the stable page host.
const fake = setUpFakeApi();

const renderApp = setUpApp();

describe("App: the page's header", () => {
  it('puts the heading in the slot at the top of the card, before the page, which it still names', async () => {
    fake.seedApplication({ company: 'Acme', jobTitle: 'Engineer' });
    await renderApp('/applications');

    const heading = await screen.findByRole('heading', { level: 2, name: 'Applications' });
    const main = screen.getByRole('main');
    const page = screen.getByRole('region', { name: 'Applications' });
    const table = await screen.findByRole('table');
    // The card is main's only child, and the slot the card's first.
    const slot = main.firstElementChild?.firstElementChild;

    expect(main.childElementCount).toBe(1);
    expect(slot?.contains(heading)).toBe(true);
    expect(slot?.contains(page)).toBe(false);
    expect(page.contains(heading)).toBe(false);
    expect(main.contains(page)).toBe(true);
    expect(heading.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
