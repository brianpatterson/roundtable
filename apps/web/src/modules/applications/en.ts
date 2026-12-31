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
    algorithms: 'Algorithms',
    low_level_design: 'Low-level design',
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
    appliedOn: 'Applied {{date}}',
    openPosting: 'Open job posting',
    // The status menu, in the page's actions.
    changeStatus: 'Status: {{status}}',
    // More: the Application's other fields, closed by default.
    more: 'More',
    noJobLink: 'None',
    addJobLink: 'Add',
    addJobLinkLabel: 'Add job link',
    editJobLink: 'Edit',
    editJobLinkLabel: 'Edit job link',
  },
  // The dialog that adds, changes or clears the job link (`JobLinkDialog.tsx`).
  jobLinkDialog: {
    title: 'Job link',
    description: 'The posting’s web address. Clear it to remove it.',
    url: 'Job link',
    invalid: 'Enter a web address that starts with http:// or https://.',
  },
  // The Next step (`NextStep.tsx`): what to do now, and the quieter actions beside it.
  nextStep: {
    heading: 'Next step',
    pickPersona: 'Pick the persona you’re applying as.',
    noActivePersona: 'Add a persona to apply as: its resume is what you send.',
    addPersona: 'Add a persona',
    writeResume: 'Your persona has no resume yet.',
    writeResumeAction: 'Write your resume',
    submit: 'Ready to send. Once you have, say so here.',
    // Submit's download: with a job link, it opens the posting too.
    downloadAndOpen: 'Download resume and open posting',
    download: 'Download resume',
    resumeFailed: 'Couldn’t load your resume to download it. {{error}}',
    paperSizeFailed: 'Couldn’t load your paper size, so the download is Letter. {{error}}',
    submitAction: 'I applied',
    connectClaude: 'Connect Claude, and it can tailor your resume to this job.',
    connectClaudeAction: 'Connect Claude',
    addJobLink: 'Add the job’s link, so Claude can read the posting.',
    addJobLinkAction: 'Add the job link',
    tailor: 'Tailor your resume to this job before you send it.',
    tailorAction: 'Tailor with Claude',
    // Once Tailor with Claude was clicked: the same chat in a browser, and the prompt to paste.
    useBrowser: 'Use Claude in the browser',
    copyPrompt: 'Copy prompt',
    promptCopied: 'Prompt copied.',
    copyPromptFailed: 'Couldn’t copy the prompt. Use Claude in the browser instead.',
    // Shown in the step while the page asks for the Suggestions Claude makes.
    waiting: 'Waiting for suggestions from Claude',
    rate: 'How did {{name}} go?',
    rateAction: 'Rate',
    rateLabel: 'Rate {{name}}',
    upcoming: 'Next: {{name}}, {{when}}',
    upcomingWithProgress: 'Next: {{name}}, {{when}} · Prep {{done}} of {{total}} done',
    goToPrep: 'Go to its prep',
    prepare: '{{name}}: {{when}}',
    prepareAction: 'Prepare',
    prepareLabel: 'Prepare for {{name}}',
    addRound: 'Add a round when you hear back.',
    addRoundAction: 'Add round',
    offer: 'You have an offer.',
    offerAction: 'Accept',
    // The quieter actions.
    askClaudeAgain: 'Ask Claude again',
    tailorWithClaude: 'Tailor with Claude',
    pasteDescription: 'Paste the description',
    tailorYourself: 'Tailor it yourself',
    submitWithoutTailoring: 'Submit without tailoring',
    alreadyApplied: 'I already applied',
    gotOffer: 'I got an offer',
    rejected: 'I was rejected',
    decline: 'Decline',
  },
  // What Tailor with Claude fills a new chat with (`tailor-with-claude.ts`). The same under every
  // Theme: Claude reads it, and the Connector's words are Roundtable's.
  tailorWithClaude: {
    prompt:
      'Use Roundtable to suggest edits to my resume for {{jobTitle}} at {{company}}. (Application {{id}})',
  },
  // "I already applied": the day it was sent (`AlreadyAppliedDialog.tsx`).
  alreadyAppliedDialog: {
    title: 'When did you apply?',
    description: 'The day you sent it, today at the latest.',
    date: 'Applied on',
    enterDate: 'Enter the day you applied.',
    tooEarly: 'Enter a day from {{date}} on.',
    tooLate: 'Enter a day no later than today.',
    save: 'Save',
  },
  // The confirm before a send while Suggestions wait (`UnreviewedSuggestions.tsx`).
  unreviewedSuggestions: {
    apply_one: '{{count}} suggestion hasn’t been reviewed. Apply anyway?',
    apply_other: '{{count}} suggestions haven’t been reviewed. Apply anyway?',
    applyUnknown: 'Suggestions may be waiting for review. Apply anyway?',
    change_one: '{{count}} suggestion hasn’t been reviewed. Change status anyway?',
    change_other: '{{count}} suggestions haven’t been reviewed. Change status anyway?',
    changeUnknown: 'Suggestions may be waiting for review. Change status anyway?',
    description: 'Sending the application deletes the suggestions you haven’t reviewed.',
    applyAction: 'Apply',
    changeAction: 'Change status',
    // Inside "I already applied"'s dialog, in place of a second dialog.
    warning_one: '{{count}} suggestion hasn’t been reviewed. Applying deletes it.',
    warning_other: '{{count}} suggestions haven’t been reviewed. Applying deletes them.',
    warningUnknown: 'Suggestions may be waiting for review. Applying deletes them.',
  },
  applicationDocuments: {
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
    // Opens the Document as it will be sent, in a dialog.
    preview: 'Preview {{document}}',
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
    // Where the Suggestions panel was: a link to the application's page, where they're decided.
    toReview_one: '{{count}} suggestion to review',
    toReview_other: '{{count}} suggestions to review',
  },
  suggestionsPanel: {
    heading_one: 'Suggestions ({{count}})',
    heading_other: 'Suggestions ({{count}})',
    // Below the Next step, for a Document the step isn't about: "Cover letter suggestions (2)".
    namedHeading_one: '{{document}} suggestions ({{count}})',
    namedHeading_other: '{{document}} suggestions ({{count}})',
    loadFailed: "Couldn't load the suggestions. {{error}}",
    acceptAll: 'Accept all ({{number}})',
    includeNewClaims: 'Include new claims',
    // A card's labels, shown, so a screen reader (which doesn't announce struck-through or
    // inserted text) says which passage is which.
    replace: 'Replace',
    with: 'With',
    deletesPassage: 'Deletes this passage',
    newClaim: 'New claim',
    // A Suggestion that took the place of another, and what that one said, behind a button.
    updated: 'Updated',
    showReplaced: 'Show what it replaced',
    replacedPassage: 'It replaced',
    replacedReplacement: 'with',
    replacedDeletion: 'by deleting it',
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
    // A Round's Outcome, Self-rating and Tags: one part of it, which opens and closes.
    result: 'Outcome, rating and tags',
    // What a closed Round says of its Outcome and its Prep.
    outcome: 'Outcome: {{outcome}}',
    prepProgress: 'Prep {{done}} of {{total}} done',
    editRound: 'Edit round',
    editRoundOf: 'Edit round {{name}}',
    deleteRound: 'Delete {{name}}',
    addRoundTitle: 'Add a round',
    interviewType: 'Interview type',
    add: 'Add round',
    added: 'Round added.',
    editTitle: 'Edit {{name}}',
    deleteTitle: 'Delete round?',
    deleteDescription: '{{name}} will be deleted. You can’t undo this.',
  },
  // The Skills a Round tests: its picker in Add round and Edit round (`round-skills.ts`), and the
  // list an open Round shows (`RoundSkills.tsx`).
  roundSkills: {
    label: 'Skills it tests',
    forType: '{{persona}}: {{type}}',
    personaOthers: '{{persona}}: other skills',
    otherSkills: 'Other skills',
    full: 'A round can test at most {{count}} skills.',
    loading: 'Loading skills…',
    loadFailed: 'Couldn’t load the skills to pick from. {{error}}',
    shown: 'Skills it tests',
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
    // A task's Skill the tree doesn't have, or while the tree loads or has failed.
    unknownSkill: 'Unknown skill',
    otherSkills: 'Other skills',
    enterTask: 'Enter a task.',
    tooLong: 'A task can be at most {{max}} characters.',
  },
};
