import type { ComponentProps } from 'react';
import { freshModules } from '../../shared/testing/fresh-modules';
import type { PersonaPage as PersonaPageComponent } from '../personas';
import type {
  AgendaPage as AgendaPageComponent,
  ApplicationPage as ApplicationPageComponent,
  ForkComparisonPage as ForkComparisonPageComponent,
  ForkPage as ForkPageComponent,
} from './index';

/**
 * For a component test file that renders applications' pages inside `AuthGate`, as the app does:
 * Submit and the resume's preview download a Word file named with the account's name, which only
 * the signed-in tree can read. Loads the pages, `AuthGate` and the design system's providers from
 * fresh modules before each test (`freshModules`: call it after `setUpFakeApi()`), and answers
 * them, with the pages as components that render this test's.
 */
export function signedInPages() {
  const modules = freshModules(async () => ({
    ...(await import('./index')),
    ...(await import('../identity')),
    ...(await import('../personas')),
    ...(await import('../../design-system')),
  }));

  function ApplicationPage(props: ComponentProps<typeof ApplicationPageComponent>) {
    const { ApplicationPage: Page } = modules();

    return <Page {...props} />;
  }

  function AgendaPage(props: ComponentProps<typeof AgendaPageComponent>) {
    const { AgendaPage: Page } = modules();

    return <Page {...props} />;
  }

  function ForkPage(props: ComponentProps<typeof ForkPageComponent>) {
    const { ForkPage: Page } = modules();

    return <Page {...props} />;
  }

  function ForkComparisonPage(props: ComponentProps<typeof ForkComparisonPageComponent>) {
    const { ForkComparisonPage: Page } = modules();

    return <Page {...props} />;
  }

  function PersonaPage(props: ComponentProps<typeof PersonaPageComponent>) {
    const { PersonaPage: Page } = modules();

    return <Page {...props} />;
  }

  return { modules, ApplicationPage, AgendaPage, ForkPage, ForkComparisonPage, PersonaPage };
}
