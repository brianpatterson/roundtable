import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react';
import { createPortal } from 'react-dom';
import styles from './PageHeader.module.css';

export interface PageHeaderProps {
  /** The `h2`'s id: the page's region labels itself by it (`aria-labelledby`). */
  readonly headingId: string;
  readonly title: ReactNode;
  /** A line under the title. */
  readonly subtitle?: ReactNode;
  /** The page's back link, a bare `Link`: the header wraps it. */
  readonly back?: ReactNode;
  /** The page's own actions, beside the title from the expanded width and under it below. */
  readonly actions?: ReactNode;
  /** Attached to the `h2`, which then takes focus (`tabIndex={-1}`), for focus after navigation. */
  readonly headingRef?: Ref<HTMLHeadingElement>;
}

/** A page header's detached element, and where it goes when no slot is mounted. */
interface Entry {
  readonly element: HTMLElement;
  readonly place: HTMLElement;
}

/**
 * Where the headers go. The last slot mounted takes the last header mounted; any other header is
 * attached nowhere. With no slot mounted, every header goes back in place. It moves the headers'
 * elements itself, so a header is placed in the same commit it mounts in, before the page's effects.
 */
function createSlots() {
  const slots: HTMLElement[] = [];
  const entries: Entry[] = [];

  const arrange = () => {
    const slot = slots.at(-1);
    const top = entries.at(-1);

    for (const entry of entries) {
      const target = slot === undefined ? entry.place : entry === top ? slot : null;

      if (target === null) entry.element.remove();
      else if (entry.element.parentNode !== target) target.append(entry.element);
    }
  };

  /** Adds `item` to `list`, and returns what takes it out again; each rearranges the headers. */
  const add =
    <T,>(list: T[]) =>
    (item: T) => {
      list.push(item);
      arrange();

      return () => {
        list.splice(list.indexOf(item), 1);
        arrange();
      };
    };

  return { addSlot: add(slots), addHeader: add(entries) };
}

type Slots = ReturnType<typeof createSlots>;

const SlotsContext = createContext<Slots | null>(null);

/**
 * Lets a `PageHeaderSlot` take the page's header. The signed-in shell renders it above both the
 * Frame and the page, so the header moves between Frames' slots without remounting.
 */
export function PageHeaderSlotProvider({ children }: { readonly children: ReactNode }) {
  const [slots] = useState(createSlots);

  return <SlotsContext value={slots}>{children}</SlotsContext>;
}

/** Where a Frame puts the page's header (the top of a card, a panel's plaque). */
export function PageHeaderSlot() {
  const slots = useContext(SlotsContext);
  const ref = useRef<HTMLDivElement>(null);

  // Stryker disable ArrayDeclaration: the provider's slots come from its useState and never change, so the effect runs once either way
  useLayoutEffect(() => {
    const slot = ref.current;

    if (slots === null || slot === null) return undefined;

    return slots.addSlot(slot);
  }, [slots]);

  // Stryker restore ArrayDeclaration
  return <div ref={ref} className={styles.slot} />;
}

/**
 * A page's header: its back link, its title (the page's `h2`, in the display role), a subtitle and
 * its actions. `Page` renders it, and modules render a `Page`: it isn't exported. The page says
 * what its title is; the Frame says where it goes, with a `PageHeaderSlot`. Without one, it stays
 * where the page renders it. It is one element that moves between slots and never remounts, so the
 * actions keep their state.
 */
export function PageHeader({
  headingId,
  title,
  subtitle,
  back,
  actions,
  headingRef,
}: PageHeaderProps) {
  const slots = useContext(SlotsContext);
  const place = useRef<HTMLDivElement>(null);

  const [element] = useState(() => {
    const div = document.createElement('div');

    // Stryker disable next-line StringLiteral: the stylesheet defines `.element`, so the fallback is never used
    div.className = styles.element ?? '';

    return div;
  });

  // A layout effect, so the heading is in the document before the page's own effects focus it.
  // Stryker disable ArrayDeclaration: the slots and the element both come from a useState and never change, so the effect runs once either way
  useLayoutEffect(() => {
    const here = place.current;

    if (here === null) return undefined;

    if (slots !== null) {
      const removeHeader = slots.addHeader({ element, place: here });

      return () => {
        removeHeader();
        element.remove();
      };
    }

    here.append(element);

    // Stryker disable next-line ArrowFunction: the element sits in the place, which React removes with the header, so removing it as well changes nothing
    return () => element.remove();
  }, [slots, element]);

  // Stryker restore ArrayDeclaration
  return (
    <>
      <div ref={place} className={styles.place} />
      {createPortal(
        <header className={styles.header}>
          {back !== undefined && <div className={styles.back}>{back}</div>}
          <div className={styles.titles}>
            <h2
              id={headingId}
              ref={headingRef}
              tabIndex={headingRef === undefined ? undefined : -1}
              className={styles.title}
            >
              {title}
            </h2>
            {subtitle !== undefined && <div className={styles.subtitle}>{subtitle}</div>}
          </div>
          {actions !== undefined && <div className={styles.actions}>{actions}</div>}
        </header>,
        element,
      )}
    </>
  );
}
