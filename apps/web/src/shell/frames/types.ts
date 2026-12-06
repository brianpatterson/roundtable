import type { ReactNode, RefObject } from 'react';
import type { SignedIn } from '../../modules/identity';

/**
 * What the signed-in shell gives a Theme's Frame (ADR-0112). A Frame arranges the parts (the brand,
 * the navigation, the page's header slot, the account, New application and the page) and holds no
 * state anyone would miss: the page, the dialogs and the session's Theme live in the shell, so
 * changing Frame keeps them.
 */
export interface FrameProps {
  readonly account: SignedIn;
  /**
   * The stable page host's anchor: place it where the page goes, after a `PageHeaderSlot`. It
   * attaches the one element the page renders into, so the page never remounts.
   */
  readonly page: ReactNode;
  /** Opens the shell's New application dialog. */
  readonly onNewApplication: () => void;
  /** Opens the shell's Report a problem dialog. */
  readonly onReportProblem: () => void;
  /** On the button that opens the account menu: focus goes there when the Frame changes. */
  readonly accountButtonRef: RefObject<HTMLButtonElement | null>;
  /** On the New application button: focus returns there when its dialog closes. */
  readonly newApplicationButtonRef: RefObject<HTMLButtonElement | null>;
}
