import { Drawer } from '@base-ui/react/drawer';
import { createLink, type LinkComponent } from '@tanstack/react-router';
import type { AnchorHTMLAttributes, MouseEvent, ReactNode } from 'react';
import styles from './NavigationDrawer.module.css';

export interface NavigationDrawerProps {
  /** Names the navigation landmark: "Pages". */
  readonly label: string;
  /**
   * Standard (false): always shown, beside the page, on wide screens. Modal (true): over the
   * page, opened by a button in the top app bar, on phones. `useExpandedLayout` decides.
   */
  readonly modal: boolean;
  /**
   * A standard drawer sticks beside the page under the top app bar, 240px wide; `inPanel` makes it
   * fill the panel a Frame holds it in instead (Fantasy's side panel). A modal drawer ignores it.
   */
  readonly inPanel?: boolean;
  /** Whether the modal drawer is open. A standard drawer ignores it. */
  readonly open: boolean;
  /** Called with `false` when the modal drawer closes: Escape, a click outside, a swipe, or a link. */
  readonly onOpenChange: (open: boolean) => void;
  /** `NavigationItem`s. */
  readonly children: ReactNode;
}

/**
 * Material's navigation drawer: the app's main pages, as a list of links. On a phone it's modal,
 * and following a link closes it, since the page it opened is what the user wants to see.
 */
export function NavigationDrawer({
  label,
  modal,
  inPanel = false,
  open,
  onOpenChange,
  children,
}: NavigationDrawerProps) {
  if (!modal) {
    return (
      <nav aria-label={label} className={inPanel ? styles.inPanel : styles.standard}>
        <ul className={styles.list}>{children}</ul>
      </nav>
    );
  }

  function closeOnLink(event: MouseEvent<HTMLElement>) {
    if (event.target instanceof Element && event.target.closest('a')) onOpenChange(false);
  }

  return (
    <Drawer.Root open={open} onOpenChange={(next) => onOpenChange(next)} swipeDirection="left">
      <Drawer.Portal>
        <Drawer.Backdrop className={styles.backdrop} />
        <Drawer.Viewport className={styles.viewport}>
          <Drawer.Popup className={styles.modal} aria-label={label}>
            <nav aria-label={label} onClick={closeOnLink}>
              <ul className={styles.list}>{children}</ul>
            </nav>
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  );
}

interface ItemAnchorProps extends Omit<
  AnchorHTMLAttributes<HTMLAnchorElement>,
  'className' | 'style'
> {
  /** A Lucide icon, before the label. */
  readonly icon: ReactNode;
}

/** The anchor the router renders: an icon and a label, marked when it's the current page. */
function ItemAnchor({ icon, children, ...props }: ItemAnchorProps) {
  return (
    <li className={styles.itemRow}>
      <a {...props} className={styles.item}>
        <span className={styles.icon} aria-hidden="true">
          {icon}
        </span>
        {children}
      </a>
    </li>
  );
}

const RouterItem = createLink(ItemAnchor);

/**
 * One page in a `NavigationDrawer`, a router link like `Link` (ADR-0049). The router sets
 * `aria-current="page"` on the current page's item, which the drawer shows as selected; pass
 * `activeOptions={{ exact: true }}` where a page's address starts another's.
 */
export const NavigationItem: LinkComponent<typeof ItemAnchor> = (props) => (
  <RouterItem {...props} />
);
