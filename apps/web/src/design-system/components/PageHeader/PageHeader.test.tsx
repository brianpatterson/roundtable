import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, useRef, useState, type ReactNode } from 'react';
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

describe('PageHeader: in place', () => {
  it('renders a header with the h2, in place, when no slot is mounted', () => {
    render(
      <Page>
        <PageHeader headingId="x" title="Agenda" />
      </Page>,
    );

    expect(heading().id).toBe('x');
    expect(heading().textContent).toBe('Agenda');
    expect(heading().closest('header')).not.toBeNull();
    expect(page().contains(heading())).toBe(true);
    expect(heading().hasAttribute('tabindex')).toBe(false);
  });

  it('puts its parts in order: the back link, the title, the subtitle, then the actions', () => {
    render(
      <PageHeader
        headingId="x"
        title="Acme"
        back={<a href="/applications">Applications</a>}
        subtitle="Engineer"
        actions={<button>Edit</button>}
      />,
    );

    const back = screen.getByRole('link', { name: 'Applications' });
    const parts = [back, heading('Acme'), screen.getByText('Engineer'), screen.getByRole('button')];

    for (const [index, part] of parts.slice(1).entries()) {
      // SAFETY: `index` is within `parts`, which is one longer than the slice.
      const before = parts[index] as HTMLElement;

      expect(before.compareDocumentPosition(part) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }

    // The caller's bare link is wrapped in an element the header styles.
    expect(back.parentElement?.tagName).toBe('DIV');
    expect(back.parentElement).not.toBe(heading('Acme').parentElement);
    // The title and subtitle share a column; the actions are outside it.
    expect(screen.getByText('Engineer').parentElement).toBe(heading('Acme').parentElement);
    expect(screen.getByRole('button').parentElement).not.toBe(heading('Acme').parentElement);
  });

  it('shows no words of its own', () => {
    render(<PageHeader headingId="x" title="Agenda" />);

    expect(screen.getByRole('banner').textContent).toBe('Agenda');
  });

  it('attaches headingRef to the h2 and makes it focusable', () => {
    let ref: HTMLHeadingElement | null = null;

    render(
      <PageHeader
        headingId="x"
        title="Agenda"
        headingRef={(node) => {
          ref = node;
        }}
      />,
    );

    expect(ref).toBe(heading());
    expect(heading().tabIndex).toBe(-1);
  });
});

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

  it('is in the document, in the slot, when the page focuses its heading on mount', () => {
    function FocusingPage() {
      const ref = useRef<HTMLHeadingElement>(null);

      useEffect(() => ref.current?.focus(), []);

      return (
        <Page>
          <PageHeader headingId="x" title="Agenda" headingRef={ref} />
        </Page>
      );
    }

    render(
      <PageHeaderSlotProvider>
        <Slot />
        <FocusingPage />
      </PageHeaderSlotProvider>,
    );

    expect(document.activeElement).toBe(heading());
    expect(slot().contains(heading())).toBe(true);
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
