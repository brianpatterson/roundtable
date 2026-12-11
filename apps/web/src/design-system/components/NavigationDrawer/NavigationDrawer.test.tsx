import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import drawerCss from './NavigationDrawer.module.css?raw';
import { NavigationDrawer, NavigationItem } from './NavigationDrawer';

// The text from `selector`'s opening brace to the next rule's at the same indentation, nested
// rules included.
const rule = (selector: string): string => {
  const start = drawerCss.indexOf(`\n${selector} {`);

  if (start === -1) throw new Error(`no rule for ${selector}`);

  return drawerCss.slice(start, drawerCss.indexOf('\n}', start));
};

/** The drawer over two pages, in a router of its own (the app's routes are the shell's). */
function Pages({ modal }: { modal: boolean }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open navigation
      </button>
      <NavigationDrawer label="Pages" modal={modal} open={open} onOpenChange={setOpen}>
        <NavigationItem to="/" icon={<svg />} activeOptions={{ exact: true }}>
          Agenda
        </NavigationItem>
        <NavigationItem to="/personas" icon={<svg />} activeOptions={{ exact: true }}>
          Personas
        </NavigationItem>
      </NavigationDrawer>
    </>
  );
}

const renderDrawer = (modal: boolean) => {
  const rootRoute = createRootRoute({ component: () => <Pages modal={modal} /> });
  const everyPath = createRoute({ getParentRoute: () => rootRoute, path: '$' });

  const router = createRouter({
    routeTree: rootRoute.addChildren([everyPath]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });

  render(<RouterProvider router={router} />);

  return router;
};

describe('NavigationDrawer, standard', () => {
  it('is always shown: a navigation landmark listing the pages, the current one marked', async () => {
    const router = renderDrawer(false);
    const nav = await screen.findByRole('navigation', { name: 'Pages' });

    expect(within(nav).getAllByRole('listitem')).toHaveLength(2);
    expect(within(nav).getByRole('link', { name: 'Agenda' }).getAttribute('aria-current')).toBe(
      'page',
    );

    await userEvent.click(within(nav).getByRole('link', { name: 'Personas' }));

    expect(router.state.location.pathname).toBe('/personas');
    expect(within(nav).getByRole('link', { name: 'Personas' }).getAttribute('aria-current')).toBe(
      'page',
    );
    expect(
      within(nav).getByRole('link', { name: 'Agenda' }).getAttribute('aria-current'),
    ).toBeNull();
  });

  // Vitest stubs the stylesheet, so the layout shows only as the rule the drawer takes: `.standard`
  // sticks under the top app bar (pinned in "in a panel" below), `.inPanel` doesn't.
  it('sticks under the top app bar unless it is told it is in a panel', () => {
    render(
      <NavigationDrawer label="Pages" modal={false} open={false} onOpenChange={() => {}}>
        <li>Agenda</li>
      </NavigationDrawer>,
    );

    const nav = screen.getByRole('navigation', { name: 'Pages' });

    expect(nav.className).toMatch(/standard/);
    expect(nav.className).not.toMatch(/inPanel/);
  });
});

describe('NavigationDrawer, in a panel', () => {
  it('is the same landmark, laid out by its panel instead of sticking under a top app bar', () => {
    render(
      <NavigationDrawer label="Pages" modal={false} inPanel open={false} onOpenChange={() => {}}>
        <li>Agenda</li>
      </NavigationDrawer>,
    );

    const nav = screen.getByRole('navigation', { name: 'Pages' });

    expect(within(nav).getAllByRole('listitem')).toHaveLength(1);
    expect(nav.className).toMatch(/inPanel/);
    expect(nav.className).not.toMatch(/standard/);
    expect(rule('.standard')).toContain('position: sticky;');
    expect(rule('.inPanel')).not.toMatch(/position|width|height|padding/);
    expect(rule('.inPanel')).toContain('background: var(--ds-navigation-drawer-fill);');
  });
});

describe('NavigationDrawer, tokens', () => {
  it('fills the standard drawer from the Theme, and keeps the modal one on its own surface', () => {
    expect(rule('.standard')).toContain('background: var(--ds-navigation-drawer-fill);');
    expect(rule('.modal')).toContain('background: var(--ds-color-surface-container-low);');
  });

  it("shapes each item and marks the current page's with the Theme's indicator", () => {
    const item = rule('.item');

    expect(item).toContain('border-radius: var(--ds-navigation-item-shape);');
    expect(item).toMatch(
      /&\[aria-current='page'\] \{\s*background: var\(--ds-navigation-item-active-fill\);\s*color: var\(--ds-navigation-item-active-ink\);\s*box-shadow: var\(--ds-navigation-item-active-shadow\);/,
    );
    // The hover state layer takes the indicator's ink, so it shows on the fill.
    expect(item).toMatch(
      /&\[aria-current='page'\]::before \{\s*background: var\(--ds-navigation-item-active-ink\);/,
    );
  });
});

describe('NavigationDrawer, modal', () => {
  it('is hidden until opened, then a dialog over the page', async () => {
    renderDrawer(true);
    await screen.findByRole('button', { name: 'Open navigation' });

    expect(screen.queryByRole('navigation', { name: 'Pages' })).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Open navigation' }));

    const dialog = await screen.findByRole('dialog', { name: 'Pages' });

    expect(within(dialog).getByRole('navigation', { name: 'Pages' })).toBeDefined();
  });

  it('closes when a link is followed, on the new page', async () => {
    const router = renderDrawer(true);

    await userEvent.click(await screen.findByRole('button', { name: 'Open navigation' }));
    await userEvent.click(await screen.findByRole('link', { name: 'Personas' }));

    expect(router.state.location.pathname).toBe('/personas');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('stays open when something in it other than a link is clicked', async () => {
    function WithHeading() {
      const [open, setOpen] = useState(true);

      return (
        <NavigationDrawer label="Pages" modal open={open} onOpenChange={setOpen}>
          <li>Your pages</li>
        </NavigationDrawer>
      );
    }

    render(<WithHeading />);

    const dialog = await screen.findByRole('dialog', { name: 'Pages' });

    await userEvent.click(within(dialog).getByText('Your pages'));
    await userEvent.click(within(dialog).getByRole('navigation', { name: 'Pages' }));

    expect(screen.getByRole('dialog', { name: 'Pages' })).toBeDefined();
  });

  it('closes on Escape', async () => {
    renderDrawer(true);

    await userEvent.click(await screen.findByRole('button', { name: 'Open navigation' }));
    await screen.findByRole('dialog', { name: 'Pages' });
    await userEvent.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});
