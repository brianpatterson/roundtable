import { useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { ConnectedApp } from '@roundtable/contract';
import { Alert, Button, Page, SectionHeader, Surface } from '../../design-system';
import { useErrorText } from '../../shared/i18n';
import styles from './AccountPage.module.css';
import { clientName } from './clients';
import { useConnectedApps, useDisconnectApp } from './connected-apps';

interface ConnectedAppItemProps {
  readonly app: ConnectedApp;
  /** Called once the app is disconnected, before its item goes: the item's button had focus. */
  readonly onDisconnected: () => void;
}

/** One connected app: its name, when it connected and was last used, and Disconnect. */
function ConnectedAppItem({ app, onDisconnected }: ConnectedAppItemProps) {
  const { t } = useTranslation('identity');
  const disconnect = useDisconnectApp();
  const client = clientName(app.clientId, app.name);

  return (
    <li className={styles.app}>
      <span className={styles.name}>{client}</span>
      <span className={styles.dates}>
        <span>{t('accountPage.connectedAt', { date: app.connectedAt.toLocaleDateString() })}</span>
        {app.lastUsedAt && (
          <span>{t('accountPage.lastUsedAt', { date: app.lastUsedAt.toLocaleDateString() })}</span>
        )}
      </span>
      <Button
        variant="outlined"
        aria-label={t('accountPage.disconnectApp', { client })}
        disabled={disconnect.isPending}
        onClick={() => disconnect.mutate(app.id, { onSuccess: onDisconnected })}
      >
        {t('accountPage.disconnect')}
      </Button>
    </li>
  );
}

/**
 * The account page: the user's Connected apps (ADR-0097), each app they let in as the Connector,
 * such as Claude, with Disconnect, which ends its access at once.
 */
export function AccountPage() {
  const { t } = useTranslation('identity');
  const errorText = useErrorText();
  const apps = useConnectedApps();
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);

  return (
    <Page title={t('accountPage.title')}>
      <Surface as="section" aria-labelledby={headingId}>
        <div className={styles.section}>
          <SectionHeader
            id={headingId}
            level={2}
            title={t('accountPage.connectedApps')}
            headingRef={heading}
          />
          {apps.isPending && <p>{t('common.loading')}</p>}
          {apps.isError && <Alert tone="error">{errorText(apps.error)}</Alert>}
          {apps.data?.length === 0 && <p>{t('accountPage.noApps')}</p>}
          {apps.data && apps.data.length > 0 && (
            <ul className={styles.apps}>
              {apps.data.map((app) => (
                <ConnectedAppItem
                  key={app.id}
                  app={app}
                  // Its button goes with it, so focus moves to the section's heading.
                  // Stryker disable next-line OptionalChaining: TanStack Query skips mutate's onSuccess once the item unmounts, and the heading outlives every item, so it's always mounted here
                  onDisconnected={() => heading.current?.focus()}
                />
              ))}
            </ul>
          )}
        </div>
      </Surface>
    </Page>
  );
}
