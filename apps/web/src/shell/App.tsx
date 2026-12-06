import { useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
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
  PageHeaderSlot,
  PageHeaderSlotProvider,
  TopAppBar,
  useExpandedLayout,
  useMode,
  useTheme,
  type Mode,
} from '../design-system';
import { useNewApplicationDialog } from '../modules/applications';
import { AuthGate, type SignedIn } from '../modules/identity';
import { ReportProblem, useReportProblem } from '../modules/support';
import styles from './App.module.css';
import './i18n';
import { Routes, type RoutesProps } from './router';

// The shell (ADR-0023): composes the modules and owns the layout around them. Modules never
// import each other or the shell; what one needs from another arrives here as props. `routes`
// renders the pages inside the Frame: the router's, unless a shell test stands a page in.
export function App({ routes: Pages = Routes }: { readonly routes?: ComponentType<RoutesProps> }) {
  return (
    <AuthGate
      signedOut={
        <footer className={styles.footer}>
          <ReportProblem />
        </footer>
      }
    >
      {(account) => (
        // Above the Frame and the page, so a page's header moves between Frames' slots.
        <PageHeaderSlotProvider>
          <Pages frame={(page) => <Frame account={account}>{page}</Frame>} />
        </PageHeaderSlotProvider>
      )}
    </AuthGate>
  );
}

const MODE_ICONS: Record<Mode, ReactNode> = {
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
  const { t } = useTranslation('shell');
  const expanded = useExpandedLayout();
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Widening past the breakpoint (a tablet turned) closes the modal drawer, so narrowing again
  // doesn't bring it back open by itself.
  if (expanded && drawerOpen) setDrawerOpen(false);
  const { mode, setMode } = useMode();
  const { setTheme } = useTheme();

  // The session's Theme applies, and is cached for the next visit's first paint, on sign-in and
  // whenever it changes. Signing out leaves the cache as it is.
  useEffect(() => {
    setTheme(account.theme);
  }, [account.theme, setTheme]);

  const accountButton = useRef<HTMLButtonElement>(null);

  const report = useReportProblem({
    defaultReplyEmail: account.userEmail,
    returnFocusTo: accountButton,
  });

  // Opens from any page; once added, it goes to the new Application's page.
  const newApplication = useNewApplicationDialog();

  return (
    <div className={styles.frame}>
      <TopAppBar
        navigation={
          !expanded && (
            <IconButton label={t('openNavigation')} onClick={() => setDrawerOpen(true)}>
              <MenuIcon size={24} />
            </IconButton>
          )
        }
        title={t('appName')}
        actions={
          <>
            {expanded ? (
              <Button variant="tonal" onClick={newApplication.open}>
                <Plus size={20} aria-hidden="true" />
                {t('newApplication')}
              </Button>
            ) : (
              <IconButton label={t('newApplication')} onClick={newApplication.open}>
                <Plus size={24} />
              </IconButton>
            )}
            <Menu
              trigger={
                <IconButton ref={accountButton} label={t('account')}>
                  <Avatar name={account.userName} />
                </IconButton>
              }
            >
              <MenuHeader>
                <strong className={styles.accountName}>{account.userName}</strong>
                <span>{account.userEmail}</span>
              </MenuHeader>
              <MenuSeparator />
              <MenuRadioGroup label={t('appearance')} value={mode} onValueChange={setMode}>
                <MenuRadioItem value="system" icon={MODE_ICONS.system}>
                  {t('mode.system')}
                </MenuRadioItem>
                <MenuRadioItem value="light" icon={MODE_ICONS.light}>
                  {t('mode.light')}
                </MenuRadioItem>
                <MenuRadioItem value="dark" icon={MODE_ICONS.dark}>
                  {t('mode.dark')}
                </MenuRadioItem>
              </MenuRadioGroup>
              <MenuSeparator />
              <MenuItem icon={<Flag size={20} />} onClick={report.open}>
                {t('reportProblem')}
              </MenuItem>
              <MenuItem icon={<LogOut size={20} />} onClick={account.signOut}>
                {t('signOut')}
              </MenuItem>
            </Menu>
          </>
        }
      />
      <div className={styles.body}>
        {/* Each page is marked (aria-current) only on its own address. */}
        <NavigationDrawer
          label={t('pages')}
          modal={!expanded}
          open={drawerOpen}
          onOpenChange={setDrawerOpen}
        >
          <NavigationItem to="/" icon={<CalendarDays size={24} />} activeOptions={{ exact: true }}>
            {t('nav.agenda')}
          </NavigationItem>
          <NavigationItem
            to="/applications"
            icon={<Briefcase size={24} />}
            activeOptions={{ exact: true }}
          >
            {t('nav.applications')}
          </NavigationItem>
          <NavigationItem to="/personas" icon={<Users size={24} />} activeOptions={{ exact: true }}>
            {t('nav.personas')}
          </NavigationItem>
        </NavigationDrawer>
        <main className={styles.main}>
          <PageHeaderSlot />
          {account.signOutError && <Alert tone="error">{account.signOutError}</Alert>}
          {children}
        </main>
      </div>
      {report.dialog}
      {newApplication.dialog}
    </div>
  );
}
