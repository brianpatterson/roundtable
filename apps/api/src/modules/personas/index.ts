// The personas module's public interface (ADR-0023): other modules and server.ts import from here,
// never from the files behind it. Owns the skill library, the Archetype files, Exercises, Personas, their
// Documents and the Suggestions on their Forks. Another
// module names Skills with `Skills.resolve`, before its transaction, then `checkNamedSkills` inside
// it (ADR-0138), and checks a Persona id with `Personas.findOwned` (ADR-0044). The App provides
// PersonasLive once, and PersonasServices to the modules that call personas.
import { Layer } from 'effect';
import { Archetypes } from './archetypes.js';
import { ARCHETYPE_FILES } from './archetypes/index.js';
import { Documents } from './documents.js';
import { Exercises } from './exercises.js';
import {
  ArchetypesApiLive,
  DocumentsApiLive,
  ExercisesApiLive,
  PersonasApiLive,
  SkillsApiLive,
  VersionsApiLive,
} from './handlers.js';
import { Personas } from './personas.js';
import { Skills } from './skills.js';
import { Suggestions } from './suggestions.js';

export { Documents, NO_TEXT } from './documents.js';

export { Personas, type OwnedPersona } from './personas.js';

export { checkNamedSkills, type ResolvedSkill } from './skill-tree.js';

export { Skills } from './skills.js';

export {
  CannotReplace,
  JobQuoteNotFound,
  SuggestionDoesNotFit,
  Suggestions,
  TooManySuggestions,
} from './suggestions.js';

/**
 * The Archetype files that ship with the app, which every service reading Skills is given here,
 * not by server.ts (an Owner path), so tests can give them a fixture instead.
 */
const ArchetypesLayer = Archetypes.layer(ARCHETYPE_FILES);

/** The skill library, with the files its tree inherits from. */
const SkillsLayer = Skills.layer.pipe(Layer.provide(ArchetypesLayer));

/** The Exercises, with the files they and the tree are read from. */
const ExercisesLayer = Exercises.layer.pipe(Layer.provide(ArchetypesLayer));

/** The Personas service, with the files they're based on. */
const PersonasLayer = Personas.layer.pipe(Layer.provide(ArchetypesLayer));

/** The Documents service with the Personas it checks ownership through. */
const DocumentsLayer = Documents.layer.pipe(Layer.provide(PersonasLayer));

/** The Suggestions service with the Personas it checks a Fork's owner through. */
const SuggestionsLayer = Suggestions.layer.pipe(Layer.provide(PersonasLayer));

/**
 * Every service personas offers other modules, for the App to provide to them. A new service
 * joins this list, so server.ts, an Owner path (.github/factory/owner-paths), doesn't change when
 * personas grows.
 */
export const PersonasServices = Layer.mergeAll(
  SkillsLayer,
  PersonasLayer,
  DocumentsLayer,
  SuggestionsLayer,
);

/**
 * The skill library's, the Exercises', the Archetypes', the Personas' and their Documents'
 * endpoints, with the services behind them. The App provides the Database and the Authorization
 * middleware.
 */
export const PersonasLive = Layer.mergeAll(
  SkillsApiLive.pipe(Layer.provide(SkillsLayer)),
  ExercisesApiLive.pipe(Layer.provide(ExercisesLayer)),
  ArchetypesApiLive.pipe(Layer.provide(ArchetypesLayer)),
  PersonasApiLive.pipe(Layer.provide(PersonasLayer)),
  DocumentsApiLive.pipe(Layer.provide(DocumentsLayer)),
  VersionsApiLive.pipe(Layer.provide(DocumentsLayer)),
);
