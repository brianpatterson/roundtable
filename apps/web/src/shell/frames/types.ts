import type { LucideIcon } from 'lucide-react';
import type { ReactNode, RefObject } from 'react';
import type { NavigationEntry } from './navigation';

export type { NavigationEntry } from './navigation';

/**
 * What the signed-in shell gives a Theme's Frame (ADR-0112): the parts, built once by the shell, and
 * the page. A Frame chooses only where and in what chrome they appear, and holds no state anyone
 * would miss: the page, the dialogs, the session's Theme and the parts' behaviour live in the
 * shell, so changing Frame keeps them, and every Frame behaves the same.
 */
export interface FrameProps {
  /** The app's main pages, in order: each a link, marked as the current page on its address. */
  readonly navigation: readonly NavigationEntry[];
  /** The account: its menu, and what opens it. */
  readonly account: AccountPart;
  /** Opens the shell's New application dialog. */
  readonly newApplication: NewApplicationPart;
  /**
   * The page's top content and the stable page host's anchor: place it where the page goes, after
   * a `PageHeaderSlot`. The anchor attaches the one element the page renders into, so the page
   * never remounts.
   */
  readonly page: ReactNode;
}

export interface AccountPart {
  /** The account's display name, for the Frame's avatar. */
  readonly name: string;
  /**
   * Spread on the button that opens the menu (a `Menu`'s trigger): it names the button, and the
   * shell focuses it when the Frame changes and returns focus to it from Report a problem.
   */
  readonly button: {
    readonly ref: RefObject<HTMLButtonElement | null>;
    readonly label: string;
  };
  /** The menu's items (who is signed in, Appearance, Report a problem, Sign out): a `Menu`'s children. */
  readonly menu: ReactNode;
}

export interface NewApplicationPart {
  /** What the action is called: the button's text, or its label when it shows only the icon. */
  readonly label: string;
  /** Its icon, at the size the Frame's chrome takes. */
  readonly icon: LucideIcon;
  /**
   * Spread on the button: clicking it opens the dialog, and focus returns to it when the dialog
   * closes.
   */
  readonly button: {
    readonly ref: RefObject<HTMLButtonElement | null>;
    readonly onClick: () => void;
  };
}
