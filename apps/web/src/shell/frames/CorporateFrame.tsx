import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Menu as MenuIcon } from 'lucide-react';
import {
  Avatar,
  Button,
  IconButton,
  Menu,
  NavigationDrawer,
  NavigationItem,
  PageHeaderSlot,
  Surface,
  TopAppBar,
  useExpandedLayout,
} from '../../design-system';
import styles from './CorporateFrame.module.css';
import type { FrameProps } from './types';

/**
 * Corporate's Frame, Soft cards (the step 5 looks): the top app bar and the navigation drawer on
 * the tinted canvas, with pill navigation beside the page (or, on a phone, over it from the menu
 * button), and the page on a page Surface, its header at the top. Inside the router, so its links
 * know the current page.
 */
export function CorporateFrame({ navigation, account, newApplication, page }: FrameProps) {
  const { t } = useTranslation('shell');
  const expanded = useExpandedLayout();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const NewApplicationIcon = newApplication.icon;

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
              <Button {...newApplication.button} variant="tonal">
                <NewApplicationIcon size={20} aria-hidden="true" />
                {newApplication.label}
              </Button>
            ) : (
              <IconButton {...newApplication.button} label={newApplication.label}>
                <NewApplicationIcon size={24} />
              </IconButton>
            )}
            <Menu
              trigger={
                <IconButton {...account.button}>
                  <Avatar name={account.name} />
                </IconButton>
              }
            >
              {account.menu}
            </Menu>
          </>
        }
      />
      <div className={styles.body}>
        <NavigationDrawer
          label={t('pages')}
          modal={!expanded}
          open={drawerOpen}
          onOpenChange={setDrawerOpen}
        >
          {navigation.map(({ to, label, icon: Icon, exact }) => (
            <NavigationItem key={to} to={to} icon={<Icon size={24} />} activeOptions={{ exact }}>
              {label}
            </NavigationItem>
          ))}
        </NavigationDrawer>
        {/* Capped here: a Surface takes no className, its look is the Theme's. */}
        <main className={styles.main}>
          <Surface level="page">
            <PageHeaderSlot />
            {page}
          </Surface>
        </main>
      </div>
    </div>
  );
}
