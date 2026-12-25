import type { ApplicationStatus, InterviewType, Outcome } from '@roundtable/contract';
import type { RatingChoice } from './RoundRating';

// The applications module's English catalog, the `applications` namespace (ADR-0100, ADR-0102): every word the
// module shows, read with `useTranslation('applications')`. Conventions are in CLAUDE.md's rule 12.
export const en = {
  // What an Application's status reads as (`format.ts`).
  applicationStatus: {
    saved: 'Saved',
    applied: 'Applied',
    interviewing: 'Interviewing',
    offer: 'Offer',
    accepted: 'Accepted',
    rejected: 'Rejected',
    withdrawn: 'Withdrawn',
  } satisfies Record<ApplicationStatus, string>,
  // What a Round's interview type reads as (`format.ts`).
  interviewType: {
    recruiter_screen: 'Recruiter screen',
    hiring_manager: 'Hiring manager',
    coding: 'Coding',
    system_design: 'System design',
    behavioral: 'Behavioral',
    take_home: 'Take-home',
    presentation: 'Presentation',
    other: 'Other',
  } satisfies Record<InterviewType, string>,
  // What a Round's Outcome reads as (`RoundOutcome.tsx`).
  outcome: {
    pending: 'Pending',
    passed: 'Passed',
    failed: 'Failed',
    unknown: 'Unknown (never told)',
  } satisfies Record<Outcome, string>,
  common: {
    loading: 'Loading…',
    cancel: 'Cancel',
    save: 'Save',
    delete: 'Delete',
    optional: 'Optional',
    skill: 'Skill',
    discard: 'Discard',
    notScheduledYet: 'Not scheduled yet',
    backToApplications: 'Back to my applications',
    backTo: 'Back to {{name}}',
    company: 'Company',
    jobTitle: 'Job title',
    status: 'Status',
    applied: 'Applied',
    persona: 'Persona',
    jobDescription: 'Job description',
    // Beside the Job description while it's the text the user's Claude saved (ADR-0129).
    savedByClaude: 'Saved by Claude',
  },
  // Labels `format.ts` builds. Dates are the browser's locale's, through `Intl`.
  format: {
    notSent: 'Not sent',
    today: 'Today',
    tomorrow: 'Tomorrow',
    started: 'Started',
    pastDue: 'Past due',
    dueToday: 'Due today',
    dueTomorrow: 'Due tomorrow',
    dueInDays_one: 'Due in {{count}} day',
    dueInDays_other: 'Due in {{count}} days',
    inDays_one: 'in {{count}} day',
    inDays_other: 'in {{count}} days',
    inHoursMinutes: 'in {{hours}} h {{minutes}} min',
    inHours: 'in {{hours}} h',
    inMinutes: 'in {{minutes}} min',
    due: 'Due',
    dueOn: 'Due {{date}}',
    // A Round's name: its type and which of that type it is, `Coding 2`.
    roundName: '{{type}} {{number}}',
  },
  // The Persona picker's options (`persona.ts`).
  persona: {
    none: 'None',
    archived: '{{name}} (archived)',
  },
  agendaPage: {
    title: 'Agenda',
    empty:
      'Nothing coming up. Rounds you add to an application show here. <applications>Go to my applications</applications>',
    application: '{{company}} – {{jobTitle}}',
    // `check` is a mark screen readers skip: the words say it already.
    prepDone: '<check>✓ </check>Prep done',
    prepProgress: 'Prep {{done}} of {{total}} done',
  },
  applicationsTable: {
    empty: 'No applications yet. Add your first one with New application.',
    lastUpdated: 'Last updated',
    statusFor: 'Status for {{company}}',
    deleteTitle: 'Delete application?',
    deleteDescription: '{{company}} – {{jobTitle}} will be deleted. You can’t undo this.',
  },
  applicationsPage: {
    title: 'Applications',
    newApplication: 'New application',
  },
  newApplicationDialog: {
    title: 'New application',
    jobLink: 'Job description link',
    start: 'Start application',
  },
  applicationPage: {
    // The heading while the Application loads or fails, before its company is known.
    kind: 'Application',
    notFound: 'Application not found',
    notFoundDescription: 'It may have been deleted, or the link may be wrong.',
    jobLink: 'Job link',
    personaCleared: 'Persona cleared.',
    personaSet: 'Persona set to {{name}}.',
    noPersonas: 'None. <personas>Add a persona</personas>',
  },
  applicationDocuments: {
    willSend: 'Will send',
    sentDocuments: 'Sent documents',
    loadFailed: "Couldn't load this application's documents. {{error}}",
    pickPersona: 'Pick a Persona to send documents.',
    notWritten: 'No {{document}} written.',
    write: 'Write the {{document}}',
    discardTailored: 'Discard tailored {{document}}',
    // A Persona's draft an Application will send: `draft` links to it.
    draft: "{{kind}}: <draft>{{persona}}'s current draft</draft>, sent as v{{number}}",
    draftUnchanged:
      "{{kind}}: <draft>{{persona}}'s current draft</draft>, sent as v{{number}}, unchanged",
    // The same, when the Persona isn't in the user's list.
    draftOfUnknown: "{{kind}}: <draft>the Persona's current draft</draft>, sent as v{{number}}",
    draftOfUnknownUnchanged:
      "{{kind}}: <draft>the Persona's current draft</draft>, sent as v{{number}}, unchanged",
    tailor: 'Tailor',
    tailorDocument: 'Tailor {{document}}',
    noneRecorded: 'No documents were recorded when this was sent.',
    // How many Suggestions a Fork has pending, after its link.
    suggestionCount_one: '{{count}} suggestion',
    suggestionCount_other: '{{count}} suggestions',
  },
  jobDescription: {
    none: 'No job description yet.',
    add: 'Add',
    addLabel: 'Add job description',
    edit: 'Edit',
    editLabel: 'Edit job description',
    dialogDescription: 'The posting’s text, kept here once it’s taken down. Clear it to remove it.',
    text: 'Job description',
    limit: 'Up to {{max}} characters.',
    // `count` picks the plural; `length` is the same number formatted for the reader (21,034).
    tooLong_one: 'The job description is {{length}} character; it can be at most {{max}}.',
    tooLong_other: 'The job description is {{length}} characters; it can be at most {{max}}.',
  },
  discardForkDialog: {
    title: 'Discard the tailored {{document}}?',
    description: "This deletes this application's copy. Your Persona's {{document}} is unchanged.",
  },
  useLoadedFork: {
    // The heading while the Fork loads or fails, before its name is known.
    kind: 'Tailored document',
    notFound: 'Tailored document not found',
    notFoundDescription: 'It may have been discarded, or the link may be wrong.',
    backToApplication: 'Back to the application',
  },
  forkPage: {
    heading: '{{fork}} · {{company}}',
    compareWith: 'Compare with v{{number}}',
    // The editor's names for the Fork, on its own and mid-sentence.
    tailored: 'Tailored {{document}}',
    tailoredInSentence: 'tailored {{document}}',
  },
  suggestionsPanel: {
    heading_one: 'Suggestions ({{count}})',
    heading_other: 'Suggestions ({{count}})',
    acceptAll: 'Accept all ({{number}})',
    includeNewClaims: 'Include new claims',
    // A card's labels, shown, so a screen reader (which doesn't announce struck-through or
    // inserted text) says which passage is which.
    replace: 'Replace',
    with: 'With',
    deletesPassage: 'Deletes this passage',
    newClaim: 'New claim',
    // Under a quote saved with no Job description of the user's to check it against (ADR-0129).
    quoteNotChecked: 'Not checked against the posting',
    noLongerFits: 'No longer fits',
    accept: 'Accept',
    dismiss: 'Dismiss',
    // After Accept all: how many it took, then, if it skipped any, how many are left.
    accepted_one: '{{count}} accepted',
    accepted_other: '{{count}} accepted',
    left_one: '{{count}} left for you to review',
    left_other: '{{count}} left for you to review',
    acceptedAndLeft:
      '$t(suggestionsPanel.accepted, {"count": {{accepted}} }), $t(suggestionsPanel.left, {"count": {{left}} })',
    textChanged: 'The text changed elsewhere, so it was reloaded. Look again before you decide.',
    // While there are none: what to ask Claude, then, as a link, where to connect it.
    empty:
      'No suggestions yet. In Claude, ask “Suggest edits to my {{document}} for {{company}}”, and they’ll show here for you to accept or dismiss.',
    // `<connect>` is the link to the account page's Connect Claude section.
    connect: 'Not connected yet? <connect>Connect Claude</connect> from your account page.',
  },
  forkComparisonPage: {
    tailored: 'Tailored',
    removed: 'Removed:',
    added: 'Added:',
    noDifferences: 'No differences',
  },
  rounds: {
    title: 'Rounds',
    loading: 'Loading rounds…',
    empty: 'No rounds yet.',
    editSchedule: 'Edit schedule',
    editScheduleOf: 'Edit schedule of {{name}}',
    deleteRound: 'Delete {{name}}',
    addRoundTitle: 'Add a round',
    interviewType: 'Interview type',
    add: 'Add round',
    added: 'Round added.',
    scheduleTitle: 'Schedule {{name}}',
    scheduleDescription: 'When it happens, when it’s due, or not scheduled yet.',
    deleteTitle: 'Delete round?',
    deleteDescription: '{{name}} will be deleted. You can’t undo this.',
  },
  // A Round's schedule as a form edits it. "Not scheduled yet" is `common`'s.
  schedule: {
    when: 'When',
    atATime: 'At a time',
    dueByADate: 'Due by a date',
    starts: 'Starts',
    duration: 'Duration (minutes)',
    dueDate: 'Due date',
    enterDueDate: 'Enter the date it’s due.',
    enterStart: 'Enter the date and time it starts.',
    durationRange: 'The duration is a whole number of minutes, from {{min}} to {{max}}.',
  },
  roundOutcome: {
    group: '{{name}} outcome',
    label: 'Outcome',
    // An Outcome the API inferred (ADR-0061), so the user can tell it from one they set.
    inferred: '{{outcome}} (inferred)',
  },
  roundRating: {
    group: '{{name}} self-rating',
    notRated: 'Not rated yet',
    rating: 'Self-rating: {{rating}} of 5',
    rate: 'Rate',
    rateName: 'Rate {{name}}',
    editRating: 'Edit rating',
    editRatingOf: 'Edit rating of {{name}}',
    description: 'How it went, from 1 (badly) to 5 (well), and what went wrong.',
    selfRating: 'Self-rating',
    // The Self-rating picker's choices.
    choice: {
      none: 'Not rated',
      '1': '1 – Went badly',
      '2': '2',
      '3': '3',
      '4': '4',
      '5': '5 – Went well',
    } satisfies Record<RatingChoice, string>,
    whatWentWrong: 'What went wrong',
    noteLimit: 'Optional, up to {{max}} characters.',
    noteTooLong_one: 'The note is {{count}} character; it can be at most {{max}}.',
    noteTooLong_other: 'The note is {{count}} characters; it can be at most {{max}}.',
  },
  roundTags: {
    group: '{{name}} tags',
    tags: 'Tags',
    remove: 'Remove {{tag}}',
    tag: 'Tag',
    add: 'Add tag',
    enterTag: 'Enter a tag.',
    tooLong: 'A tag can be at most {{max}} characters.',
  },
  roundPrep: {
    heading: 'Prep',
    progress: '{{done}} of {{total}} done',
    section: '{{name}} prep',
    sectionWithProgress: '{{name}} prep, {{progress}}',
    tasks: 'Prep tasks',
    noNotes: 'No notes yet',
    addNotes: 'Add notes',
    addNotesFor: 'Add notes for {{name}}',
    editNotes: 'Edit notes',
    editNotesFor: 'Edit notes for {{name}}',
    notesTitle: 'Prep notes for {{name}}',
    notesDescription: 'What to prepare, research or remember. Clear them to remove them.',
    notes: 'Prep notes',
    notesLimit: 'Up to {{max}} characters.',
    notesTooLong_one: 'The notes are {{count}} character; they can be at most {{max}}.',
    notesTooLong_other: 'The notes are {{count}} characters; they can be at most {{max}}.',
    addTaskTo: 'Add a prep task to {{name}}',
    task: 'Task',
    addTask: 'Add task',
    full: 'This round has {{max}} prep tasks, the most it can have. Delete one to add another.',
    library: 'Skill library',
  },
  prepTaskItem: {
    edit: 'Edit',
    editTask: 'Edit task {{title}}',
    deleteTask: 'Delete task {{title}}',
    title: 'Edit prep task',
    description: 'What to do, and the Skill it practices.',
    titleLabel: 'Title',
  },
  // The Skill picker's options and the task title rule (`prep.ts`).
  prep: {
    noSkill: 'No skill',
    archived: '{{name}} (archived)',
    otherSkills: 'Other skills',
    enterTask: 'Enter a task.',
    tooLong: 'A task can be at most {{max}} characters.',
  },
};
