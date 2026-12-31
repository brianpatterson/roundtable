import type { CatalogVariant } from '../../shared/i18n';
import type { en } from './en';

// The applications catalog in Fantasy's words (ADR-0100): only the text that names an Agenda, an
// Application, a Round or Prep, which Fantasy calls the Adventure Log, a Quest, a Trial and
// Training (GLOSSARY.md). Every other key reads `en`'s.
export const enFantasy = {
  common: {
    backToApplications: 'Back to my quests',
  },
  agendaPage: {
    title: 'Adventure Log',
    empty:
      'Nothing coming up. Trials you add to a quest show here. <applications>Go to my quests</applications>',
    prepDone: '<check>✓ </check>Training done',
    prepProgress: 'Training {{done}} of {{total}} done',
  },
  applicationsTable: {
    empty: 'No quests yet. Add your first one with New quest.',
    deleteTitle: 'Delete quest?',
  },
  applicationsPage: {
    title: 'Quests',
    newApplication: 'New quest',
  },
  newApplicationDialog: {
    title: 'New quest',
    start: 'Start quest',
  },
  applicationPage: {
    kind: 'Quest',
    notFound: 'Quest not found',
  },
  applicationDocuments: {
    loadFailed: "Couldn't load this quest's documents. {{error}}",
  },
  nextStep: {
    addRound: 'Add a trial when you hear back.',
    addRoundAction: 'Add trial',
    upcomingWithProgress: 'Next: {{name}}, {{when}} · Training {{done}} of {{total}} done',
    goToPrep: 'Go to its training',
  },
  unreviewedSuggestions: {
    description: 'Sending the quest deletes the suggestions you haven’t reviewed.',
  },
  discardForkDialog: {
    description: "This deletes this quest's copy. Your Persona's {{document}} is unchanged.",
  },
  useLoadedFork: {
    backToApplication: 'Back to the quest',
  },
  rounds: {
    title: 'Trials',
    loading: 'Loading trials…',
    empty: 'No trials yet.',
    prepProgress: 'Training {{done}} of {{total}} done',
    addRoundTitle: 'Add a trial',
    add: 'Add trial',
    added: 'Trial added.',
    editRound: 'Edit trial',
    editRoundOf: 'Edit trial {{name}}',
    deleteTitle: 'Delete trial?',
  },
  roundSkills: {
    full: 'A trial can test at most {{count}} skills.',
  },
  roundPrep: {
    heading: 'Training',
    section: '{{name}} training',
    sectionWithProgress: '{{name}} training, {{progress}}',
    tasks: 'Training tasks',
    notesTitle: 'Training notes for {{name}}',
    notes: 'Training notes',
    addTaskTo: 'Add a training task to {{name}}',
    full: 'This trial has {{max}} training tasks, the most it can have. Delete one to add another.',
  },
  prepTaskItem: {
    title: 'Edit training task',
  },
} satisfies CatalogVariant<typeof en>;
