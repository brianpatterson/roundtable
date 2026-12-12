import { AuthGate } from '../modules/identity';
import { useLook } from './look';
import { PrivacyPage } from './PrivacyPage';
import { Routes } from './router';
import { SignedInShell } from './SignedInShell';

// The shell (ADR-0023): composes the modules and owns the layout around them. Modules never
// import each other or the shell; what one needs from another arrives here as props. Signed out,
// identity's pages show in the current Look's signed-out Frame; signed in, the router renders
// every page into its stable host, and the signed-in shell shows it in the session's Look's Frame
// (ADR-0112).
export function App() {
  const { SignedOutFrame } = useLook();

  // Public, signed in or not: anyone deciding whether to sign up or connect an app reads it.
  if (window.location.pathname === '/privacy') {
    return (
      <SignedOutFrame>
        <PrivacyPage />
      </SignedOutFrame>
    );
  }

  return (
    <AuthGate frame={(content) => <SignedOutFrame>{content}</SignedOutFrame>}>
      {(account) => <Routes shell={(page) => <SignedInShell account={account} page={page} />} />}
    </AuthGate>
  );
}
