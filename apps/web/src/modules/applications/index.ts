// The applications module's public interface (ADR-0023): the shell imports from here, never from
// the files behind it. One root component per page the shell routes to (ADR-0049), so the module
// could become a microfrontend unchanged.
export { AgendaPage } from './AgendaPage';

export { ApplicationsPage } from './ApplicationsPage';

export { ApplicationPage } from './ApplicationPage';

export { ForkComparisonPage } from './ForkComparisonPage';

export { ForkPage } from './ForkPage';

// New application in a dialog, for the shell's top bar (UX rework step 2).
export { useNewApplicationDialog, type NewApplicationDialog } from './NewApplicationDialog';

// Its words, in English and in Fantasy's labels, which the shell assembles with every other
// module's (ADR-0100, ADR-0102).
export { en } from './en';

export { enFantasy } from './en.fantasy';
