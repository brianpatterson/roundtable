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
    backToPersonas: 'Back to my personas',
    backTo: 'Back to {{name}}',
    personaElsewhere: 'The link may be wrong, or the persona may belong to another account.',
    archived: 'Archived',
    archivedCount: 'Archived ({{count}})',
    archivedName: 'Archived {{name}}.',
    restoredName: 'Restored {{name}}.',
    rename: 'Rename',
    renameName: 'Rename {{name}}',
    archive: 'Archive',
    restore: 'Restore',
    cancel: 'Cancel',
    close: 'Close',
    save: 'Save',
    // The button that opens the skill library (`PersonasPage.tsx`, `PersonaPage.tsx`).
    skillLibrary: 'Skill library',
    name: 'Name',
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
  },
  skillLibraryDialog: {
    title: 'Skill library',
    empty:
      'No skills yet. A skill is something you practice for interviews, such as system design or telling a story about a conflict. Add the ones you work on, and your prep tasks can name them.',
    list: 'Skills',
    archiveName: 'Archive {{name}}',
    restoreName: 'Restore {{name}}',
    renameDescription: 'The new name shows wherever this skill is named.',
    name: 'Skill name',
    full_one: 'Your library is full: it holds at most {{count}} skill, archived ones included.',
    full_other: 'Your library is full: it holds at most {{count}} skills, archived ones included.',
    add: 'Add skill',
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
  // Export (`ExportMenu.tsx`): its button, its three formats, and the hint once PDF is chosen.
  exportMenu: {
    export: 'Export',
    pdf: 'PDF',
    word: 'Word (.docx)',
    markdown: 'Markdown (.md)',
    printHint: 'In the print dialog, choose “Save as PDF”.',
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
