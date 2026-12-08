import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Activity, useState, type ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import pageHeaderCss from './PageHeader.module.css?raw';
import { PageHeader, PageHeaderSlot, PageHeaderSlotProvider } from './PageHeader';

const compact = pageHeaderCss.replaceAll(/\s+/g, ' ');

const heading = (name = 'Agenda') => screen.getByRole('heading', { level: 2, name });

/** The element a test renders as the page, around its header. */
const Page = ({ children }: { children: ReactNode }) => (
  <section aria-label="Page">
    {children}
    <p>Content</p>
  </section>
);

const page = () => screen.getByRole('region', { name: 'Page' });

/** A Frame's slot, wrapped so a test can find it. */
const Slot = ({ label = 'Slot' }: { label?: string }) => (
  <div role="group" aria-label={label}>
    <PageHeaderSlot />
  </div>
);

const slot = (label = 'Slot') => screen.getByRole('group', { name: label });

/** An action with state of its own, to tell a moved header from a remounted one. */
function Counter() {
  const [count, setCount] = useState(0);

  return <button onClick={() => setCount(count + 1)}>{`Clicked ${count}`}</button>;
}

// What `Page` decides (focus on arrival, the header in place inside a page) is tested in
// `Page.test.tsx`, through `Page`. This file holds the slot's own rules, plus what only a bare
// `PageHeader` reaches: rendering outside any provider and leaving out the parts it isn't given.
describe('PageHeader: in a slot', () => {
  it('goes in the slot, and nothing stays in place', () => {
    render(
      <PageHeaderSlotProvider>
        <Slot />
        <Page>
          <PageHeader headingId="x" title="Agenda" />
        </Page>
      </PageHeaderSlotProvider>,
    );

    expect(slot().contains(heading())).toBe(true);
    expect(page().contains(heading())).toBe(false);
    expect(screen.getAllByRole('heading')).toHaveLength(1);
  });

  it('renders in place under a provider with no slot mounted', () => {
    render(
      <PageHeaderSlotProvider>
        <Page>
          <PageHeader headingId="x" title="Agenda" />
        </Page>
      </PageHeaderSlotProvider>,
    );

    expect(page().contains(heading())).toBe(true);
  });

  it('puts the last header mounted in the slot, the other nowhere, and returns it when the last goes', () => {
    function Transition({ second }: { second: boolean }) {
      return (
        <PageHeaderSlotProvider>
          <Slot />
          <Page>
            <PageHeader headingId="a" title="Agenda" />
          </Page>
          {second && (
            <section aria-label="Next">
              <PageHeader headingId="b" title="Applications" />
            </section>
          )}
        </PageHeaderSlotProvider>
      );
    }

    const { rerender } = render(<Transition second />);

    expect(screen.getAllByRole('heading').map((node) => node.textContent)).toEqual([
      'Applications',
    ]);
    expect(slot().contains(heading('Applications'))).toBe(true);
    expect(page().contains(screen.getByText('Content'))).toBe(true);

    rerender(<Transition second={false} />);

    expect(slot().contains(heading())).toBe(true);
    expect(page().contains(heading())).toBe(false);
  });

  it('moves the same element into the next slot when the slot is swapped, keeping its actions', async () => {
    function Frames({ frame }: { frame: 'first' | 'second' }) {
      return (
        <PageHeaderSlotProvider>
          {frame === 'first' ? <Slot label="First" /> : <Slot label="Second" />}
          <Page>
            <PageHeader headingId="x" title="Agenda" actions={<Counter />} />
          </Page>
        </PageHeaderSlotProvider>
      );
    }

    const { rerender } = render(<Frames frame="first" />);

    await userEvent.click(screen.getByRole('button', { name: 'Clicked 0' }));
    const button = screen.getByRole('button', { name: 'Clicked 1' });
    const header = heading().closest('header');

    expect(slot('First').contains(button)).toBe(true);

    rerender(<Frames frame="second" />);

    expect(screen.queryByRole('group', { name: 'First' })).toBeNull();
    expect(slot('Second').contains(button)).toBe(true);
    expect(screen.getByRole('button', { name: 'Clicked 1' })).toBe(button);
    expect(heading().closest('header')).toBe(header);
  });

  it('renders one element in the slot, empty until it holds a header and again once it goes', () => {
    function Frame({ withHeader }: { withHeader: boolean }) {
      return (
        <PageHeaderSlotProvider>
          <Slot />
          <Page>{withHeader && <PageHeader headingId="x" title="Agenda" />}</Page>
        </PageHeaderSlotProvider>
      );
    }

    const { rerender } = render(<Frame withHeader={false} />);
    const element = () => slot().children;

    // A Frame hides what it draws around an empty slot with `:has(> :empty)`.
    expect(element()).toHaveLength(1);
    expect(element()[0]?.childNodes).toHaveLength(0);

    rerender(<Frame withHeader />);
    expect(element()[0]?.contains(heading())).toBe(true);

    rerender(<Frame withHeader={false} />);
    expect(element()).toHaveLength(1);
    expect(element()[0]?.childNodes).toHaveLength(0);
  });

  it('goes back in place when the only slot unmounts', () => {
    function Frame({ withSlot }: { withSlot: boolean }) {
      return (
        <PageHeaderSlotProvider>
          {withSlot && <Slot />}
          <Page>
            <PageHeader headingId="x" title="Agenda" />
          </Page>
        </PageHeaderSlotProvider>
      );
    }

    const { rerender } = render(<Frame withSlot />);

    rerender(<Frame withSlot={false} />);

    expect(page().contains(heading())).toBe(true);
  });

  it('leaves nothing behind when it unmounts', () => {
    function Shell({ withHeader }: { withHeader: boolean }) {
      return (
        <PageHeaderSlotProvider>
          <Slot />
          {withHeader && <PageHeader headingId="x" title="Agenda" />}
        </PageHeaderSlotProvider>
      );
    }

    const { rerender } = render(<Shell withHeader />);

    rerender(<Shell withHeader={false} />);

    expect(screen.queryByRole('heading')).toBeNull();
    expect(slot().textContent).toBe('');
    // The PageHeaderSlot holds no element either: the header's detached wrapper is gone too.
    expect(slot().firstElementChild?.childElementCount).toBe(0);
  });
});

describe('PageHeader: without a slot', () => {
  it('renders a slot outside any provider, which takes no header', () => {
    render(
      <>
        <Slot />
        <Page>
          <PageHeader headingId="x" title="Agenda" />
        </Page>
      </>,
    );

    expect(page().contains(heading())).toBe(true);
    expect(slot().contains(heading())).toBe(false);
  });

  it('keeps focus in a header in place when another header mounts', async () => {
    function Pages({ second }: { second: boolean }) {
      return (
        <PageHeaderSlotProvider>
          <Page>
            <PageHeader headingId="a" title="Agenda" actions={<Counter />} />
          </Page>
          {second && (
            <section aria-label="Next">
              <PageHeader headingId="b" title="Applications" />
            </section>
          )}
        </PageHeaderSlotProvider>
      );
    }

    const { rerender } = render(<Pages second={false} />);

    await userEvent.click(screen.getByRole('button', { name: 'Clicked 0' }));
    const button = screen.getByRole('button', { name: 'Clicked 1' });

    expect(document.activeElement).toBe(button);

    rerender(<Pages second />);

    expect(page().contains(button)).toBe(true);
    expect(document.activeElement).toBe(button);
  });

  it('takes its header out of the document while hidden by an Activity, and puts it back when shown', () => {
    function Hideable({ visible }: { visible: boolean }) {
      return (
        <Activity mode={visible ? 'visible' : 'hidden'}>
          <Page>
            <PageHeader headingId="x" title="Agenda" />
          </Page>
        </Activity>
      );
    }

    const { rerender } = render(<Hideable visible />);

    expect(page().contains(heading())).toBe(true);

    // A hidden Activity keeps the page's elements but runs the header's cleanup.
    rerender(<Hideable visible={false} />);

    expect(screen.queryByRole('heading', { hidden: true })).toBeNull();

    rerender(<Hideable visible />);

    expect(page().contains(heading())).toBe(true);
  });
});

describe('PageHeader: its parts', () => {
  it('leaves out the parts it isn’t given, so no empty box adds a gap', () => {
    render(<PageHeader headingId="x" title="Agenda" />);

    const header = heading().closest('header');

    // Only the titles' column, holding only the title: no back link, subtitle or actions box.
    expect(header?.childElementCount).toBe(1);
    expect(header?.firstElementChild?.contains(heading())).toBe(true);
    expect(heading().parentElement?.childElementCount).toBe(1);
  });
});

describe('PageHeader: styles', () => {
  it('adds no box of its own around the header, in place or in a slot', () => {
    expect(compact).toMatch(/\.element, \.place, \.slot \{ display: contents; \}/);
  });

  it('sets the title in the display role, wrapping long titles', () => {
    expect(compact).toMatch(
      /\.title \{ (?=[^}]*margin: 0;)(?=[^}]*font: var\(--ds-type-display\);)(?=[^}]*overflow-wrap: anywhere;)/,
    );
  });

  it('stacks the actions under the titles, and beside them from the expanded width', () => {
    expect(compact).toMatch(/\.header \{ (?=[^}]*display: flex;)(?=[^}]*flex-direction: column;)/);
    expect(compact).toMatch(
      /@media \(min-width: 840px\) \{ \.header \{ (?=[^}]*display: grid;)(?=[^}]*grid-template-columns: minmax\(0, 1fr\) auto;)[^}]*\} \.back \{ grid-column: 1 \/ -1; \}/,
    );
  });
});
