import type { Theme } from '../design-system';

// The shell's English catalog, the `shell` namespace (ADR-0100, ADR-0102): the words of the layout
// around every page. Its Fantasy variant, `en.fantasy.ts`, overrides only the keys whose text names
// Agenda, Application, Round or Prep.
export const en = {
  appName: 'Roundtable',
  newApplication: 'New application',
  // The navigation's accessible name.
  pages: 'Pages',
  openNavigation: 'Open navigation',
  // The account button's name holds the name it shows (WCAG 2.5.3, Label in Name).
  account: 'Account, {{name}}',
  appearance: 'Appearance',
  reportProblem: 'Report a problem',
  signOut: 'Sign out',
  // The button that closes a snackbar (the design system's SnackbarProvider).
  dismiss: 'Dismiss',
  nav: {
    agenda: 'Agenda',
    applications: 'Applications',
    personas: 'Personas',
  },
  mode: {
    system: 'System',
    light: 'Light',
    dark: 'Dark',
  },
  // The account menu's Theme choice: its group's name, and each Theme's.
  themeChoice: 'Theme',
  theme: {
    fantasy: 'Fantasy',
    corporate: 'Corporate',
  } satisfies Record<Theme, string>,
  notFoundPage: {
    title: 'Page not found',
    description: 'There’s no page at this address.',
    backToAgenda: 'Back to the agenda',
  },
};
