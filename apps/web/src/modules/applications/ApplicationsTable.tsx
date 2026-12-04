import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  APPLICATION_STATUSES,
  ApplicationNotFound,
  type Application,
  type ApplicationStatus,
} from '@roundtable/contract';
import { ApiError } from '@roundtable/contract/client';
import { Alert, Button, Dialog, Link, Select } from '../../design-system';
import { api } from '../../shared/api';
import { useDialog, useDialogMutation, type DialogState } from '../../shared/dialog';
import { useErrorText } from '../../shared/i18n';
import styles from './ApplicationsTable.module.css';
import { appliedLabel, formatDate, inUserTimeZone, statusLabel } from './format';
import { applicationsQueryKey } from './queries';

/**
 * Deletes an application. One that is already gone (deleted in another tab) is the outcome the
 * user asked for, so its 404 counts as done: the list refetches and the dialog closes.
 */
async function deleteApplication(id: string) {
  try {
    await api.deleteApplication(id);
  } catch (error) {
    if (error instanceof ApiError && error.cause instanceof ApplicationNotFound) return;

    throw error;
  }
}

export function ApplicationsTable() {
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const queryClient = useQueryClient();

  const statusOptions = APPLICATION_STATUSES.map((status) => ({
    value: status,
    label: statusLabel(status, t),
  }));

  const applications = useQuery({ queryKey: applicationsQueryKey, queryFn: api.listApplications });
  const invalidate = () => queryClient.invalidateQueries({ queryKey: applicationsQueryKey });

  // A failure goes in a snackbar (the shell shows it), so the table doesn't move. The list is asked
  // again either way, so each row's select shows the status the server has. Each attempt is its
  // own mutation, so two failures in a row show two messages. A rejection can fail Rounds of the
  // user's day, so it goes with their time zone; invalidating the list refreshes the Rounds too.
  const updateStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: ApplicationStatus }) =>
      api.updateApplication(id, { status, ...inUserTimeZone() }),
    meta: { errorSnackbar: true },
    onSettled: invalidate,
  });

  const deleter = useDialog<Application>((dialog) => <DeleteApplication dialog={dialog} />);

  if (applications.isPending) return <p>{t('common.loading')}</p>;

  if (applications.isError) return <Alert tone="error">{errorText(applications.error)}</Alert>;

  if (applications.data.length === 0) return <p>{t('applicationsTable.empty')}</p>;

  return (
    <>
      <div className={styles.scroll}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>{t('common.company')}</th>
              <th>{t('common.jobTitle')}</th>
              <th>{t('common.status')}</th>
              <th>{t('common.applied')}</th>
              <th>{t('applicationsTable.lastUpdated')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {applications.data.map((a) => (
              <tr key={a.id}>
                <td>
                  <Link to="/applications/$applicationId" params={{ applicationId: a.id }}>
                    {a.company}
                  </Link>
                </td>
                <td>
                  {a.jobUrl ? (
                    <a href={a.jobUrl} target="_blank" rel="noreferrer">
                      {a.jobTitle}
                    </a>
                  ) : (
                    a.jobTitle
                  )}
                </td>
                <td>
                  <Select
                    label={t('applicationsTable.statusFor', { company: a.company })}
                    hideLabel
                    options={statusOptions}
                    value={a.status}
                    onValueChange={(status) => updateStatus.mutate({ id: a.id, status })}
                  />
                </td>
                <td>{appliedLabel(a.appliedAt, t)}</td>
                <td>{formatDate(a.updatedAt)}</td>
                <td>
                  <Button variant="text" onClick={() => deleter.open(a)}>
                    {t('common.delete')}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {deleter.dialog}
    </>
  );
}

/** Asks before deleting an application, naming its company and job title. */
function DeleteApplication({ dialog }: { readonly dialog: DialogState<Application> }) {
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const application = dialog.subject;

  // Returning the refetch's promise keeps the request pending until the list has it, so the row is
  // gone by the time the dialog closes.
  const remove = useDialogMutation(dialog, {
    mutationFn: () => deleteApplication(application.id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: applicationsQueryKey }),
  });

  return (
    <Dialog
      open={dialog.open}
      onOpenChange={dialog.onOpenChange}
      title={t('applicationsTable.deleteTitle')}
      description={t('applicationsTable.deleteDescription', {
        company: application.company,
        jobTitle: application.jobTitle,
      })}
      pending={remove.isPending}
      actions={
        <>
          <Button variant="text" disabled={remove.isPending} onClick={dialog.close}>
            {t('common.cancel')}
          </Button>
          <Button disabled={remove.isPending} onClick={() => remove.mutate()}>
            {t('common.delete')}
          </Button>
        </>
      }
    >
      {remove.error && <Alert tone="error">{errorText(remove.error)}</Alert>}
    </Dialog>
  );
}
