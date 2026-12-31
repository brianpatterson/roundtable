import type { DocumentKind } from '@roundtable/contract';
import type { SaveStatus } from './draft';
import type { FormatAction } from './formatting';

// The personas module's English catalog, the `personas` namespace (ADR-0100, ADR-0102): every word the
// module shows, read with `useTranslation('personas')`. Conventions are in CLAUDE.md's rule 12.
export const en = {
  // Each kind of Document's name, as the user reads it on its own ("Resume") and mid-sentence
  // ("the resume"). The one place the web app spells them (`documents.ts`).
  documentKind: {
    resume: 'Resume',
    'cover-letter': 'Cover letter',
  } satisfies Record<DocumentKind, string>,
  documentKindInSentence: {
    resume: 'resume',
    'cover-letter': 'cover letter',
  } satisfies Record<DocumentKind, string>,
  // What a Draft's save status reads as (`DraftEditor.tsx`).
  saveStatus: {
    saving: 'Saving…',
    saved: 'Saved',
    failed: 'Not saved',
  } satisfies Record<SaveStatus, string>,
  common: {
    loading: 'Loading…',
    loadingArchetypes: 'Loading archetypes…',
    // The Archetypes a Persona is based on: its page's section and the New persona dialog's group.
    basedOn: 'Based on',
    backToPersonas: 'Back to my personas',
    backTo: 'Back to {{name}}',
    personaElsewhere: 'The link may be wrong, or the persona may belong to another account.',
    archived: 'Archived',
    archivedCount: 'Archived ({{count}})',
    archivedName: 'Archived {{name}}.',
    restoredName: 'Restored {{name}}.',
    rename: 'Rename',
    renameName: 'Rename {{name}}',
    renameSkillDescription: 'The new name shows wherever this skill is named.',
    archive: 'Archive',
    archiveName: 'Archive {{name}}',
    restore: 'Restore',
    restoreName: 'Restore {{name}}',
    // "Same as…" for one Skill or subskill: its button's name and its dialog's title.
    sameAsName: '{{name}}: same as…',
    cancel: 'Cancel',
    close: 'Close',
    save: 'Save',
    // The link to the Skills page (`PersonasPage.tsx`, `PersonaPage.tsx`).
    skills: 'Skills',
    backToSkills: 'Back to my skills',
    name: 'Name',
    skillName: 'Skill name',
    enterPersonaName: 'Enter a persona name.',
    enterSkillName: 'Enter a skill name.',
    // A converter's chunk wouldn't load (a tab open across a deploy): Import and Export.
    loadFailed: "Couldn't load this. Reload the page.",
  },
  // Why a file picked for Import is refused (`import-file.ts`).
  importFile: {
    wrongType: 'Choose a .docx, .md or .txt file.',
    tooBig: 'This file is over 5 MB.',
    unreadable: "Couldn't open this file.",
    empty: 'This file has no text.',
    tooLong: 'This file has more than {{max, number}} characters.',
    notText: "This file isn't a text document.",
  },
  documents: {
    versionName: '{{kind}} v{{number}}',
    versionNameLabelled: '{{kind}} v{{number}} – {{label}}',
    versionTitle: '{{version}} · {{persona}}',
    versionsComparisonTitle: '{{kind}} v{{before}} → v{{after}}',
    draftComparisonTitle: '{{kind}} v{{number}} → draft',
    // A Fork (applications' tailored copy of a Version): its name and its Comparison's title.
    forkName: '{{kind}}, tailored from v{{number}}',
    forkComparisonTitle: '{{kind}} v{{number}} → tailored',
  },
  personasPage: {
    title: 'Personas',
    newPersona: 'New persona',
    empty:
      'No personas yet. A persona is one way you present yourself for a kind of job, such as backend engineer or engineering manager. Give each the skills that kind of job needs, so you know what to practice for the applications you make as it.',
    list: 'Personas',
    skill_one: '{{count}} skill',
    skill_other: '{{count}} skills',
  },
  newPersonaDialog: {
    title: 'New persona',
    name: 'Persona name',
    full_one: "You've reached the limit: at most {{count}} persona, archived ones included.",
    full_other: "You've reached the limit: at most {{count}} personas, archived ones included.",
    add: 'Add persona',
    archetypesFailed:
      "Couldn't load the archetypes. You can still add the persona, and base it on some on its page.",
  },
  personaPage: {
    kind: 'Persona',
    notFound: 'Persona not found',
    archivedNotice:
      "This persona is archived: it can't be picked for an application. Restore it to use it.",
    renamedTo: 'Renamed to {{name}}.',
    renameDescription: 'The new name shows wherever this persona is named.',
    documents: 'Documents',
    skills: 'Skills',
    noSkills: 'Your skill library has no skills to pick from yet.',
    full_one: 'This persona has {{count}} skill, the most it can have. Untick one to pick another.',
    full_other:
      'This persona has {{count}} skills, the most it can have. Untick one to pick another.',
    archivedSkill: '{{name}} (archived)',
    // What it hides and the user's own Skills are worked out from its Archetypes.
    skillsNeedArchetypes:
      'Your skills and what this persona hides show once the archetypes load. Reload the page to try again.',
    // The Skills it inherits from its Archetypes (`PersonaSkills.tsx`), and what it hides.
    inherited: 'From its archetypes',
    subskillsOf: 'Subskills of {{name}}',
    hide: 'Hide',
    hideName: 'Hide {{name}}',
    hidden: 'Hidden',
    hiddenCount: 'Hidden ({{count}})',
    hiddenSubskill: '{{skill}}: {{subskill}}',
    show: 'Show',
    showName: 'Show {{name}}',
    // The notice while names are left to settle, and its button, which opens the matching dialog.
    namesToSettle_one:
      'You have {{count}} skill with the same name as one this persona has. Say whether they’re the same.',
    namesToSettle_other:
      'You have {{count}} skills with the same names as ones this persona has. Say whether they’re the same.',
    settleNames: 'Settle names',
  },
  // Asks whether one of the user's Skills is the same as an inherited one (`MatchNamesDialog.tsx`).
  matchNamesDialog: {
    skillTitle: 'Is your “{{mine}}” the same as “{{inherited}}”?',
    subskillTitle: 'Is your “{{mine}}” under {{skill}} the same as “{{inherited}}”?',
    skillDescription:
      'This persona has the ready-made skill “{{inherited}}”, and you have one by that name. If they’re the same, the persona has it once. If not, give yours a new name.',
    subskillDescription:
      'This persona has the ready-made subskill “{{inherited}}”, and you have one by that name. If they’re the same, the persona has it once. If not, give yours a new name.',
    newName: 'New name for yours',
    rename: 'Rename mine',
    same: 'Same skill',
  },
  // Asks before a change that would make some of the user's own things unavailable.
  losesOwnItemsDialog: {
    title: 'Leave some of your own skills unavailable?',
    description:
      'This change leaves these of your own subskills and exercises unavailable. They’re kept, and come back if you undo it.',
    subskills: 'Subskills',
    exercises: 'Exercises',
    confirm: 'Continue',
  },
  skillLibraryDialog: {
    title: 'Skill library',
    empty:
      'No skills yet. A skill is something you practice for interviews, such as system design or telling a story about a conflict. Add the ones you work on, and your prep tasks can name them.',
    list: 'Skills',
    full_one: 'Your library is full: it holds at most {{count}} skill, archived ones included.',
    full_other: 'Your library is full: it holds at most {{count}} skills, archived ones included.',
    add: 'Add skill',
  },
  // A Skill or subskill named wherever it shows (`skillTree.ts`'s `useSkillLabel`).
  skillLabel: {
    skill: '{{name}}',
    subskill: '{{skill}}: {{subskill}}',
    archived: '{{name}} (archived)',
    unavailable: '{{name}} (not available)',
  },
  skillsPage: {
    title: 'Skills',
    newSkill: 'New skill',
    empty:
      'No skills yet. A skill is something you practice for interviews, such as system design or telling a story about a conflict. Add the ones you work on, and your prep tasks can name them.',
    list: 'Skills',
    subskill_one: '{{count}} subskill',
    subskill_other: '{{count}} subskills',
  },
  newSkillDialog: {
    title: 'New skill',
    subskillTitle: 'New subskill of {{name}}',
    subskillName: 'Subskill name',
    full_one:
      "You've reached the limit: at most {{count}} skill and subskill together, archived ones included.",
    full_other:
      "You've reached the limit: at most {{count}} skills and subskills together, archived ones included.",
    add: 'Add skill',
    addSubskill: 'Add subskill',
    added: 'Added {{name}}.',
  },
  skillPage: {
    kind: 'Skill',
    notFound: 'Skill not found',
    elsewhere: 'The link may be wrong, or the skill may belong to another account.',
    archivedNotice: 'You archived this skill, so nothing new can name it. Restore it to use it.',
    unavailableNotice: 'None of your personas has this skill now.',
    // A Skill of the user's that stands for the inherited one this page shows (ADR-0138).
    sameAsSkill: 'Same as your skill “{{name}}”',
    sameAsSubskill: 'Same as your subskill “{{name}}”',
    matchedUnavailable:
      'You matched this to a ready-made skill that none of your personas has now.',
    undo: 'Undo',
    undoName: 'Undo the match of {{name}}',
    undone: 'Undid the match of {{name}}.',
    sameAs: 'Same as…',
    subskills: 'Subskills',
    noSubskills: 'No subskills yet.',
    addSubskill: 'Add subskill',
  },
  // A Skill's Exercises on its page (`SkillExercises.tsx`), with the credits for the ready-made ones.
  skillExercises: {
    title: 'Exercises',
    add: 'Add exercise',
    loading: 'Loading exercises…',
    show: 'Show exercises for',
    allSubskills: 'All subskills',
    none: 'No exercises yet.',
    noneForSubskill: 'No exercises name this subskill.',
    list: 'Exercises',
    // The title, as a link that opens the Exercise in a new tab.
    openInNewTab: '{{title}} (opens in a new tab)',
    subskillsOf: 'Subskills of {{title}}',
    editName: 'Edit {{title}}',
    edit: 'Edit',
    credits: 'Credits',
    credit: '<work>{{name}}</work>, under <license>{{license}}</license>. {{changes}}',
  },
  // Add exercise and Edit (`ExerciseDialog.tsx`).
  exerciseDialog: {
    addTitle: 'Add exercise',
    editTitle: 'Edit {{title}}',
    add: 'Add exercise',
    added: 'Added {{title}}.',
    title: 'Title',
    link: 'Link (optional)',
    note: 'Note (optional)',
    skills: 'Skills',
    otherSkills: 'Other skills',
    enterTitle: 'Enter a title.',
    titleTooLong: 'Use at most {{max, number}} characters.',
    invalidLink: 'Enter a web address that starts with http:// or https://.',
    pickSkill: 'Pick at least one skill or subskill.',
    full_one: 'You can pick at most {{count}}. Untick one to pick another.',
    full_other: 'You can pick at most {{count}}. Untick one to pick another.',
  },
  // The Skills and subskills to pick (`SkillPicker.tsx`).
  skillPicker: {
    loading: 'Loading skills…',
    subskills: 'Subskills',
    subskillsOf: 'Subskills of {{name}}',
    unavailable: 'No longer available',
  },
  // "Same as…" (`SameAsDialog.tsx`): which ready-made Skill one of the user's own stands for.
  sameAsDialog: {
    skillDescription:
      'Pick the ready-made skill that “{{name}}” is the same as. Your personas then have it once, under the ready-made name.',
    subskillDescription:
      'Pick the ready-made subskill that “{{name}}” is the same as. Your personas then have it once, under the ready-made name.',
    skill: 'Ready-made skill',
    subskill: 'Ready-made subskill',
  },
  documentPage: {
    kind: 'Document',
    notFound: 'Document not found',
    heading: '{{kind}} · {{persona}}',
    versions: 'Versions',
    label: 'Label (optional)',
    saveVersion: 'Save version',
    noVersions: 'No versions yet.',
    alreadySaved: 'v{{number}} is already this text',
    savedAs: 'Saved as v{{number}}',
    historyEntry: 'v{{number}} · {{date}}',
    historyEntryLabelled: 'v{{number}} · {{label}} · {{date}}',
    compareWith: 'Compare with v{{number}}',
    import: 'Import',
    // The label of the Version an Import freezes the previous draft as.
    importLabel: 'Before import',
    imported: 'Imported. Your previous draft is saved as {{version}}.',
    importedNothingFrozen: 'Imported.',
    importChangedElsewhere: 'Nothing was imported: this {{name}} changed elsewhere.',
    docxNotice:
      "Headers, footers and text boxes in the file weren't imported. Check that your name and contact details came through.",
    dismiss: 'Dismiss',
  },
  // Export (`ExportMenu.tsx`): its button and its two formats.
  exportMenu: {
    export: 'Export',
    word: 'Word (.docx)',
    markdown: 'Markdown (.md)',
  },
  draftEditor: {
    changedElsewhere:
      "This {{name}} changed in another tab or device, so it isn't saved here. Reload to see the latest: your edit here will be discarded.",
    reload: 'Reload',
    // A paste or a formatting action would pass the most a Document holds (`insert-text.ts`).
    tooLong: 'This would make the text longer than {{max, number}} characters.',
  },
  // The formatting bar above the editor (`DraftEditor.tsx`, `formatting.ts`): each button's name,
  // and its tooltip, with its shortcut where it has one (`⌘B`, `Ctrl+B`).
  formattingBar: {
    label: 'Formatting',
    action: {
      name: 'Name',
      section: 'Section',
      subsection: 'Subsection',
      bold: 'Bold',
      italic: 'Italic',
      bulletedList: 'Bulleted list',
      numberedList: 'Numbered list',
      divider: 'Divider',
    } satisfies Record<FormatAction, string>,
    tooltip: {
      name: 'Name: the largest heading',
      section: 'Section heading',
      subsection: 'Subsection heading',
      bold: 'Bold ({{shortcut}})',
      italic: 'Italic ({{shortcut}})',
      bulletedList: 'Bulleted list',
      numberedList: 'Numbered list',
      divider: 'Divider line',
    } satisfies Record<FormatAction, string>,
  },
  // A Document's text as it prints (`DocumentView.tsx`): the region of a read-only text, or the
  // preview beside an editor and what it says while the text is empty; then the paged preview's
  // sheets, the label under each sheet, and the count of pages under the text when the column is
  // too narrow for sheets.
  documentView: {
    text: 'Text',
    preview: 'Preview',
    // `wide` shows beside the editor, `narrow` below it on a phone.
    placeholder:
      'Nothing here yet. Write in Markdown <wide>on the left</wide><narrow>above</narrow>.',
    pages: 'Pages',
    page: 'Page {{page}} of {{count}}',
    pageCount_one: '{{count}} page',
    pageCount_other: '{{count}} pages',
  },
  // A Document as it will be sent, in a dialog (`DocumentPreviewDialog.tsx`).
  documentPreviewDialog: {
    title: '{{document}}, as it will be sent',
    description: 'Suggestions you haven’t accepted aren’t in it.',
    empty: 'This {{document}} is empty.',
    // Saves the same text as a Word file.
    download: 'Download',
  },
  versionPage: {
    kind: 'Version',
    notFound: 'Version not found',
    elsewhere: 'The link may be wrong, or the version may belong to another account.',
    saved: 'Saved {{date}}',
    copyToDraft: 'Copy to draft',
    copyTitle: 'Copy v{{number}} to the draft?',
    copyDescription: "This replaces the current draft of the {{name}} with this version's text.",
    currentDraft: 'Current draft',
    compareWith: 'Compare with…',
    compare: 'Compare',
  },
  comparisonPage: {
    kind: 'Comparison',
    compared: 'Compared',
    draft: 'Draft',
    removed: 'Removed:',
    added: 'Added:',
    noDifferences: 'No differences',
  },
};
