import { useEffect, useRef, useState, type RefObject } from 'react';

/** What can take focus from the keyboard: the elements Tab stops at. */
const CONTROLS = 'a[href], button, input, select, textarea, [tabindex]';

const isControl = (element: HTMLElement) =>
  element.tabIndex >= 0 &&
  !element.matches(':disabled') &&
  element.closest('[hidden], [aria-hidden="true"]') === null;

/**
 * The first control after `element` in `container`, in document order, outside `element` itself:
 * where focus goes when `element` and what's in it are taken away. Null when there's none.
 */
export function controlAfter(element: Element, container: Element): HTMLElement | null {
  for (const candidate of container.querySelectorAll<HTMLElement>(CONTROLS)) {
    const follows =
      (element.compareDocumentPosition(candidate) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 &&
      !element.contains(candidate);

    if (follows && isControl(candidate)) return candidate;
  }

  return null;
}

/** A control that had focus and may go, and where focus goes if it does. */
interface Move {
  readonly from: Element;
  readonly to: HTMLElement | null;
}

/**
 * Keeps focus on the page when the control that has it goes (a Hide button once its Skill is
 * hidden, a retired Archetype's box once it's unticked). Call `watch(row)` before the change, with
 * what goes with the control (its row), and `settle()` once the change is answered. When the
 * control that had focus is then gone, focus moves to the control that followed the row, or to
 * `heading` when that one's gone too or there was none. It stops watching once focus is elsewhere.
 */
export function useFocusThatStays(
  container: RefObject<HTMLElement | null>,
  heading: RefObject<HTMLElement | null>,
) {
  const watched = useRef<Move>(undefined);
  const settling = useRef<Move>(undefined);
  // Counts the settles, so each one renders and the check below runs at least once after it.
  const [, setSettles] = useState(0);

  // After every render while settling: the answer may show a render or two after it's settled.
  useEffect(() => {
    const move = settling.current;

    if (!move) return;

    if (move.from.isConnected) {
      // Still there: it stops watching once focus has moved on by itself.
      if (document.activeElement !== move.from) settling.current = undefined;

      return;
    }

    settling.current = undefined;

    const target = move.to?.isConnected ? move.to : heading.current;

    // Stryker disable next-line OptionalChaining: the heading always renders, so the ref is set when the effect runs
    target?.focus();
  });

  return {
    /** Before a change that may take away the control with focus, inside `row`. */
    watch: (row: Element | null) => {
      const from = document.activeElement;
      const within = container.current;

      watched.current =
        from && within?.contains(from)
          ? { from, to: controlAfter(row ?? from, within) }
          : undefined;
    },
    /** Once the change is answered: moves focus when what had it is gone. */
    settle: () => {
      settling.current = watched.current;
      setSettles((settles) => settles + 1);
    },
  };
}
