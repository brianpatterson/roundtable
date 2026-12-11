import { useEffect, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { REPORT_DESCRIPTION_MAX } from '@roundtable/contract';
import { Alert, Button, FormDialog, TextArea, TextField } from '../../design-system';
import { api } from '../../shared/api';
import { collectDiagnostics } from '../../shared/diagnostics';
import { useDialog, type DialogState } from '../../shared/dialog';
import { useErrorText } from '../../shared/i18n';

export interface ReportProblemProps {
  /** Pre-fills the reply email: the signed-in user's own address. The user can change it. */
  readonly defaultReplyEmail?: string;
}

export interface ReportProblemOptions extends ReportProblemProps {
  /** Where focus goes when the dialog closes, if what opened it is gone (a menu's item). */
  readonly returnFocusTo?: RefObject<HTMLElement | null>;
}

export interface ReportProblemDialog {
  /** Opens the form, empty but for the reply email. */
  readonly open: () => void;
  /** The dialog itself: render it once, outside any `<form>`, and open it with `open`. */
  readonly dialog: ReactNode;
}

/**
 * "Report a problem" (ADR-0038): a short form in a `FormDialog`, opened from wherever the caller
 * puts its trigger (the account menu, signed in). Works signed out and signed in; the API links a
 * signed-in report to the account itself, from the session cookie. Sends the page path without
 * its query string, which can hold tokens, and what the browser saw before the report
 * (`shared/diagnostics`, ADR-0041). Nothing closes it while it sends, so a failure stays in view.
 */
export function useReportProblem(options: ReportProblemOptions): ReportProblemDialog {
  return useDialog((dialog) => <ReportForm dialog={dialog} {...options} />);
}

function ReportForm({
  dialog,
  defaultReplyEmail,
  returnFocusTo,
}: ReportProblemOptions & { readonly dialog: DialogState<void> }) {
  const { t } = useTranslation('support');
  const errorText = useErrorText();
  const [description, setDescription] = useState('');
  const [replyEmail, setReplyEmail] = useState(defaultReplyEmail ?? '');

  // It stays open once sent, to say so: a plain mutation, not the dialog's.
  const send = useMutation({ mutationFn: api.createReport });

  const sent = send.isSuccess;
  const pending = send.isPending;

  // Sending removes the button that was pressed, which would leave focus on the page behind the
  // dialog: it moves to Close, the only action left.
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    // Stryker disable next-line OptionalChaining: Close is rendered, so the ref is set, whenever sent is true
    if (sent) closeRef.current?.focus();
  }, [sent]);

  function onSubmit(e: FormEvent) {
    // Stryker disable next-line CallExpression: FormDialog's form prevents the default before calling onSubmit
    e.preventDefault();

    // Once sent there's no submit button: nothing more to send.
    if (sent) return;

    send.mutate({
      description,
      // An email input already strips surrounding whitespace; empty means no reply wanted.
      replyEmail: replyEmail || null,
      pagePath: window.location.pathname,
      // The latest API requests and errors (ADR-0041), private like the description.
      diagnostics: collectDiagnostics(),
    });
  }

  return (
    <FormDialog
      open={dialog.open}
      onOpenChange={dialog.onOpenChange}
      returnFocusTo={returnFocusTo}
      title={t('reportProblem.title')}
      description={sent ? t('reportProblem.sentDescription') : t('reportProblem.description')}
      onSubmit={onSubmit}
      pending={pending}
      actions={
        sent ? (
          <Button ref={closeRef} onClick={dialog.close}>
            {t('reportProblem.close')}
          </Button>
        ) : (
          <>
            <Button variant="text" disabled={pending} onClick={dialog.close}>
              {t('reportProblem.cancel')}
            </Button>
            <Button type="submit" disabled={pending}>
              {t('reportProblem.send')}
            </Button>
          </>
        )
      }
    >
      {sent ? (
        <Alert>{t('reportProblem.sent', { id: send.data.id })}</Alert>
      ) : (
        <>
          <TextArea
            label={t('reportProblem.whatWentWrong')}
            description={t('reportProblem.descriptionHint', {
              max: REPORT_DESCRIPTION_MAX.toLocaleString('en'),
            })}
            maxLength={REPORT_DESCRIPTION_MAX}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            required
          />
          <TextField
            label={t('reportProblem.replyEmail')}
            description={t('reportProblem.replyEmailHint')}
            type="email"
            autoComplete="email"
            value={replyEmail}
            onChange={(e) => setReplyEmail(e.target.value)}
          />
          {send.isError && <Alert tone="error">{errorText(send.error)}</Alert>}
        </>
      )}
    </FormDialog>
  );
}

/** "Report a problem" as a link-style button, for the signed-out pages' footer. */
export function ReportProblem(props: ReportProblemProps) {
  const { t } = useTranslation('support');
  const report = useReportProblem(props);

  return (
    <>
      <Button variant="text" onClick={report.open}>
        {t('reportProblem.title')}
      </Button>
      {report.dialog}
    </>
  );
}
