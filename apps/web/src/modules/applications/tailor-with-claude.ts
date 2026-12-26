// Tailor with Claude (roadmap Phase 4 step 10): the prompt that asks the user's own Claude for
// Suggestions on an Application's resume, and the two links that open a new chat with it filled in
// and not sent. How Claude does the work is the Connector's guidance (`guidance.ts` in the API),
// never the prompt's.
import type { TFunction } from 'i18next';
import type { Application } from '@roundtable/contract';

/** The prompt, and where it opens. */
export interface ClaudeLinks {
  /** What the new chat is filled in with, and what Copy prompt copies. */
  readonly prompt: string;
  /** Claude Desktop's link, which its documentation describes. */
  readonly app: string;
  /** claude.ai's, for a browser (undocumented), opened in a new tab. */
  readonly browser: string;
}

/**
 * Application `application`'s prompt and links: the prompt from the catalog, the same under every
 * Theme, and URL-encoded whole in each link, so a company named `A&B #1` arrives as written.
 */
export function claudeLinks(
  application: Pick<Application, 'id' | 'company' | 'jobTitle'>,
  t: TFunction<'applications'>,
): ClaudeLinks {
  const prompt = t('tailorWithClaude.prompt', {
    jobTitle: application.jobTitle,
    company: application.company,
    id: application.id,
  });

  const q = encodeURIComponent(prompt);

  return {
    prompt,
    app: `claude://claude.ai/new?q=${q}`,
    browser: `https://claude.ai/new?q=${q}`,
  };
}

/**
 * Whether the device's main pointer is coarse (a phone, a tablet): there Claude opens in the
 * browser, as no link into the mobile app's chat is documented. Without `matchMedia`, it isn't.
 */
export function hasCoarsePointer() {
  // jsdom has no matchMedia, though the DOM's types say every window has one.
  return window.matchMedia?.('(pointer: coarse)').matches ?? false;
}
