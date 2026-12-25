import type { ComponentProps } from 'react';
import { freshModules } from '../../shared/testing/fresh-modules';
import type {
  DocumentPage as DocumentPageComponent,
  VersionPage as VersionPageComponent,
} from './index';

/**
 * For a component test file that renders personas' pages inside `AuthGate`, as the app does:
 * Export names its files with the account's name, which only the signed-in tree can read. Loads
 * the pages, `AuthGate` and the design system from fresh modules before each test
 * (`freshModules`: call it after `setUpFakeApi()`), and answers them, with the pages as components
 * that render this test's.
 */
export function signedInPages() {
  const modules = freshModules(async () => ({
    ...(await import('./index')),
    ...(await import('../identity')),
    ...(await import('../../design-system')),
  }));

  function DocumentPage(props: ComponentProps<typeof DocumentPageComponent>) {
    const { DocumentPage: Page } = modules();

    return <Page {...props} />;
  }

  function VersionPage(props: ComponentProps<typeof VersionPageComponent>) {
    const { VersionPage: Page } = modules();

    return <Page {...props} />;
  }

  return { modules, DocumentPage, VersionPage };
}
