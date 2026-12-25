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
import { describe, expect, it, vi } from 'vitest';
import { ButtonAnchor, ButtonLink } from './ButtonLink';

// Two pages in a router of their own: the app's routes are the shell's.
const renderPages = () => {
  const rootRoute = createRootRoute({ component: Outlet });

  const home = createRoute({
    getParentRoute: () => rootRoute,
    path: '/',
    component: () => (
      <ButtonLink
        to="/personas/$personaId/documents/$kind"
        params={{ personaId: 'p1', kind: 'resume' }}
        hash="top"
      >
        Write your resume
      </ButtonLink>
    ),
  });

  const document = createRoute({
    getParentRoute: () => rootRoute,
    path: '/personas/$personaId/documents/$kind',
    component: () => <p>The resume</p>,
  });

  const router = createRouter({
    routeTree: rootRoute.addChildren([home, document]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });

  render(<RouterProvider router={router} />);

  return router;
};

describe('ButtonLink', () => {
  it('is a link to the page its route, params and hash name', async () => {
    renderPages();

    const link = await screen.findByRole('link', { name: 'Write your resume' });

    expect(link.getAttribute('href')).toBe('/personas/p1/documents/resume#top');
  });

  it('goes to that page when followed', async () => {
    const router = renderPages();

    await userEvent.click(await screen.findByRole('link', { name: 'Write your resume' }));

    expect(router.state.location.pathname).toBe('/personas/p1/documents/resume');
    expect(await screen.findByText('The resume')).toBeDefined();
  });
});

describe('ButtonAnchor', () => {
  it('is a plain link with the address, target and rel it’s given', () => {
    render(
      <ButtonAnchor
        href="https://jobs.example.com/1"
        target="_blank"
        rel="noopener noreferrer"
        variant="tonal"
      >
        Open job posting
      </ButtonAnchor>,
    );

    const link = screen.getByRole('link', { name: 'Open job posting' });

    expect(link.getAttribute('href')).toBe('https://jobs.example.com/1');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('runs its onClick when followed', async () => {
    const onClick = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());

    render(
      <ButtonAnchor href="claude://claude.ai/new" onClick={onClick}>
        Tailor with Claude
      </ButtonAnchor>,
    );
    await userEvent.click(screen.getByRole('link', { name: 'Tailor with Claude' }));

    expect(onClick).toHaveBeenCalledOnce();
  });
});
