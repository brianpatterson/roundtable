import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';
// Component tests render the English catalogs, as the app does (ADR-0100), and keep asking for
// the plain words.
import './shell/i18n';

// Testing Library only cleans up on its own when the test runner exposes a global afterEach.
afterEach(cleanup);

// The router scrolls to the top on every navigation; jsdom has no layout, so nothing to scroll.
window.scrollTo = () => {};
