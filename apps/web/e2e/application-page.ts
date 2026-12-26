import type { Page } from '@playwright/test';
import { expect } from './support';

/**
 * Opens More on an application's page, unless it's open already: the Persona, the job link, the Job
 * description and the cover letter. A reload closes it, so `checkLooks` reopens it with this.
 */
export async function openMore(page: Page) {
  const more = page.getByRole('button', { name: 'More', exact: true });

  if ((await more.getAttribute('aria-expanded')) === 'false') await more.click();

  await expect(more).toHaveAttribute('aria-expanded', 'true');
}
