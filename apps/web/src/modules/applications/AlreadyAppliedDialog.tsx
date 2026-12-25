import { useQuery } from '@tanstack/react-query';
import { useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { dayOf } from '@roundtable/contract';
import { Alert, Button, FormDialog, TextField } from '../../design-system';
import { api } from '../../shared/api';
import type { DialogState } from '../../shared/dialog';
import { useErrorText } from '../../shared/i18n';
import { userTimeZone } from './format';
import { applicationDocumentsQueryKey, useChangeStatus } from './queries';
import { pendingSuggestions, unreviewedWarning } from './UnreviewedSuggestions';

/**
 * The earliest day the dialog takes. ADR-0130's bound is 2000-01-01T00:00Z, and noon of that day
 * falls before it in a time zone more than 12 hours ahead of UTC.
 */
export const EARLIEST_APPLIED_DAY = '2000-01-02';

/** `2026-12-01` → noon that day in the user's time zone: what an earlier day is sent as. */
const noonOf = (day: string) => {
  const [year = 0, month = 1, date = 1] = day.split('-').map(Number);

  return new Date(year, month - 1, date, 12);
};

/** Today, `YYYY-MM-DD`, in the user's time zone. */
const today = () => dayOf(new Date(), userTimeZone());

/**
 * I already applied (ADR-0130): sends the Application as applied on the day the user gives, today
 * by default and at the latest, 2000-01-02 at the earliest. Today sends no date, so the server's
 * clock dates it; an earlier day sends noon of it in the user's time zone. The day is checked when
 * it's submitted, by the dialog rather than the browser (the field has no `min` or `max`, whose
 * own message would show in its place), so a dialog left open past midnight still refuses
 * tomorrow. While Suggestions
 * wait on its Forks, it says so inside, read again as it opens. A failure shows here, and the
 * dialog stays open.
 */
export function AlreadyAppliedDialog({
  dialog,
  applicationId,
  returnFocusTo,
}: {
  readonly dialog: DialogState<void>;
  readonly applicationId: string;
  readonly returnFocusTo?: RefObject<HTMLElement | null>;
}) {
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const changeStatus = useChangeStatus(applicationId, { showsError: true });
  const [day, setDay] = useState(today);
  const [problem, setProblem] = useState<string>();

  // The Documents again as it opens: sending deletes the Suggestions that wait on them.
  const documents = useQuery({
    queryKey: applicationDocumentsQueryKey(applicationId),
    queryFn: () => api.listApplicationDocuments(applicationId),
    refetchOnMount: 'always',
  });

  // While it's read again, the cached list warns: a send in that window still deletes them.
  const warning =
    documents.isError && !documents.isFetching
      ? unreviewedWarning(null, t)
      : documents.data && unreviewedWarning(pendingSuggestions(documents.data), t);

  const submit = () => {
    const latest = today();

    const why =
      day === ''
        ? t('alreadyAppliedDialog.enterDate')
        : day < EARLIEST_APPLIED_DAY
          ? t('alreadyAppliedDialog.tooEarly', {
              date: noonOf(EARLIEST_APPLIED_DAY).toLocaleDateString(),
            })
          : day > latest
            ? t('alreadyAppliedDialog.tooLate')
            : undefined;

    setProblem(why);

    if (why || changeStatus.isPending) return;

    changeStatus.mutate(
      { status: 'applied', ...(day !== latest && { appliedAt: noonOf(day) }) },
      { onSuccess: dialog.close },
    );
  };

  return (
    <FormDialog
      open={dialog.open}
      onOpenChange={dialog.onOpenChange}
      title={t('alreadyAppliedDialog.title')}
      description={t('alreadyAppliedDialog.description')}
      onSubmit={submit}
      pending={changeStatus.isPending}
      returnFocusTo={returnFocusTo}
      actions={
        <>
          <Button variant="text" disabled={changeStatus.isPending} onClick={dialog.close}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" disabled={changeStatus.isPending}>
            {t('alreadyAppliedDialog.save')}
          </Button>
        </>
      }
    >
      <TextField
        type="date"
        label={t('alreadyAppliedDialog.date')}
        value={day}
        error={problem}
        onChange={(e) => {
          setProblem(undefined);
          setDay(e.target.value);
        }}
      />
      {warning && <Alert tone="info">{warning}</Alert>}
      {changeStatus.error && <Alert tone="error">{errorText(changeStatus.error)}</Alert>}
    </FormDialog>
  );
}
