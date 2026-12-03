// The English catalog (ADR-0100): every user-facing string, by key. Only the shell's text is
// here so far; UX rework step 3 moves the rest. The Fantasy variant will override only the keys
// whose text names Agenda, Application, Round or Prep.
export const en = {
  shell: {
    appName: 'Roundtable',
    newApplication: 'New application',
    // The navigation's accessible name.
    pages: 'Pages',
    openNavigation: 'Open navigation',
    account: 'Account',
    appearance: 'Appearance',
    reportProblem: 'Report a problem',
    signOut: 'Sign out',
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
  },
};
