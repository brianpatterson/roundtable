import { useTheme } from '../design-system';
import { AuthGate } from '../modules/identity';
import { SIGNED_OUT_FRAMES } from './frames';
import './i18n';
import { Routes } from './router';
import { SignedInShell } from './SignedInShell';

// The shell (ADR-0023): composes the modules and owns the layout around them. Modules never
// import each other or the shell; what one needs from another arrives here as props. Signed out,
// identity's pages show in the current Theme's signed-out Frame; signed in, the router renders
// every page into its stable host, and the signed-in shell shows it in the Theme's Frame (ADR-0112).
export function App() {
  const { theme } = useTheme();
  const SignedOutFrame = SIGNED_OUT_FRAMES[theme];

  return (
    <AuthGate frame={(content) => <SignedOutFrame>{content}</SignedOutFrame>}>
      {(account) => <Routes shell={(page) => <SignedInShell account={account} page={page} />} />}
    </AuthGate>
  );
}
