// The personas module's public interface (ADR-0023): the shell imports from here, never from the
// files behind it. The skill library and Personas (GLOSSARY.md): their pages, and the hooks other
// modules read Skills, Personas and Versions through rather than asking the API again.
export { DraftComparisonPage, VersionsComparisonPage } from './ComparisonPage';

export { DocumentPage } from './DocumentPage';

export { documentKindName, versionName, versionTitle } from './documents';

export { PersonaPage } from './PersonaPage';

export { PersonasPage } from './PersonasPage';

export { SkillsPage } from './SkillsPage';

export { VersionPage } from './VersionPage';

export { usePersonas, useSkills, useVersion } from './queries';
