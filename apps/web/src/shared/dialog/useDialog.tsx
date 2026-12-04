import {
  useMutation,
  type DefaultError,
  type UseMutationOptions,
  type UseMutationResult,
} from '@tanstack/react-query';
import { Fragment, useState, type ReactNode } from 'react';

/** What a dialog's body gets from `useDialog`, once per opening. */
export interface DialogState<Subject> {
  /** Whether it shows: pass it to `FormDialog` or `Dialog` as `open`. */
  readonly open: boolean;
  /**
   * What it was opened about (the Round to delete, the Skill to rename). It stays set after the
   * dialog closes, until the next opening, so the title still names it while the dialog fades.
   */
  readonly subject: Subject;
  /** Closes it: the body's Cancel or Close. Disable those while the request is pending. */
  readonly close: () => void;
  /** Pass to `FormDialog` or `Dialog` as `onOpenChange`: Escape closes it, unless `pending`. */
  readonly onOpenChange: (open: boolean) => void;
}

export interface DialogHandle<Subject> {
  /** Opens it fresh, about `subject` when it has one. */
  readonly open: (...subject: [Subject] extends [void] ? [] : [subject: Subject]) => void;
  /** The dialog itself: render it once, outside any `<form>`. */
  readonly dialog: ReactNode;
}

/**
 * A dialog's lifecycle (ADR-0109): opening it, optionally about a subject, and starting it fresh
 * every time. `render` returns the body, a component that holds the dialog's fields and its request
 * (`useDialogMutation`) and renders the `FormDialog` or `Dialog` with them. The body is mounted
 * anew on every opening, so it opens with its fields at their first values and no error from the
 * last try, with nothing to reset by hand, and stays mounted while the dialog closes.
 *
 * `render` must return an element of a component defined outside the caller (`(dialog) =>
 * <DeleteRound dialog={dialog} />`), never one built in its render, which would start afresh on
 * every render.
 */
export function useDialog<Subject = void>(
  render: (dialog: DialogState<Subject>) => ReactNode,
): DialogHandle<Subject> {
  // Counts the openings, so each one gets a body of its own.
  const [opening, setOpening] = useState<{ readonly count: number; readonly subject: Subject }>();
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);

  const openWith = (subject: Subject) => {
    setOpening((last) => ({ count: (last?.count ?? 0) + 1, subject }));
    setOpen(true);
  };

  return {
    // SAFETY: a dialog without a subject has Subject `void`, so its `open()` passes `undefined`.
    open: openWith as DialogHandle<Subject>['open'],
    // The keyed body sits alone inside an unkeyed Fragment: two dialogs rendered side by side
    // would otherwise be siblings with the same key, which React can't tell apart.
    dialog: opening && (
      <>
        <Fragment key={opening.count}>
          {render({
            open,
            subject: opening.subject,
            close,
            onOpenChange: (next) => {
              if (!next) close();
            },
          })}
        </Fragment>
      </>
    ),
  };
}

/**
 * A dialog's request: TanStack's `useMutation`, which closes `dialog` once the request succeeds and
 * the caller's own `onSuccess` has finished, so what it awaits (a list asked again) is done before
 * the dialog closes. Pass its `isPending` to the dialog as `pending`, and the dialog refuses to
 * close until the request answers. A request whose success leaves the dialog open (adding to the
 * skill library, a report that says it was sent) uses `useMutation` itself.
 */
export function useDialogMutation<
  TData = unknown,
  TError = DefaultError,
  TVariables = void,
  TOnMutateResult = unknown,
>(
  dialog: { readonly close: () => void },
  options: UseMutationOptions<TData, TError, TVariables, TOnMutateResult>,
): UseMutationResult<TData, TError, TVariables, TOnMutateResult> {
  return useMutation({
    ...options,
    onSuccess: async (...args) => {
      await options.onSuccess?.(...args);
      dialog.close();
    },
  });
}
