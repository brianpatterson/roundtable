// The personas module's public interface (ADR-0023): other modules and server.ts import from here,
// never from the files behind it. Owns the skill library, Personas, their Documents and the
// Suggestions on their Forks. Another
// module names Skills with `Skills.resolve`, before its transaction, then `checkNamedSkills` inside
// it (ADR-0138), and checks a Persona id with `Personas.findOwned` (ADR-0044). The App provides
// PersonasLive once, and PersonasServices to the modules that call personas.
import { Layer } from 'effect';
import { Documents } from './documents.js';
import { DocumentsApiLive, PersonasApiLive, SkillsApiLive, VersionsApiLive } from './handlers.js';
import { Personas } from './personas.js';
import { Skills } from './skills.js';
import { Suggestions } from './suggestions.js';

export { Documents, NO_TEXT } from './documents.js';

export { Personas } from './personas.js';

export { checkNamedSkills, type ResolvedSkill } from './skill-tree.js';

export { Skills } from './skills.js';

export {
  CannotReplace,
  JobQuoteNotFound,
  SuggestionDoesNotFit,
  Suggestions,
  TooManySuggestions,
} from './suggestions.js';

/** The Documents service with the Personas it checks ownership through. */
const DocumentsLayer = Documents.layer.pipe(Layer.provide(Personas.layer));

/** The Suggestions service with the Personas it checks a Fork's owner through. */
const SuggestionsLayer = Suggestions.layer.pipe(Layer.provide(Personas.layer));

/**
 * Every service personas offers other modules, for the App to provide to them. A new service
 * joins this list, so server.ts, an Owner path (.github/factory/owner-paths), doesn't change when
 * personas grows.
 */
export const PersonasServices = Layer.mergeAll(
  Skills.layer,
  Personas.layer,
  DocumentsLayer,
  SuggestionsLayer,
);

/**
 * The skill library's, the Personas' and their Documents' endpoints, with the services behind
 * them. The App provides the Database and the Authorization middleware.
 */
export const PersonasLive = Layer.mergeAll(
  SkillsApiLive.pipe(Layer.provide(Skills.layer)),
  PersonasApiLive.pipe(Layer.provide(Personas.layer)),
  DocumentsApiLive.pipe(Layer.provide(DocumentsLayer)),
  VersionsApiLive.pipe(Layer.provide(DocumentsLayer)),
);
