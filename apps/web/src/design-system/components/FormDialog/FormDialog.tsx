import { Dialog } from '@base-ui/react/dialog';
import type { FormEvent, ReactNode, RefObject } from 'react';
import styles from './FormDialog.module.css';

export interface FormDialogProps {
  /** Controlled: the caller decides when it opens, and closes it from `onOpenChange`. */
  readonly open: boolean;
  /** Called with `false` on Escape, unless `pending`. The caller's Cancel closes it the same way. */
  readonly onOpenChange: (open: boolean) => void;
  /** Names the dialog for screen readers (`aria-labelledby`): what it creates. */
  readonly title: string;
  /** Read out with the title (`aria-describedby`) when given. */
  readonly description?: ReactNode;
  /** The fields, and anything shown with them (an `Alert`, a list), stacked in a column. */
  readonly children: ReactNode;
  /**
   * The `Button`s: the lesser one (Cancel, `type="button"`) first, the confirming one
   * (`type="submit"`) last. A dialog with nothing to confirm has only Close.
   */
  readonly actions: ReactNode;
  /** Called on Enter in a field or a submit action, after the event's default is prevented. */
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  /** While the caller's request runs: nothing closes it. The caller disables its own buttons. */
  readonly pending?: boolean;
  /**
   * Where focus goes when it closes, when what opened it is gone by then. By default, what had
   * focus before it opened.
   */
  readonly returnFocusTo?: RefObject<HTMLElement | null>;
}

/**
 * A form in a modal dialog, for creating something. `Dialog` is for confirmations and small edits
 * in place. Clicking outside never dismisses it, so a stray click can't throw away what was
 * typed, and nothing closes it while `pending`. Enter in a field submits the form through the
 * first submit button among `actions`. Base UI moves focus to the first field, keeps it inside
 * while open, and returns it to what had focus (or `returnFocusTo`) when it closes.
 */
export function FormDialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  actions,
  onSubmit,
  pending = false,
  returnFocusTo,
}: FormDialogProps) {
  return (
    <Dialog.Root
      open={open}
      disablePointerDismissal
      onOpenChange={(next, details) => {
        if (pending && !next) {
          details.cancel();

          return;
        }

        onOpenChange(next);
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className={styles.backdrop} data-scrim="" />
        <Dialog.Popup className={styles.popup} finalFocus={returnFocusTo}>
          <Dialog.Title className={styles.title}>{title}</Dialog.Title>
          {description === undefined ? null : (
            <Dialog.Description className={styles.description}>{description}</Dialog.Description>
          )}
          <form
            className={styles.form}
            onSubmit={(event) => {
              // React passes events through portals: a form the dialog sits inside mustn't get it.
              event.preventDefault();
              event.stopPropagation();
              onSubmit(event);
            }}
          >
            <div className={styles.body}>{children}</div>
            <div className={styles.actions}>{actions}</div>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
