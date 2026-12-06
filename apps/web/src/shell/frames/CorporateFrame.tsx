import { useState, type ReactNode } from 'react';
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
  Surface,
  TopAppBar,
  useExpandedLayout,
  useMode,
  type Mode,
} from '../../design-system';
import styles from './CorporateFrame.module.css';
import type { FrameProps } from './types';

const MODE_ICONS: Record<Mode, ReactNode> = {
  system: <Monitor size={20} />,
  light: <Sun size={20} />,
  dark: <Moon size={20} />,
};

/**
 * Corporate's Frame, Soft cards (the step 5 looks): the top app bar and the navigation drawer on
 * the tinted canvas, with pill navigation beside the page (or, on a phone, over it from the menu
 * button), and the page on a page Surface, its header at the top. Inside the router, so its links
 * know the current page.
 */
export function CorporateFrame({
  account,
  page,
  onNewApplication,
  onReportProblem,
  accountButtonRef,
  newApplicationButtonRef,
}: FrameProps) {
  const { t } = useTranslation('shell');
  const expanded = useExpandedLayout();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const { mode, setMode } = useMode();

  // Widening past the breakpoint (a tablet turned) closes the modal drawer, so narrowing again
  // doesn't bring it back open by itself.
  if (expanded && drawerOpen) setDrawerOpen(false);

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
              <Button ref={newApplicationButtonRef} variant="tonal" onClick={onNewApplication}>
                <Plus size={20} aria-hidden="true" />
                {t('newApplication')}
              </Button>
            ) : (
              <IconButton
                ref={newApplicationButtonRef}
                label={t('newApplication')}
                onClick={onNewApplication}
              >
                <Plus size={24} />
              </IconButton>
            )}
            <Menu
              trigger={
                <IconButton ref={accountButtonRef} label={t('account')}>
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
              <MenuItem icon={<Flag size={20} />} onClick={onReportProblem}>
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
        {/* Capped here: a Surface takes no className, its look is the Theme's. */}
        <main className={styles.main}>
          <Surface level="page">
            <PageHeaderSlot />
            {account.signOutError && <Alert tone="error">{account.signOutError}</Alert>}
            {page}
          </Surface>
        </main>
      </div>
    </div>
  );
}
