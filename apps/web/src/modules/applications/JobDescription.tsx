import { useQueryClient } from '@tanstack/react-query';
import { useId, useState, type FormEvent, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { MAX_JOB_DESCRIPTION } from '@roundtable/contract';
import { Alert, Button, Chip, FormDialog, TextArea } from '../../design-system';
import { api } from '../../shared/api';
import { useDialog, useDialogMutation, type DialogState } from '../../shared/dialog';
import { useErrorText } from '../../shared/i18n';
import styles from './ApplicationPage.module.css';
import {
  applicationQueryKey,
  applicationsQueryKey,
  jobDescriptionQueryKey,
  useJobDescription,
} from './queries';

/**
 * An Application's Job description (GLOSSARY.md): the posting's text, shown as plain text with its
 * line breaks, "Saved by Claude" beside its heading while it's the text the user's Claude saved
 * (ADR-0129), and a dialog that writes, changes or clears it. The button stays the same element
 * whether it reads Add or Edit, so focus comes back to it after a save.
 */
export function JobDescription({ applicationId }: { readonly applicationId: string }) {
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const headingId = useId();
  const jobDescription = useJobDescription(applicationId);

  const editor = useDialog((dialog) => (
    <EditJobDescription
      dialog={dialog}
      applicationId={applicationId}
      text={jobDescription.data?.text ?? ''}
    />
  ));

  return (
    <section className={styles.jobDescription} aria-labelledby={headingId}>
      <div className={styles.jobDescriptionHeading}>
        <h3 id={headingId}>{t('common.jobDescription')}</h3>
        {jobDescription.data?.savedByClaude && <Chip label={t('common.savedByClaude')} />}
      </div>
      {jobDescription.isPending ? (
        <p>{t('common.loading')}</p>
      ) : jobDescription.isError ? (
        <Alert tone="error">{errorText(jobDescription.error)}</Alert>
      ) : (
        <>
          {jobDescription.data.text === null ? (
            <p>{t('jobDescription.none')}</p>
          ) : (
            <p className={styles.jobDescriptionText}>{jobDescription.data.text}</p>
          )}
          <div>
            <Button
              variant="text"
              aria-label={
                jobDescription.data.text === null
                  ? t('jobDescription.addLabel')
                  : t('jobDescription.editLabel')
              }
              onClick={editor.open}
            >
              {jobDescription.data.text === null
                ? t('jobDescription.add')
                : t('jobDescription.edit')}
            </Button>
          </div>
        </>
      )}
      {editor.dialog}
    </section>
  );
}

/**
 * The dialog that writes, changes or clears the Job description, opened on its text: from the
 * section, or from the Next step's Paste the description, which says where focus goes when it
 * closes. What's sent is trimmed, and it's too long only once trimmed, as the API counts it.
 */
export function EditJobDescription({
  dialog,
  applicationId,
  text,
  returnFocusTo,
}: {
  readonly dialog: DialogState<void>;
  readonly applicationId: string;
  readonly text: string;
  readonly returnFocusTo?: RefObject<HTMLElement | null>;
}) {
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const [value, setValue] = useState(text);

  const save = useDialogMutation(dialog, {
    mutationFn: (written: string) => api.putJobDescription(applicationId, { text: written }),
    onSuccess: (saved) => {
      queryClient.setQueryData(jobDescriptionQueryKey(applicationId), saved);
    },
    // A save changes the Application's `updatedAt`, which the list and its page show.
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: applicationsQueryKey, exact: true }),
        queryClient.invalidateQueries({
          queryKey: applicationQueryKey(applicationId),
          exact: true,
        }),
      ]),
  });

  const trimmed = value.trim();
  const tooLong = trimmed.length > MAX_JOB_DESCRIPTION;

  function onSubmit(e: FormEvent) {
    // Stryker disable next-line CallExpression: FormDialog's form prevents the default before calling onSubmit
    e.preventDefault();

    if (!tooLong && !save.isPending) save.mutate(trimmed);
  }

  return (
    <FormDialog
      open={dialog.open}
      onOpenChange={dialog.onOpenChange}
      title={t('common.jobDescription')}
      description={t('jobDescription.dialogDescription')}
      onSubmit={onSubmit}
      pending={save.isPending}
      returnFocusTo={returnFocusTo}
      actions={
        <>
          <Button variant="text" disabled={save.isPending} onClick={dialog.close}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" disabled={save.isPending || tooLong}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <TextArea
        label={t('jobDescription.text')}
        description={t('jobDescription.limit', { max: MAX_JOB_DESCRIPTION.toLocaleString('en') })}
        rows={12}
        value={value}
        error={
          tooLong
            ? t('jobDescription.tooLong', {
                count: trimmed.length,
                length: trimmed.length.toLocaleString('en'),
                max: MAX_JOB_DESCRIPTION.toLocaleString('en'),
              })
            : null
        }
        onChange={(e) => setValue(e.target.value)}
      />
      {save.error && <Alert tone="error">{errorText(save.error)}</Alert>}
    </FormDialog>
  );
}
