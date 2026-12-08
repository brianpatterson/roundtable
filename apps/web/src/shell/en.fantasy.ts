import type { CatalogVariant } from '../shared/i18n';
import type { en } from './en';

// The shell's catalog in Fantasy's words (ADR-0100): only the text that names the Agenda or an
// Application, which Fantasy calls the Adventure Log and a Quest (GLOSSARY.md). Every other key
// reads `en`'s.
export const enFantasy = {
  newApplication: 'New quest',
  nav: {
    agenda: 'Adventure Log',
    applications: 'Quests',
  },
  notFoundPage: {
    backToAgenda: 'Back to the Adventure Log',
  },
} satisfies CatalogVariant<typeof en>;
