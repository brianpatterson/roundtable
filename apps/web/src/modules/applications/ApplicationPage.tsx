import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { isApplicationId, type Application } from '@roundtable/contract';
import {
  Alert,
  Link,
  PageHeader,
  Select,
  useSnackbar,
  type SelectOption,
} from '../../design-system';
import { api } from '../../shared/api';
import { useErrorText } from '../../shared/i18n';
import { usePersonas } from '../personas';
import { ApplicationDocuments } from './ApplicationDocuments';
import styles from './ApplicationPage.module.css';
import { appliedLabel, statusLabel } from './format';
import { personaChoice, personaIdOf, personaOptions } from './persona';
import {
  applicationDocumentsQueryKey,
  applicationQueryKey,
  applicationsQueryKey,
  useApplication,
} from './queries';
import { Rounds } from './Rounds';

/**
 * An application's own page (ADR-0049). The shell passes the id from the URL. A malformed id is
 * never sent to the server: it shows the same "not found" as a missing one.
 */
export function ApplicationPage({ applicationId }: { applicationId: string }) {
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const wellFormed = isApplicationId(applicationId);

  const application = useApplication(applicationId, wellFormed);
  const heading = useRef<HTMLHeadingElement>(null);
  const headingId = useId();
  const focusedFor = useRef<string>(undefined);
  const loaded = application.data !== undefined && application.data !== null;

  // Once the Application has loaded, its heading takes focus, once per id: a user who arrives from
  // the New application dialog (whose opener is gone, or on the page left behind) lands here, and
  // a refetch (a status change) leaves focus where the user put it.
  useEffect(() => {
    if (!loaded || focusedFor.current === applicationId) return;

    focusedFor.current = applicationId;
    heading.current?.focus();
  }, [loaded, applicationId]);

  const backLink = <Link to="/applications">{t('common.backToApplications')}</Link>;

  if (!wellFormed || application.data === null) {
    return (
      <section className={styles.page} aria-labelledby={headingId}>
        <PageHeader headingId={headingId} title={t('applicationPage.notFound')} back={backLink} />
        <p>{t('applicationPage.notFoundDescription')}</p>
      </section>
    );
  }

  // Until it has loaded, the company isn't known: the page is headed by what it is.
  if (application.isPending || application.isError) {
    return (
      <section className={styles.page} aria-labelledby={headingId}>
        <PageHeader headingId={headingId} title={t('applicationPage.kind')} back={backLink} />
        {application.isPending ? (
          <p>{t('common.loading')}</p>
        ) : (
          <Alert tone="error">{errorText(application.error)}</Alert>
        )}
      </section>
    );
  }

  const { company, jobTitle, jobUrl, status, appliedAt, personaId } = application.data;

  return (
    <section className={styles.page} aria-labelledby={headingId}>
      <PageHeader headingId={headingId} title={company} back={backLink} headingRef={heading} />
      <dl className={styles.fields}>
        <dt>{t('common.jobTitle')}</dt>
        <dd>{jobTitle}</dd>
        {jobUrl && (
          <>
            <dt>{t('applicationPage.jobLink')}</dt>
            <dd>
              <a href={jobUrl} target="_blank" rel="noreferrer">
                {jobUrl}
              </a>
            </dd>
          </>
        )}
        <dt>{t('common.status')}</dt>
        <dd>{statusLabel(status, t)}</dd>
        <dt>{t('common.applied')}</dt>
        <dd>{appliedLabel(appliedAt, t)}</dd>
        <dt>{t('common.persona')}</dt>
        <dd className={styles.persona}>
          <PersonaField application={application.data} />
        </dd>
      </dl>
      <ApplicationDocuments application={application.data} />
      <Rounds applicationId={applicationId} personaId={personaId} />
    </section>
  );
}

/**
 * The Persona an Application is made as, and the picker that changes it. Names come from
 * `usePersonas()` by id, so a Persona renamed elsewhere shows its new name here. While a change is
 * saved the picker shows it; if it fails, the picker goes back to the stored Persona and the row
 * says why (one with tailored Documents keeps its Persona until they're discarded).
 */
function PersonaField({ application }: { readonly application: Application }) {
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const showSnackbar = useSnackbar();
  const personas = usePersonas();

  const update = useMutation({
    mutationFn: (picked: SelectOption<string>) =>
      api.updateApplication(application.id, { personaId: personaIdOf(picked.value) }),
    onSuccess: (updated, picked) => {
      queryClient.setQueryData(applicationQueryKey(application.id), updated);
      showSnackbar(
        updated.personaId === null
          ? t('applicationPage.personaCleared')
          : t('applicationPage.personaSet', { name: picked.label }),
        'status',
      );
    },
    // The list shows when each application was last updated. Only the list, this application and
    // what it will send, not its Rounds, which a Persona doesn't change.
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: applicationsQueryKey, exact: true }),
        queryClient.invalidateQueries({
          queryKey: applicationQueryKey(application.id),
          exact: true,
        }),
        queryClient.invalidateQueries({
          queryKey: applicationDocumentsQueryKey(application.id),
          exact: true,
        }),
      ]),
  });

  if (personas.isPending) return t('common.loading');

  if (personas.isError) return errorText(personas.error);

  // Nothing to pick: point the way to adding a Persona instead.
  if (personas.data.length === 0 && application.personaId === null) {
    return (
      <Trans
        t={t}
        i18nKey="applicationPage.noPersonas"
        components={{ personas: <Link to="/personas" /> }}
      />
    );
  }

  const options = personaOptions(personas.data, application.personaId, t);

  return (
    <>
      <Select
        label={t('common.persona')}
        hideLabel
        options={options}
        value={update.isPending ? update.variables.value : personaChoice(application.personaId)}
        onValueChange={(choice) => {
          const picked = options.find((option) => option.value === choice);

          if (picked) update.mutate(picked);
        }}
      />
      {update.error && <Alert tone="error">{errorText(update.error)}</Alert>}
    </>
  );
}
