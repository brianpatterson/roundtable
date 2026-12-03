import type { ReactNode } from 'react';
import styles from './TopAppBar.module.css';

export interface TopAppBarProps {
  /** Before the title: the button that opens a modal `NavigationDrawer`, when there is one. */
  readonly navigation?: ReactNode;
  /** The app's or the page's name, the page's top heading. */
  readonly title: ReactNode;
  /** At the end: buttons, and the account's `Menu`. */
  readonly actions?: ReactNode;
}

/** Material's small top app bar: the page's banner, across the top of every page. */
export function TopAppBar({ navigation, title, actions }: TopAppBarProps) {
  return (
    <header className={styles.bar}>
      {navigation}
      <h1 className={styles.title}>{title}</h1>
      {actions && <div className={styles.actions}>{actions}</div>}
    </header>
  );
}
