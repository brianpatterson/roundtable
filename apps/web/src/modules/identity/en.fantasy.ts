import type { CatalogVariant } from '../../shared/i18n';
import type { en } from './en';

// The identity catalog in Fantasy's words (ADR-0100): only the text that names an Application,
// which Fantasy calls a Quest (GLOSSARY.md). Every other key reads `en`'s.
export const enFantasy = {
  accountPage: {
    connectClaude: {
      intro:
        'Add Roundtable to Claude as a connector, and Claude can read your saved quests and suggest edits to their documents, which you accept or dismiss here.',
    },
  },
  connectPage: {
    scope: {
      connector:
        'Read your saved quests and their documents, and suggest edits that you accept or dismiss in Roundtable',
    },
  },
} satisfies CatalogVariant<typeof en>;
