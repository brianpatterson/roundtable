import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { setUpFakeApi } from '../shared/testing/fake-api';
import { Routes } from './router';
import { setUpApp } from './testing';

// Where the shell puts a page's header (ADR-0112): in the slot at the top of `main`, not inside
// the page. No real page uses `PageHeader` yet, so the router's page is a stand-in here that
// renders one in its region, as the pages will.
setUpFakeApi();

const renderApp = setUpApp();

describe("App: the page's header", () => {
  it('puts the heading in the slot at the top of main, before the page, which it still names', async () => {
    await renderApp('/applications', {
      routes: ({ PageHeader }) =>
        function StandInRoutes({ frame }) {
          // The real router and Frame, with the stand-in in place of the route's page.
          return (
            <Routes
              frame={() =>
                frame(
                  <section aria-labelledby="stand-in-heading">
                    <PageHeader headingId="stand-in-heading" title="Stand-in page" />
                    <p>The stand-in page's content</p>
                  </section>,
                )
              }
            />
          );
        },
    });

    const heading = await screen.findByRole('heading', { level: 2, name: 'Stand-in page' });
    const main = screen.getByRole('main');
    const page = screen.getByRole('region', { name: 'Stand-in page' });
    const content = screen.getByText("The stand-in page's content");

    expect(main.contains(heading)).toBe(true);
    expect(page.contains(heading)).toBe(false);
    // The slot is main's first child, before the page; the heading is inside it.
    expect(main.firstElementChild?.contains(heading)).toBe(true);
    expect(main.firstElementChild?.contains(page)).toBe(false);
    expect(
      heading.compareDocumentPosition(content) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});
