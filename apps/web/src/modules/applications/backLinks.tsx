import { useTranslation } from 'react-i18next';
import { BackLink } from '../../design-system';

/** The way back to the Applications page, from a page below it. */
export function BackToApplications() {
  const { t } = useTranslation('applications');

  return <BackLink to="/applications">{t('common.backToApplications')}</BackLink>;
}

/**
 * The way back to an Application's page, from a page below it: by its company once that's known,
 * and as "the application" until then.
 */
export function BackToApplication({
  applicationId,
  company,
}: {
  readonly applicationId: string;
  readonly company?: string;
}) {
  const { t } = useTranslation('applications');

  return (
    <BackLink to="/applications/$applicationId" params={{ applicationId }}>
      {company === undefined
        ? t('useLoadedFork.backToApplication')
        : t('common.backTo', { name: company })}
    </BackLink>
  );
}
