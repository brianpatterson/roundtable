// The personas module's public interface (ADR-0023): the shell imports from here, never from the
// files behind it. The skill library and Personas (GLOSSARY.md): their pages, the library's dialog, and the hooks other
// modules read Skills, Personas and Versions through rather than asking the API again.
export { DraftComparisonPage, VersionsComparisonPage } from './ComparisonPage';

export { DocumentPage } from './DocumentPage';

// A Document's, a Version's and a Fork's names, in personas' words: other modules never spell them.
export { useDocumentNames } from './documents';

// A Fork's page (applications) edits it as a Document's page edits its draft: the same autosave and
// the same editor.
export { DraftEditor, ReadOnlyDocument } from './DraftEditor';

export {
  useForkDraft,
  useForkSaving,
  useLatestText,
  type LatestText,
  type LatestTextSource,
} from './useDraft';

// A Document as it will be sent, in a dialog: an Application's page previews its resume.
export { DocumentPreviewDialog } from './DocumentPreviewDialog';

// Downloading a Document as Word, as Export does: an Application's Submit step downloads its resume
// so, and takes the writer's loader a test stands in for.
export {
  loadWordWriter,
  useWordDownload,
  type WordDownload,
  type WordWriter,
} from './useWordDownload';

// What the Suggestions panel writes a Fork through (`write`), as an Import writes a draft.
export type { Draft, Written } from './draft';

export { PersonaPage } from './PersonaPage';

export { PersonasPage } from './PersonasPage';

// The skill library in a dialog, opened in place beside a Round's Prep task's Skill picker.
export { useSkillLibraryDialog, type SkillLibraryDialog } from './SkillLibraryDialog';

// The Skills page and a Skill's own page (ADR-0138's tree).
export { SkillPage } from './SkillPage';

export { SkillsPage } from './SkillsPage';

// The Skills and subskills to tick, up to a limit: an Exercise's, and a Round's.
export { SkillPicker, type SkillPickerProps } from './SkillPicker';

export { VersionPage } from './VersionPage';

// The Skill tree, read and named the one way: other modules (Exercises, Personas, Prep) use these
// rather than the API, and call `useRefreshSkills` after any change that touches Skills.
export { findSkill, useSkillLabel, type FoundSkill } from './skillTree';

export { usePersonas, useRefreshSkills, useSkills, useSkillTree, useVersion } from './queries';

// Its words, in English and in Fantasy's labels, which the shell assembles with every other
// module's (ADR-0100, ADR-0102).
export { en } from './en';

export { enFantasy } from './en.fantasy';
