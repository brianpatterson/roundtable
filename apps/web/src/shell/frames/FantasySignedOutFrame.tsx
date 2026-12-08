import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Roundel, Scene, Surface } from '../../design-system';
import { ReportProblem } from '../../modules/support';
import styles from './FantasySignedOutFrame.module.css';

/**
 * Fantasy's signed-out Frame (ADR-0112, the step 5 looks): the round table, the roundel and the
 * wordmark centered above one frosted page panel with the page (sign-in, password reset, or
 * loading) and "Report a problem" at its bottom, so signing in reads as taking a seat at the
 * table. The round table is also the Agenda's Scene: after signing in, only the panels change.
 */
export function FantasySignedOutFrame({ children }: { children: ReactNode }) {
  const { t } = useTranslation('shell');

  return (
    <div className={styles.frame}>
      <Scene name="round-table" />
      <header className={styles.header}>
        <Roundel size={40} />
        <h1 className={styles.wordmark}>{t('appName')}</h1>
      </header>
      <main className={styles.main}>
        {/* Capped here: a Surface takes no className, its look is the Theme's. */}
        <div className={styles.card}>
          <Surface level="page">
            {children}
            <div className={styles.report}>
              <ReportProblem />
            </div>
          </Surface>
        </div>
      </main>
    </div>
  );
}
