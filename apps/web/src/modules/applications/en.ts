import type { ApplicationStatus, InterviewType } from '@roundtable/contract';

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
  common: {
    loading: 'Loading…',
    cancel: 'Cancel',
    discard: 'Discard',
    notScheduledYet: 'Not scheduled yet',
    backToApplications: 'Back to my applications',
    backTo: 'Back to {{name}}',
    company: 'Company',
    jobTitle: 'Job title',
    status: 'Status',
    applied: 'Applied',
    persona: 'Persona',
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
  },
  // The Persona picker's options (`persona.ts`).
  persona: {
    none: 'None',
    archived: '{{name}} (archived)',
  },
  // A Fork's names (`documents.ts`).
  documents: {
    forkName: '{{kind}}, tailored from v{{number}}',
    forkComparisonTitle: '{{kind}} v{{number}} → tailored',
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
    empty: 'No applications yet. Add your first one above.',
    lastUpdated: 'Last updated',
    statusFor: 'Status for {{company}}',
    delete: 'Delete',
    deleteTitle: 'Delete application?',
    deleteDescription: '{{company}} – {{jobTitle}} will be deleted. You can’t undo this.',
  },
  newApplicationForm: {
    jobLink: 'Job description link',
    optional: 'Optional',
    addAsApplied: 'Add as applied',
    saveForLater: 'Save for later',
  },
  applicationPage: {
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
  },
  discardForkDialog: {
    title: 'Discard the tailored {{document}}?',
    description: "This deletes this application's copy. Your Persona's {{document}} is unchanged.",
  },
  useLoadedFork: {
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
  forkComparisonPage: {
    tailored: 'Tailored',
    removed: 'Removed:',
    added: 'Added:',
    noDifferences: 'No differences',
  },
};
