import { useId, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import { useMutation } from '@tanstack/react-query';
import { REPORT_DESCRIPTION_MAX } from '@roundtable/contract';
import { Alert, Button, Dialog, TextArea, TextField } from '../../design-system';
import { api } from '../../shared/api';
import { collectDiagnostics } from '../../shared/diagnostics';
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
        title="Report a problem"
        description={
          sent
            ? 'Thanks: your report reached us.'
            : 'Tell us what went wrong, in a few words. What you write, and the recent errors we attach, stay private: only the people who run Roundtable and the AI assistant that helps them fix bugs read them.'
        }
        actions={
          sent ? (
            <Button onClick={() => setOpen(false)}>Close</Button>
          ) : (
            <>
              <Button variant="text" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" form={formId} disabled={send.isPending}>
                Send report
              </Button>
            </>
          )
        }
      >
        {sent ? (
          <Alert>Report {send.data.id}. Quote it if you write to us about this.</Alert>
        ) : (
          <form id={formId} className={styles.form} onSubmit={onSubmit}>
            <TextArea
              label="What went wrong?"
              description={`Up to ${REPORT_DESCRIPTION_MAX.toLocaleString('en')} characters`}
              maxLength={REPORT_DESCRIPTION_MAX}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              required
            />
            <TextField
              label="Reply email"
              description="Optional: only if you'd like an answer"
              type="email"
              autoComplete="email"
              value={replyEmail}
              onChange={(e) => setReplyEmail(e.target.value)}
            />
            {send.isError && <Alert tone="error">{send.error.message}</Alert>}
          </form>
        )}
      </Dialog>
    ),
  };
}

/** "Report a problem" as a link-style button, for the signed-out pages' footer. */
export function ReportProblem(props: ReportProblemProps) {
  const report = useReportProblem(props);

  return (
    <>
      <Button variant="text" onClick={report.open}>
        Report a problem
      </Button>
      {report.dialog}
    </>
  );
}
