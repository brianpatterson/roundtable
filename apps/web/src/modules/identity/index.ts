// The identity module's public interface (ADR-0023): the shell imports from here, never from the
// files behind it. Sign-in, sign-up, password reset, the Connector's consent page (ADR-0097), and
// the session gate around the app, which also owns session expiry: the shell reports every
// Unauthorized answer through `sessionEnded`.
export { AuthGate, type SignedIn } from './AuthGate';

// The account page, with the apps connected as the Connector (ADR-0097): the shell routes /account.
export { AccountPage } from './AccountPage';

// A link to the account page's Connect Claude section, which applications' Suggestions panel shows,
// and that section's id, for a link or a check of its own.
export { CONNECT_CLAUDE, ConnectClaudeLink } from './connect-claude-link';

// The user's connected apps (ADR-0097): the account page lists them, and another module may ask
// whether Claude is connected.
export { useConnectedApps } from './connected-apps';

export { sessionEnded } from './session-ended';

// The account's Theme: the shell's account menu sets it, and applies it from the session.
export { useSetTheme } from './set-theme';

// The account's preferences (ADR-0126): the account menu reads and sets the Paper size, the paged
// preview and Export read it; Export names its files with the account's name.
export { useAccountName, usePreferences, useSetPaperSize } from './preferences';

// Its words, which the shell assembles with every other module's (ADR-0102).
export { en } from './en';

export { enFantasy } from './en.fantasy';
