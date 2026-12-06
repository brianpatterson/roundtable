import { Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button, PageHeader } from '../../design-system';
import styles from './ApplicationsPage.module.css';
import { ApplicationsTable } from './ApplicationsTable';
import { useNewApplicationDialog } from './NewApplicationDialog';

/**
 * The Applications page: its header, with a New application button as its action, and the table.
 * The button opens the page's own New application dialog, beside the top bar's.
 */
export function ApplicationsPage() {
  const { t } = useTranslation('applications');
  const newApplication = useNewApplicationDialog();

  return (
    <section className={styles.page} aria-labelledby="applications-heading">
      <PageHeader
        headingId="applications-heading"
        title={t('applicationsPage.title')}
        actions={
          <Button variant="tonal" onClick={newApplication.open}>
            <Plus size={20} aria-hidden="true" />
            {t('applicationsPage.newApplication')}
          </Button>
        }
      />
      <ApplicationsTable />
      {newApplication.dialog}
    </section>
  );
}
