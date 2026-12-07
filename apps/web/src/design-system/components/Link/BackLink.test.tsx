import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { BackLink, Link } from './Link';

// A list and a page below it, in a router of their own: the app's routes are the shell's.
const renderPages = (path: string) => {
  const rootRoute = createRootRoute({ component: Outlet });

  const list = createRoute({
    getParentRoute: () => rootRoute,
    path: '/applications',
    component: () => <BackLink to="/applications">Back to the list</BackLink>,
  });

  const application = createRoute({
    getParentRoute: () => rootRoute,
    path: '/applications/$applicationId',
    component: () => (
      <>
        <BackLink to="/applications">Back to my applications</BackLink>
        <Link to="/applications">Applications</Link>
      </>
    ),
  });

  const router = createRouter({
    routeTree: rootRoute.addChildren([list, application]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });

  render(<RouterProvider router={router} />);

  return router;
};

describe('BackLink', () => {
  it('isn’t the current page on a page below its own, where a plain Link is', async () => {
    renderPages('/applications/a1');

    const back = await screen.findByRole('link', { name: 'Back to my applications' });

    expect(back.getAttribute('href')).toBe('/applications');
    expect(back.getAttribute('aria-current')).toBeNull();
    // The router's fuzzy match, which the way back opts out of.
    expect(screen.getByRole('link', { name: 'Applications' }).getAttribute('aria-current')).toBe(
      'page',
    );
  });

  it('is the current page on its own address', async () => {
    renderPages('/applications');

    const back = await screen.findByRole('link', { name: 'Back to the list' });

    expect(back.getAttribute('aria-current')).toBe('page');
  });

  it('goes back when followed', async () => {
    const router = renderPages('/applications/a1');

    await userEvent.click(await screen.findByRole('link', { name: 'Back to my applications' }));

    expect(router.state.location.pathname).toBe('/applications');
  });
});
