import { AuthGate, ConnectPage } from '../modules/identity';
import { useLook } from './look';
import { Routes } from './router';
import { SignedInShell } from './SignedInShell';

// The shell (ADR-0023): composes the modules and owns the layout around them. Modules never
// import each other or the shell; what one needs from another arrives here as props. Signed out,
// identity's pages show in the current Look's signed-out Frame; signed in, the router renders
// every page into its stable host, and the signed-in shell shows it in the session's Look's Frame
// (ADR-0112).
export function App() {
  const { SignedOutFrame } = useLook();

  return (
    <AuthGate frame={(content) => <SignedOutFrame>{content}</SignedOutFrame>}>
      {(account) =>
        // SPIKE (connector): consent shows in the signed-out Frame, outside the router.
        window.location.pathname === '/connect' ? (
          <SignedOutFrame>
            <ConnectPage />
          </SignedOutFrame>
        ) : (
          <Routes shell={(page) => <SignedInShell account={account} page={page} />} />
        )
      }
    </AuthGate>
  );
}
