import type { CatalogVariant } from '../shared/i18n';
import type { en } from './en';

// The shell's catalog in Fantasy's words (ADR-0100): only the text that names the Agenda, an
// Application or a Round, which Fantasy calls the Adventure Log, a Quest and a Trial (GLOSSARY.md). Every other key
// reads `en`'s.
export const enFantasy = {
  newApplication: 'New quest',
  nav: {
    agenda: 'Adventure Log',
    applications: 'Quests',
  },
  privacyPage: {
    keeps: {
      body: 'Your account (your name, your email and, if you set one, your password, stored only as a hash) and what you add: quests, trials, personas and their documents. It’s used only to run Roundtable for you, and it’s never sold.',
    },
    connect: {
      reads:
        'When you connect an app such as Claude, it can read your saved quests and their documents and suggest edits, which you accept or dismiss in Roundtable. It can’t change anything else. What it reads is then handled under that app’s own terms and your settings there.',
    },
  },
  notFoundPage: {
    backToAgenda: 'Back to the Adventure Log',
  },
} satisfies CatalogVariant<typeof en>;
