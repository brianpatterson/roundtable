import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { prepProgress, type AgendaRound } from '@roundtable/contract';
import { Alert, Link, Page, SectionHeader, Surface } from '../../design-system';
import { api } from '../../shared/api';
import { useErrorText } from '../../shared/i18n';
import styles from './AgendaPage.module.css';
import {
  agendaTime,
  byDay,
  dayHeading,
  inUserTimeZone,
  interviewTypeLabel,
  timeLeft,
  userTimeZone,
} from './format';
import { agendaQueryKey } from './queries';

const MS_PER_MINUTE = 60_000;

/** The time now, updated every minute while the page is open, so time left counts down. */
function useNow() {
  const [now, setNow] = useState(() => new Date());

  // Stryker disable ArrayDeclaration: a dependency that never changes runs the effect once, as [] does
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), MS_PER_MINUTE);

    return () => clearInterval(timer);
  }, []);

  // Stryker restore ArrayDeclaration
  return now;
}

/**
 * A Round's Prep progress (GLOSSARY.md): "Prep 2 of 5 done", or "Prep done" with a check mark once
 * every task is, so complete reads differently in words as well as color. Nothing without tasks.
 */
function PrepProgress({ round }: { round: AgendaRound }) {
  const { t } = useTranslation('applications');
  const progress = prepProgress(round);

  if (!progress) return null;

  return progress.done === progress.total ? (
    <span className={styles.prepDone}>
      <Trans
        t={t}
        i18nKey="agendaPage.prepDone"
        components={{ check: <span aria-hidden="true" /> }}
      />
    </span>
  ) : (
    <span>{t('agendaPage.prepProgress', { done: progress.done, total: progress.total })}</span>
  );
}

/**
 * The Agenda (ADR-0070), the home page: the user's upcoming Rounds across their open
 * applications, grouped by day in the API's order, each with how long is left.
 */
export function AgendaPage() {
  const { t } = useTranslation('applications');
  const errorText = useErrorText();
  const now = useNow();
  const timeZone = userTimeZone();

  const agenda = useQuery({
    queryKey: agendaQueryKey,
    queryFn: () => api.agenda(inUserTimeZone().timeZone),
  });

  return (
    <Page title={t('agendaPage.title')}>
      {agenda.isPending && <p>{t('common.loading')}</p>}
      {agenda.isError && <Alert tone="error">{errorText(agenda.error)}</Alert>}
      {agenda.data?.length === 0 && (
        <p>
          <Trans
            t={t}
            i18nKey="agendaPage.empty"
            components={{ applications: <Link to="/applications" /> }}
          />
        </p>
      )}
      {agenda.data &&
        byDay(agenda.data, timeZone).map(({ day, rounds }) => {
          const headingId = `agenda-${day ?? 'unscheduled'}`;

          return (
            <Surface key={headingId} as="section" aria-labelledby={headingId}>
              <div className={styles.day}>
                <SectionHeader id={headingId} title={dayHeading(day, now, timeZone, t)} />
                <ul className={styles.rounds}>
                  {rounds.map((round) => (
                    <li key={round.id} className={styles.round}>
                      <span className={styles.when}>
                        {round.startsAt ? (
                          <time dateTime={round.startsAt.toISOString()}>
                            {agendaTime(round, t)}
                          </time>
                        ) : (
                          agendaTime(round, t)
                        )}
                      </span>
                      <span className={styles.left}>{timeLeft(round, now, timeZone, t)}</span>
                      <span className={styles.what}>
                        <Link
                          to="/applications/$applicationId"
                          params={{ applicationId: round.applicationId }}
                        >
                          {t('agendaPage.application', {
                            company: round.company,
                            jobTitle: round.jobTitle,
                          })}
                        </Link>
                        <span>{interviewTypeLabel(round.interviewType, t)}</span>
                        <PrepProgress round={round} />
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </Surface>
          );
        })}
    </Page>
  );
}
