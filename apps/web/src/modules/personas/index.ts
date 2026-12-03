// The personas module's public interface (ADR-0023): the shell imports from here, never from the
// files behind it. The skill library and Personas (GLOSSARY.md): their pages, and the hooks other
// modules read Skills, Personas and Versions through rather than asking the API again.
export { DraftComparisonPage, VersionsComparisonPage } from './ComparisonPage';

export { DocumentPage } from './DocumentPage';

// A Document's and a Version's names, in personas' words: other modules never spell them.
export {
  useDocumentKindName,
  useDocumentKindNameInSentence,
  useVersionName,
  useVersionTitle,
} from './documents';

// A Fork's page (applications) edits it as a Document's page edits its draft: the same autosave and
// the same editor.
export { DraftEditor, ReadOnlyDocument } from './DraftEditor';

export { useForkDraft, useForkSaving } from './useDraft';

export { PersonaPage } from './PersonaPage';

export { PersonasPage } from './PersonasPage';

export { SkillsPage } from './SkillsPage';

export { VersionPage } from './VersionPage';

export { usePersonas, useSkills, useVersion } from './queries';

// Its words, which the shell assembles with every other module's (ADR-0102).
export { en } from './en';
