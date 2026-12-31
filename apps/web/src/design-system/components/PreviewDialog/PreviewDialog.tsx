import { Dialog } from '@base-ui/react/dialog';
import { useId, type ReactNode, type RefObject } from 'react';
import styles from './PreviewDialog.module.css';

export interface PreviewDialogProps {
  /** Controlled: the caller decides when it opens, and closes it from `onOpenChange`. */
  readonly open: boolean;
  /** Called with `false` on Escape, a click outside, or the caller's Close. */
  readonly onOpenChange: (open: boolean) => void;
  /** Names the dialog for screen readers (`aria-labelledby`): what it shows. */
  readonly title: string;
  /** Read out with the title (`aria-describedby`) when given. */
  readonly description?: ReactNode;
  /** What it shows (a document's pages), in a box that alone scrolls. */
  readonly children: ReactNode;
  /** The `Button`s, at the bottom: Close last, and anything done with what it shows before it. */
  readonly actions: ReactNode;
  /**
   * Where focus goes when it closes, when what opened it is gone by then. By default, what had
   * focus before it opened.
   */
  readonly returnFocusTo?: RefObject<HTMLElement | null>;
}

/**
 * A wide modal dialog for looking at something (a document as it will be sent), not deciding:
 * `Dialog` is an alert dialog for decisions, and `FormDialog` holds a form. A click outside closes
 * it, as Escape does. Its content scrolls between the title and the actions; on a phone it takes
 * the whole width. Base UI moves focus inside, keeps it there while open, and returns it to what
 * had focus (or `returnFocusTo`) when it closes. It shows no words of its own.
 */
export function PreviewDialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  actions,
  returnFocusTo,
}: PreviewDialogProps) {
  const titleId = useId();

  return (
    <Dialog.Root open={open} onOpenChange={(next) => onOpenChange(next)}>
      <Dialog.Portal>
        <Dialog.Backdrop className={styles.backdrop} data-scrim="" />
        <Dialog.Popup className={styles.popup} finalFocus={returnFocusTo}>
          <Dialog.Title id={titleId} className={styles.title}>
            {title}
          </Dialog.Title>
          {description === undefined ? null : (
            <Dialog.Description className={styles.description}>{description}</Dialog.Description>
          )}
          {/* It scrolls, so the keyboard can reach it to scroll it (WCAG 2.1.1): a region named
              by the title, in the Tab order. */}
          <div className={styles.body} role="region" aria-labelledby={titleId} tabIndex={0}>
            {children}
          </div>
          <div className={styles.actions}>{actions}</div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
