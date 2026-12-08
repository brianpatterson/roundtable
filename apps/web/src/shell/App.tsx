import { useLayoutEffect } from 'react';
import i18next from 'i18next';
import { useTheme } from '../design-system';
import { AuthGate } from '../modules/identity';
import { SIGNED_OUT_FRAMES } from './frames';
import { LANGUAGES } from './i18n';
import { Routes } from './router';
import { SignedInShell } from './SignedInShell';

// The shell (ADR-0023): composes the modules and owns the layout around them. Modules never
// import each other or the shell; what one needs from another arrives here as props. Signed out,
// identity's pages show in the current Theme's signed-out Frame; signed in, the router renders
// every page into its stable host, and the signed-in shell shows it in the Theme's Frame (ADR-0112).
export function App() {
  const { theme } = useTheme();
  const SignedOutFrame = SIGNED_OUT_FRAMES[theme];

  // The Theme's words (ADR-0100) change with its Frame, in the same paint: a layout effect, so the
  // components that read them re-render before the browser paints the new Frame.
  useLayoutEffect(() => {
    void i18next.changeLanguage(LANGUAGES[theme]);
  }, [theme]);

  return (
    <AuthGate frame={(content) => <SignedOutFrame>{content}</SignedOutFrame>}>
      {(account) => <Routes shell={(page) => <SignedInShell account={account} page={page} />} />}
    </AuthGate>
  );
}
