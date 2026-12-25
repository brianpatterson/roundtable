import { useQueryClient } from '@tanstack/react-query';
import { useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import type { Application } from '@roundtable/contract';
import { Alert, Button, FormDialog, TextField } from '../../design-system';
import { api } from '../../shared/api';
import { useDialogMutation, type DialogState } from '../../shared/dialog';
import { useErrorText } from '../../shared/i18n';
import { applicationQueryKey, applicationsQueryKey } from './queries';

/** Whether `value` is a web address the API takes as a job link: http(s) only. */
const isWebUrl = (value: string) =>
  URL.canParse(value) && ['http:', 'https:'].includes(new URL(value).protocol);

/**
 * The job link's dialog, one URL field opened on the link it has: from the Next step's Add the job
 * link, or from Edit beside the job link in More. Saving it empty clears the link.
 */
export function JobLinkDialog({
  dialog,
  application,
  returnFocusTo,
}: {
  readonly dialog: DialogState<void>;
  readonly application: Pick<Application, 'id' | 'jobUrl'>;
  readonly returnFocusTo?: RefObject<HTMLElement | null>;
}) {
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const [value, setValue] = useState(application.jobUrl ?? '');
  const [problem, setProblem] = useState<string>();

  const save = useDialogMutation(dialog, {
    mutationFn: (jobUrl: string | null) => api.updateApplication(application.id, { jobUrl }),
    onSuccess: (updated) => {
      queryClient.setQueryData(applicationQueryKey(application.id), updated);
    },
    // The list shows the link, and when each Application was last updated.
    onSettled: () => queryClient.invalidateQueries({ queryKey: applicationsQueryKey, exact: true }),
  });

  const submit = () => {
    const url = value.trim();
    const why = url === '' || isWebUrl(url) ? undefined : t('jobLinkDialog.invalid');

    setProblem(why);

    if (!why && !save.isPending) save.mutate(url === '' ? null : url);
  };

  return (
    <FormDialog
      open={dialog.open}
      onOpenChange={dialog.onOpenChange}
      title={t('jobLinkDialog.title')}
      description={t('jobLinkDialog.description')}
      onSubmit={submit}
      pending={save.isPending}
      returnFocusTo={returnFocusTo}
      actions={
        <>
          <Button variant="text" disabled={save.isPending} onClick={dialog.close}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" disabled={save.isPending}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <TextField
        inputMode="url"
        autoComplete="url"
        label={t('jobLinkDialog.url')}
        value={value}
        error={problem}
        onChange={(e) => {
          setProblem(undefined);
          setValue(e.target.value);
        }}
      />
      {save.error && <Alert tone="error">{errorText(save.error)}</Alert>}
    </FormDialog>
  );
}
