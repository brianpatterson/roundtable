import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRouterState } from '@tanstack/react-router';
import { Menu as MenuIcon } from 'lucide-react';
import {
  Avatar,
  Button,
  Fab,
  IconButton,
  Menu,
  NavigationDrawer,
  NavigationItem,
  PageHeaderSlot,
  Roundel,
  Scene,
  Surface,
  useExpandedLayout,
} from '../../design-system';
import { sceneFor } from '../scenes';
import styles from './FantasyFrame.module.css';
import type { FrameProps } from './types';

/**
 * Fantasy's Frame, At the Table (the step 5 looks): the route's Scene fills the window and the UI
 * floats over it in frosted panels. The brand and the account across the top, the navigation in a
 * side panel (on a phone, a sheet from the menu button), the page in the largest panel with its
 * title plaque, and New application as a seal on a dock at the bottom center. Its DOM order is its
 * focus order: the header, the navigation, the page, the dock. Inside the router, so it knows the
 * route's Scene.
 */
export function FantasyFrame({ navigation, account, newApplication, page }: FrameProps) {
  const { t } = useTranslation('shell');
  const expanded = useExpandedLayout();
  const [sheetOpen, setSheetOpen] = useState(false);
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const scene = sceneFor(pathname);
  const NewApplicationIcon = newApplication.icon;

  // Widening past the breakpoint closes the sheet, so narrowing again doesn't bring it back open.
  if (expanded && sheetOpen) setSheetOpen(false);

  const items = navigation.map(({ to, label, icon: Icon, exact }) => (
    <NavigationItem key={to} to={to} icon={<Icon size={20} />} activeOptions={{ exact }}>
      {label}
    </NavigationItem>
  ));

  return (
    <div className={styles.frame}>
      <Scene name={scene.name} zoom={scene.zoom} />
      <header className={styles.top}>
        {!expanded && (
          <div className={styles.chip}>
            <Surface level="page" fill="surface-container">
              <IconButton label={t('openNavigation')} onClick={() => setSheetOpen(true)}>
                <MenuIcon size={24} />
              </IconButton>
            </Surface>
          </div>
        )}
        <div className={styles.brand}>
          <Roundel />
          {/* On a phone the roundel stands for it; the page's h1 stays for screen readers. */}
          <h1 className={expanded ? styles.wordmark : styles.visuallyHidden}>{t('appName')}</h1>
        </div>
        {/* On a small page Surface of its own: the avatar and the name, or on a phone the avatar. */}
        <div className={`${styles.chip} ${styles.account}`}>
          <Surface level="page" fill="surface-container">
            <Menu
              trigger={
                expanded ? (
                  <Button variant="text" ref={account.button.ref} aria-label={account.button.label}>
                    <Avatar name={account.name} />
                    {account.name}
                  </Button>
                ) : (
                  <IconButton {...account.button}>
                    <Avatar name={account.name} />
                  </IconButton>
                )
              }
            >
              {account.menu}
            </Menu>
          </Surface>
        </div>
      </header>
      {expanded ? (
        <div className={styles.side}>
          <Surface level="page" fill="surface-container">
            <NavigationDrawer
              label={t('pages')}
              modal={false}
              inPanel
              open={false}
              onOpenChange={setSheetOpen}
            >
              {items}
            </NavigationDrawer>
          </Surface>
        </div>
      ) : (
        <NavigationDrawer label={t('pages')} modal open={sheetOpen} onOpenChange={setSheetOpen}>
          {items}
        </NavigationDrawer>
      )}
      <main className={styles.main}>
        <Surface level="page">
          <div className={styles.scroller}>
            <div className={styles.plaque}>
              <PageHeaderSlot />
            </div>
            {page}
          </div>
        </Surface>
      </main>
      <footer className={styles.dock}>
        <Surface level="page" fill="surface-container">
          <Fab {...newApplication.button} label={newApplication.label}>
            <NewApplicationIcon size={24} />
          </Fab>
        </Surface>
      </footer>
    </div>
  );
}
