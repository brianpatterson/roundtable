// The shell's English catalog, the `shell` namespace (ADR-0100, ADR-0102): the words of the layout
// around every page. The Fantasy variant will override only the keys whose text names Agenda,
// Application, Round or Prep.
export const en = {
  appName: 'Roundtable',
  newApplication: 'New application',
  // The navigation's accessible name.
  pages: 'Pages',
  openNavigation: 'Open navigation',
  account: 'Account',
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
  notFoundPage: {
    title: 'Page not found',
    description: 'There’s no page at this address.',
    backToAgenda: 'Back to the agenda',
  },
};
