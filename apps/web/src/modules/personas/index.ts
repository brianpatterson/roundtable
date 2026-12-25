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

// The skill library in a dialog, opened in place wherever a Skill is picked (a Round's prep too).
export { useSkillLibraryDialog, type SkillLibraryDialog } from './SkillLibraryDialog';

export { VersionPage } from './VersionPage';

export { usePersonas, useSkills, useVersion } from './queries';

// Its words, in English and in Fantasy's labels, which the shell assembles with every other
// module's (ADR-0100, ADR-0102).
export { en } from './en';

export { enFantasy } from './en.fantasy';
