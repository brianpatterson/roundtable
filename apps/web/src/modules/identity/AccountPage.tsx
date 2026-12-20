import { useId, useRef } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import type { ConnectedApp } from '@roundtable/contract';
import { Alert, Button, Page, SectionHeader, Surface, useSnackbar } from '../../design-system';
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

/** The steps in claude.ai, in order, by their keys under `accountPage.connectClaude.steps`. */
const STEPS = ['settings', 'add', 'name', 'allow'] as const;

/** The section's id, which the Suggestions panel's empty state links to (`/account#connect-claude`). */
const CONNECT_CLAUDE = 'connect-claude';

/**
 * How to connect Claude (ADR-0096): the Connector's URL, `<origin>/mcp`, with Copy, the steps in
 * claude.ai, and a link to the privacy page. Always shown, whatever is connected.
 */
function ConnectClaude() {
  const { t } = useTranslation('identity');
  const showSnackbar = useSnackbar();
  const headingId = useId();
  const url = `${window.location.origin}/mcp`;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      showSnackbar(t('accountPage.connectClaude.copied'), 'status');
    } catch {
      // Refused (no permission, or not a secure context): the URL is still there to select.
      showSnackbar(t('accountPage.connectClaude.copyFailed'));
    }
  };

  return (
    <Surface as="section" id={CONNECT_CLAUDE} aria-labelledby={headingId}>
      <div className={styles.section}>
        <SectionHeader id={headingId} level={2} title={t('accountPage.connectClaude.title')} />
        <p>{t('accountPage.connectClaude.intro')}</p>
        <div className={styles.url}>
          <span className={styles.urlLabel}>{t('accountPage.connectClaude.url')}</span>
          <code className={styles.urlText}>{url}</code>
          <Button
            variant="outlined"
            aria-label={t('accountPage.connectClaude.copyUrl')}
            onClick={() => void copy()}
          >
            {t('accountPage.connectClaude.copy')}
          </Button>
        </div>
        <ol className={styles.steps}>
          {STEPS.map((step) => (
            <li key={step}>{t(`accountPage.connectClaude.steps.${step}`)}</li>
          ))}
        </ol>
        <p>
          <Trans
            t={t}
            i18nKey="accountPage.connectClaude.privacy"
            // The privacy page is public, outside the signed-in routes.
            components={{ privacy: <a href="/privacy" /> }}
          />
        </p>
      </div>
    </Surface>
  );
}

/**
 * The account page: how to connect Claude, then the user's Connected apps (ADR-0097), each app
 * they let in as the Connector, such as Claude, with Disconnect, which ends its access at once.
 */
export function AccountPage() {
  const { t } = useTranslation('identity');
  const errorText = useErrorText();
  const apps = useConnectedApps();
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);

  return (
    <Page title={t('accountPage.title')}>
      <ConnectClaude />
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
