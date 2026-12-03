import { useRef, useState, type ReactNode } from 'react';
import {
  Briefcase,
  CalendarDays,
  Flag,
  LogOut,
  Menu as MenuIcon,
  Monitor,
  Moon,
  Plus,
  Sun,
  Users,
} from 'lucide-react';
import {
  Alert,
  Avatar,
  Button,
  IconButton,
  Menu,
  MenuHeader,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  NavigationDrawer,
  NavigationItem,
  TopAppBar,
  useExpandedLayout,
  useTheme,
  type ThemePreference,
} from '../design-system';
import { AuthGate, type SignedIn } from '../modules/identity';
import { ReportProblem, useReportProblem } from '../modules/support';
import { useTranslation } from '../shared/i18n';
import { useNavigate } from '../shared/navigate';
import styles from './App.module.css';
import { Routes } from './router';

// The shell (ADR-0023): composes the modules and owns the layout around them. Modules never
// import each other or the shell; what one needs from another arrives here as props.
export function App() {
  return (
    <AuthGate
      signedOut={
        <footer className={styles.footer}>
          <ReportProblem />
        </footer>
      }
    >
      {(account) => <Routes frame={(page) => <Frame account={account}>{page}</Frame>} />}
    </AuthGate>
  );
}

const MODE_ICONS: Record<ThemePreference, ReactNode> = {
  system: <Monitor size={20} />,
  light: <Sun size={20} />,
  dark: <Moon size={20} />,
};

/**
 * Every signed-in page's frame: the top app bar, the navigation drawer beside the page (or, on a
 * phone, over it from the menu button), and the page itself. Inside the router, so its links
 * know the current page.
 */
function Frame({ account, children }: { account: SignedIn; children: ReactNode }) {
  const { t } = useTranslation();
  const expanded = useExpandedLayout();
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Widening past the breakpoint (a tablet turned) closes the modal drawer, so narrowing again
  // doesn't bring it back open by itself.
  if (expanded && drawerOpen) setDrawerOpen(false);
  const navigate = useNavigate();
  const { preference, setPreference } = useTheme();
  const accountButton = useRef<HTMLButtonElement>(null);

  const report = useReportProblem({
    defaultReplyEmail: account.userEmail,
    returnFocusTo: accountButton,
  });

  return (
    <div className={styles.frame}>
      <TopAppBar
        navigation={
          !expanded && (
            <IconButton label={t('shell.openNavigation')} onClick={() => setDrawerOpen(true)}>
              <MenuIcon size={24} />
            </IconButton>
          )
        }
        title={t('shell.appName')}
        actions={
          <>
            {/* UX rework step 2 makes this a dialog; until then it opens the page with the form. */}
            {expanded ? (
              <Button variant="tonal" onClick={() => void navigate({ to: '/applications' })}>
                <Plus size={20} aria-hidden="true" />
                {t('shell.newApplication')}
              </Button>
            ) : (
              <IconButton
                label={t('shell.newApplication')}
                onClick={() => void navigate({ to: '/applications' })}
              >
                <Plus size={24} />
              </IconButton>
            )}
            <Menu
              trigger={
                <IconButton ref={accountButton} label={t('shell.account')}>
                  <Avatar name={account.userName} />
                </IconButton>
              }
            >
              <MenuHeader>
                <strong className={styles.accountName}>{account.userName}</strong>
                <span>{account.userEmail}</span>
              </MenuHeader>
              <MenuSeparator />
              <MenuRadioGroup
                label={t('shell.appearance')}
                value={preference}
                onValueChange={setPreference}
              >
                <MenuRadioItem value="system" icon={MODE_ICONS.system}>
                  {t('shell.mode.system')}
                </MenuRadioItem>
                <MenuRadioItem value="light" icon={MODE_ICONS.light}>
                  {t('shell.mode.light')}
                </MenuRadioItem>
                <MenuRadioItem value="dark" icon={MODE_ICONS.dark}>
                  {t('shell.mode.dark')}
                </MenuRadioItem>
              </MenuRadioGroup>
              <MenuSeparator />
              <MenuItem icon={<Flag size={20} />} onClick={report.open}>
                {t('shell.reportProblem')}
              </MenuItem>
              <MenuItem icon={<LogOut size={20} />} onClick={account.signOut}>
                {t('shell.signOut')}
              </MenuItem>
            </Menu>
          </>
        }
      />
      <div className={styles.body}>
        {/* Each page is marked (aria-current) only on its own address. */}
        <NavigationDrawer
          label={t('shell.pages')}
          modal={!expanded}
          open={drawerOpen}
          onOpenChange={setDrawerOpen}
        >
          <NavigationItem to="/" icon={<CalendarDays size={24} />} activeOptions={{ exact: true }}>
            {t('shell.nav.agenda')}
          </NavigationItem>
          <NavigationItem
            to="/applications"
            icon={<Briefcase size={24} />}
            activeOptions={{ exact: true }}
          >
            {t('shell.nav.applications')}
          </NavigationItem>
          <NavigationItem to="/personas" icon={<Users size={24} />} activeOptions={{ exact: true }}>
            {t('shell.nav.personas')}
          </NavigationItem>
        </NavigationDrawer>
        <main className={styles.main}>
          {account.signOutError && <Alert tone="error">{account.signOutError}</Alert>}
          {children}
        </main>
      </div>
      {report.dialog}
    </div>
  );
}
