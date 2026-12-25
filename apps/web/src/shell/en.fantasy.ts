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
        'When you connect an app such as Claude, it can read your saved quests and their documents and suggest edits, which you accept or dismiss in Roundtable. To suggest edits, it may first copy a persona’s document into the quest, as tailoring does. It can also save a quest’s job description when you haven’t. It can’t change a description that’s already there, your documents or a quest’s status. What it reads is then handled under that app’s own terms and your settings there.',
      records:
        'The app may also replace a suggestion you haven’t decided with a new one on the same passage; it can’t remove one without a replacement. Roundtable keeps a record of every suggestion, whether you accept it, dismiss it, the app replaces it or it’s deleted unanswered, without its text, to learn how well suggestions work. Records stay after a quest is deleted, until your account is deleted or you have more than 20,000, when the oldest go first.',
    },
  },
  notFoundPage: {
    backToAgenda: 'Back to the Adventure Log',
  },
} satisfies CatalogVariant<typeof en>;
