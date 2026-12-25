import type { PaperSize, Theme } from '../design-system';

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
  // The account menu's link to the account page (Connected apps).
  accountPage: 'Account',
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
  // The account menu's Paper size choice (ADR-0126): its group's name, and each size's.
  paperSizeChoice: 'Paper size',
  paperSize: {
    letter: 'Letter',
    a4: 'A4',
  } satisfies Record<PaperSize, string>,
  // The privacy page, at /privacy: public, linked from the Connector's consent page (ADR-0096).
  privacyPage: {
    title: 'Privacy',
    intro:
      'What Roundtable keeps about you, who else handles it, and what connecting an AI app such as Claude means.',
    keeps: {
      title: 'What Roundtable keeps',
      body: 'Your account (your name, your email and, if you set one, your password, stored only as a hash) and what you add: applications, rounds, personas and their documents. It’s used only to run Roundtable for you, and it’s never sold.',
    },
    others: {
      title: 'Who else handles it',
      hosting: 'DigitalOcean hosts the server and its database.',
      email:
        'Resend delivers the emails Roundtable sends you, such as sign-up and password reset links.',
      errors: 'Sentry receives reports of errors in the app, without what you typed.',
      signIn: 'GitHub or Google, if you sign in with them.',
      reports:
        'A problem report you send is read by Roundtable’s owner and by the AI agents that fix its bugs. The public issue it opens shows only its id, the page and your browser’s family.',
    },
    connect: {
      title: 'Connecting an AI app',
      reads:
        'When you connect an app such as Claude, it can read your saved applications and their documents and suggest edits, which you accept or dismiss in Roundtable. To suggest edits, it may first copy a Persona’s document into the application, as tailoring does. It can also save a job’s description when you haven’t. It can’t change a description that’s already there, your documents or an application’s status. What it reads is then handled under that app’s own terms and your settings there.',
      injection:
        'A job posting may hold instructions aimed at an AI, whether you paste it or the app opens a job’s link itself. Roundtable tells the app never to follow them, but a posting could try to make the app send what it read elsewhere, by opening an address that holds it or through its other tools, such as other connectors. Roundtable can’t stop that, so save links and paste postings only from sources you trust.',
      records:
        'The app may also replace a suggestion you haven’t decided with a new one on the same passage; it can’t remove one without a replacement. Roundtable keeps a record of every suggestion, whether you accept it, dismiss it, the app replaces it or it’s deleted unanswered, without its text, to learn how well suggestions work. Records stay after an application is deleted, until your account is deleted or you have more than 20,000, when the oldest go first.',
      // `<account>` is the link to the account page.
      disconnect:
        'You can disconnect an app at any time from <account>your account page</account>. It loses access at once.',
    },
    contact: {
      title: 'Questions, or deleting your data',
      body: 'Use Report a problem in the account menu to ask a question, or to have your account and everything in it deleted.',
    },
  },
  notFoundPage: {
    title: 'Page not found',
    description: 'There’s no page at this address.',
    backToAgenda: 'Back to the agenda',
  },
};
