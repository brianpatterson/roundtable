import { useSyncExternalStore } from 'react';

/**
 * Material's "expanded" window class starts at 840px: wide enough for a navigation drawer beside
 * the page. The same width is written where else it's needed: the shell's `CorporateFrame.module.css` and
 * `PageHeader.module.css` (media queries can't read a custom property), and the browser tests'
 * `e2e/support.ts`.
 */
const EXPANDED = '(min-width: 840px)';

// jsdom has no `matchMedia`: component tests get the wide layout, the one with fewer steps.
const hasMatchMedia = () => Boolean(window.matchMedia);

function subscribe(onChange: () => void) {
  if (!hasMatchMedia()) return () => {};

  const query = window.matchMedia(EXPANDED);

  query.addEventListener('change', onChange);

  return () => query.removeEventListener('change', onChange);
}

const isExpanded = () => !hasMatchMedia() || window.matchMedia(EXPANDED).matches;

/**
 * Whether the window is wide enough for the expanded layout (a permanent navigation drawer),
 * kept current as it resizes or a phone turns.
 */
export function useExpandedLayout(): boolean {
  return useSyncExternalStore(subscribe, isExpanded);
}
