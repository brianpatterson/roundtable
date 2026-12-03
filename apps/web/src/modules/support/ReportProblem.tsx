import { useId, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { REPORT_DESCRIPTION_MAX } from '@roundtable/contract';
import { Alert, Button, Dialog, TextArea, TextField } from '../../design-system';
import { api } from '../../shared/api';
import { collectDiagnostics } from '../../shared/diagnostics';
import { useErrorText } from '../../shared/i18n';
import styles from './ReportProblem.module.css';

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
  /** The dialog itself: render it once, anywhere, and open it with `open`. */
  readonly dialog: ReactNode;
}

/**
 * "Report a problem" (ADR-0038): a short form in a dialog, opened from wherever the caller puts
 * its trigger (the account menu, signed in). Works signed out and signed in; the API links a
 * signed-in report to the account itself, from the session cookie. Sends the page path without
 * its query string, which can hold tokens, and what the browser saw before the report
 * (`shared/diagnostics`, ADR-0041).
 */
export function useReportProblem({
  defaultReplyEmail,
  returnFocusTo,
}: ReportProblemOptions): ReportProblemDialog {
  const { t } = useTranslation('support');
  const errorText = useErrorText();
  const formId = useId();
  const [open, setOpen] = useState(false);
  const [description, setDescription] = useState('');
  const [replyEmail, setReplyEmail] = useState('');

  const send = useMutation({ mutationFn: api.createReport });

  function openForm() {
    setDescription('');
    setReplyEmail(defaultReplyEmail ?? '');
    send.reset();
    setOpen(true);
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    send.mutate({
      description,
      // An email input already strips surrounding whitespace; empty means no reply wanted.
      replyEmail: replyEmail || null,
      pagePath: window.location.pathname,
      // The latest API requests and errors (ADR-0041), private like the description.
      diagnostics: collectDiagnostics(),
    });
  }

  const sent = send.isSuccess;

  return {
    open: openForm,
    dialog: (
      <Dialog
        open={open}
        onOpenChange={setOpen}
        returnFocusTo={returnFocusTo}
        title={t('reportProblem.title')}
        description={sent ? t('reportProblem.sentDescription') : t('reportProblem.description')}
        actions={
          sent ? (
            <Button onClick={() => setOpen(false)}>{t('reportProblem.close')}</Button>
          ) : (
            <>
              <Button variant="text" onClick={() => setOpen(false)}>
                {t('reportProblem.cancel')}
              </Button>
              <Button type="submit" form={formId} disabled={send.isPending}>
                {t('reportProblem.send')}
              </Button>
            </>
          )
        }
      >
        {sent ? (
          <Alert>{t('reportProblem.sent', { id: send.data.id })}</Alert>
        ) : (
          <form id={formId} className={styles.form} onSubmit={onSubmit}>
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
          </form>
        )}
      </Dialog>
    ),
  };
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
