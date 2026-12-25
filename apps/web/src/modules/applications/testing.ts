import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// How the applications module's component tests read the application's page.

/** Opens More on the application's page, unless it's open already. */
export async function openMore() {
  const more = await screen.findByRole('button', { name: 'More' });

  if (more.getAttribute('aria-expanded') === 'false') await userEvent.click(more);
}

/** The status the page's status menu shows. */
export const statusShown = () =>
  screen.getByRole('button', { name: /^Status: / }).textContent.replace('Status: ', '');
