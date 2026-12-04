import { Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../design-system';
import styles from './ApplicationsPage.module.css';
import { ApplicationsTable } from './ApplicationsTable';
import { useNewApplicationDialog } from './NewApplicationDialog';

/**
 * The Applications page: its heading, a New application button beside it, and the table. The
 * button opens the page's own New application dialog, beside the top bar's.
 */
export function ApplicationsPage() {
  const { t } = useTranslation('applications');
  const newApplication = useNewApplicationDialog();

  return (
    <section className={styles.page} aria-labelledby="applications-heading">
      <div className={styles.header}>
        <h2 id="applications-heading">{t('applicationsPage.title')}</h2>
        <Button variant="tonal" onClick={newApplication.open}>
          <Plus size={20} aria-hidden="true" />
          {t('applicationsPage.newApplication')}
        </Button>
      </div>
      <ApplicationsTable />
      {newApplication.dialog}
    </section>
  );
}
