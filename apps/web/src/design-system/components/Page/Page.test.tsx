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
import { createRef } from 'react';
import { describe, expect, it } from 'vitest';
import pageCss from './Page.module.css?raw';
import { BackLink } from '../Link/Link';
import { PageHeaderSlot, PageHeaderSlotProvider } from '../PageHeader/PageHeader';
import { Page } from './Page';

const compact = pageCss.replaceAll(/\s+/g, ' ');

const heading = (name = 'Acme') => screen.getByRole('heading', { level: 2, name });

const region = (name = 'Acme') => screen.getByRole('region', { name });

/** A Frame's slot, wrapped so a test can find it. */
const Slot = () => (
  <div role="group" aria-label="Slot">
    <PageHeaderSlot />
  </div>
);

describe('Page: its region and header', () => {
  it('is a region named by its title, the h2, with the header in place when no slot is mounted', () => {
    render(
      <Page title="Acme">
        <p>Content</p>
      </Page>,
    );

    expect(region().tagName).toBe('SECTION');
    expect(region().contains(heading())).toBe(true);
    expect(heading().closest('header')).not.toBeNull();
    expect(region().contains(screen.getByText('Content'))).toBe(true);
  });

  it('puts its parts in order: the way back, the title, the subtitle, the actions, then the content', () => {
    render(
      <Page
        title="Acme"
        back={<a href="/applications">Applications</a>}
        subtitle="Engineer"
        actions={<button>Edit</button>}
      >
        <p>Content</p>
      </Page>,
    );

    const back = screen.getByRole('link', { name: 'Applications' });

    const parts = [
      back,
      heading(),
      screen.getByText('Engineer'),
      screen.getByRole('button'),
      screen.getByText('Content'),
    ];

    for (const [index, part] of parts.slice(1).entries()) {
      // SAFETY: `index` is within `parts`, which is one longer than the slice.
      const before = parts[index] as HTMLElement;

      expect(before.compareDocumentPosition(part) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }

    // The caller's bare link is wrapped in an element the header styles.
    expect(back.parentElement?.tagName).toBe('DIV');
    expect(back.parentElement).not.toBe(heading().parentElement);
    // The title and subtitle share a column; the actions are outside it.
    expect(screen.getByText('Engineer').parentElement).toBe(heading().parentElement);
    expect(screen.getByRole('button').parentElement).not.toBe(heading().parentElement);
  });

  it('shows no words of its own', () => {
    render(<Page title="Acme" />);

    expect(region().textContent).toBe('Acme');
  });

  it('gives each page its own heading id', () => {
    render(
      <>
        <Page title="Acme" />
        <Page title="Globex" />
      </>,
    );

    expect(region('Acme')).not.toBe(region('Globex'));
    expect(heading('Acme').id).not.toBe(heading('Globex').id);
  });

  it('puts its header in the Frame’s slot, and stays named by the heading there', () => {
    render(
      <PageHeaderSlotProvider>
        <Slot />
        <Page title="Acme">
          <p>Content</p>
        </Page>
      </PageHeaderSlotProvider>,
    );

    const slot = screen.getByRole('group', { name: 'Slot' });

    expect(slot.contains(heading())).toBe(true);
    expect(region().contains(heading())).toBe(false);
    expect(region().contains(screen.getByText('Content'))).toBe(true);
  });

  it('lays out its content in a column, with the page’s rhythm between', () => {
    expect(compact).toMatch(
      /\.page \{ (?=[^}]*display: flex;)(?=[^}]*flex-direction: column;)(?=[^}]*gap: var\(--ds-space-4\);)/,
    );
  });
});

describe('Page: focus on arrival', () => {
  it('moves no focus without a focusKey, and keeps the heading out of reach', () => {
    render(<Page title="Acme" />);

    expect(document.activeElement).toBe(document.body);
    expect(heading().hasAttribute('tabindex')).toBe(false);
  });

  it('focuses its heading with a focusKey, which only a script can focus', () => {
    render(<Page title="Acme" focusKey="a" />);

    expect(document.activeElement).toBe(heading());
    expect(heading().tabIndex).toBe(-1);
  });

  it('hands its heading to a headingRef, focusable by a script, without focusing it', () => {
    const ref = createRef<HTMLHeadingElement>();

    render(<Page title="Acme" headingRef={ref} />);

    expect(ref.current).toBe(heading());
    expect(heading().tabIndex).toBe(-1);
    expect(document.activeElement).toBe(document.body);
  });

  it('focuses the heading in the slot, when a Frame has one', () => {
    render(
      <PageHeaderSlotProvider>
        <Slot />
        <Page title="Acme" focusKey="a" />
      </PageHeaderSlotProvider>,
    );

    expect(document.activeElement).toBe(heading());
    expect(screen.getByRole('group', { name: 'Slot' }).contains(heading())).toBe(true);
  });

  it('leaves focus where the user put it while the key stays, and takes it when the key changes', async () => {
    const page = (title: string, focusKey: string) => (
      <Page title={title} focusKey={focusKey}>
        <button>Edit</button>
      </Page>
    );

    const { rerender } = render(page('Acme', 'a'));

    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    // A refetch: the same Application, its title changed.
    rerender(page('Acme Inc', 'a'));

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit' }));

    rerender(page('Globex', 'b'));

    expect(document.activeElement).toBe(heading('Globex'));
  });

  it('doesn’t take focus again when the same key comes back after a state without one', async () => {
    const page = (focusKey?: string) => (
      <Page title="Acme" focusKey={focusKey}>
        <button>Edit</button>
      </Page>
    );

    const { rerender } = render(page('a'));

    expect(document.activeElement).toBe(heading());

    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    rerender(page());
    rerender(page('a'));

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit' }));
  });
});

describe('Page: the way back', () => {
  it('isn’t marked as the current page on the page below it', async () => {
    const rootRoute = createRootRoute({ component: Outlet });

    const list = createRoute({
      getParentRoute: () => rootRoute,
      path: '/applications',
      component: () => <Page title="Applications" />,
    });

    const application = createRoute({
      getParentRoute: () => rootRoute,
      path: '/applications/$applicationId',
      component: () => (
        <Page title="Acme" back={<BackLink to="/applications">Back to my applications</BackLink>} />
      ),
    });

    const router = createRouter({
      routeTree: rootRoute.addChildren([list, application]),
      history: createMemoryHistory({ initialEntries: ['/applications/a1'] }),
    });

    render(<RouterProvider router={router} />);

    const back = await screen.findByRole('link', { name: 'Back to my applications' });

    expect(back.getAttribute('aria-current')).toBeNull();
  });
});
