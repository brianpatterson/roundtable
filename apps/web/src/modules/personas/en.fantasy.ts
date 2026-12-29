import type { CatalogVariant } from '../../shared/i18n';
import type { en } from './en';

// The personas catalog in Fantasy's words (ADR-0100): only the text that names an Application or
// Prep, which Fantasy calls a Quest and Training (GLOSSARY.md). Every other key reads `en`'s.
export const enFantasy = {
  personasPage: {
    empty:
      'No personas yet. A persona is one way you present yourself for a kind of job, such as backend engineer or engineering manager. Give each the skills that kind of job needs, so you know what to practice for the quests you make as it.',
  },
  personaPage: {
    archivedNotice:
      "This persona is archived: it can't be picked for a quest. Restore it to use it.",
  },
  skillLibraryDialog: {
    empty:
      'No skills yet. A skill is something you practice for interviews, such as system design or telling a story about a conflict. Add the ones you work on, and your training tasks can name them.',
  },
  skillsPage: {
    empty:
      'No skills yet. A skill is something you practice for interviews, such as system design or telling a story about a conflict. Add the ones you work on, and your training tasks can name them.',
  },
} satisfies CatalogVariant<typeof en>;
