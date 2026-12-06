import { AuthGate } from '../modules/identity';
import { ReportProblem } from '../modules/support';
import styles from './App.module.css';
import './i18n';
import { Routes } from './router';
import { SignedInShell } from './SignedInShell';

// The shell (ADR-0023): composes the modules and owns the layout around them. Modules never
// import each other or the shell; what one needs from another arrives here as props. Signed in,
// the router renders every page into its stable host, and the signed-in shell shows it in the
// current Theme's Frame (ADR-0112).
export function App() {
  return (
    <AuthGate
      signedOut={
        <footer className={styles.footer}>
          <ReportProblem />
        </footer>
      }
    >
      {(account) => <Routes shell={(page) => <SignedInShell account={account} page={page} />} />}
    </AuthGate>
  );
}
