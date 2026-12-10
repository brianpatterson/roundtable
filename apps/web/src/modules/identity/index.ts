// The identity module's public interface (ADR-0023): the shell imports from here, never from the
// files behind it. Sign-in, sign-up, password reset, and the session gate around the app, which
// also owns session expiry: the shell reports every Unauthorized answer through `sessionEnded`.
export { AuthGate, type SignedIn } from './AuthGate';

export { sessionEnded } from './session-ended';

// The account's Theme: the shell's account menu sets it, and applies it from the session.
export { useSetTheme } from './set-theme';

// Its words, which the shell assembles with every other module's (ADR-0102).
export { en } from './en';

// SPIKE (connector): the OAuth login and consent page.
export { ConnectPage } from './ConnectPage';
