// The applications module's public interface (ADR-0023): server.ts imports from here, never from
// the files behind it. Owns job applications: their endpoints and their table.
export { AgendaLive } from './agenda.js';

export { applicationPagePath } from './page-path.js';

export {
  savedApplication,
  savedApplications,
  type SavedApplication,
  type SavedApplicationWithJob,
} from './connector-reads.js';

export { forkToSuggest, forkToTailor, type ForkToSuggest } from './fork-access.js';

export { ApplicationsLive } from './handlers.js';

export {
  JobDescriptionAlreadySaved,
  JobDescriptionChanged,
  saveJobDescriptionByClaude,
} from './job-description.js';

export { applications, applicationStatus } from './schema.js';
