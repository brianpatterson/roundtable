import { cleanup } from '@testing-library/react';
import i18next from 'i18next';
import { afterEach } from 'vitest';
// Component tests render the English catalogs, as the app does (ADR-0100), and keep asking for
// the plain words.
import './shell/i18n';

// With no cached Theme, i18next starts in the default Theme's words, Fantasy's: tests start in
// English, as the fake API's account is Corporate.
await i18next.changeLanguage('en');

// Testing Library only cleans up on its own when the test runner exposes a global afterEach.
afterEach(cleanup);

// A test that switches to Fantasy's words can't leave the next one reading them.
afterEach(async () => {
  await i18next.changeLanguage('en');
});

// The router scrolls to the top on every navigation; jsdom has no layout, so nothing to scroll.
window.scrollTo = () => {};
