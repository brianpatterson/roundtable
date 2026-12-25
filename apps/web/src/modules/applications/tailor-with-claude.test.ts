import i18next from 'i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { claudeLinks, hasCoarsePointer } from './tailor-with-claude';

const ID = '00000000-0000-4000-8000-000000000001';

const application = { id: ID, company: 'A&B #1 + "Co"', jobTitle: 'Engineer / Lead?' };

const PROMPT = `Use Roundtable to suggest edits to my resume for Engineer / Lead? at A&B #1 + "Co". (Application ${ID})`;

describe('claudeLinks', () => {
  it('fills the prompt in, with the company and job title as written', () => {
    expect(claudeLinks(application, i18next.getFixedT('en', 'applications')).prompt).toBe(PROMPT);
  });

  it('is the same under every Theme', () => {
    expect(claudeLinks(application, i18next.getFixedT('en-x-fantasy', 'applications')).prompt).toBe(
      PROMPT,
    );
  });

  it('opens Claude Desktop and claude.ai with the prompt encoded whole, which reads back as written', () => {
    const links = claudeLinks(application, i18next.getFixedT('en', 'applications'));
    const app = new URL(links.app);
    const browser = new URL(links.browser);

    expect(links.app).toBe(`claude://claude.ai/new?q=${encodeURIComponent(PROMPT)}`);
    expect(links.browser).toBe(`https://claude.ai/new?q=${encodeURIComponent(PROMPT)}`);
    expect(`${browser.origin}${browser.pathname}`).toBe('https://claude.ai/new');
    // Nothing of the company spills into another parameter or the fragment.
    expect([...browser.searchParams.keys()]).toEqual(['q']);
    expect(browser.hash).toBe('');
    expect(browser.searchParams.get('q')).toBe(PROMPT);
    expect(app.searchParams.get('q')).toBe(PROMPT);
  });
});

describe('hasCoarsePointer', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is false without matchMedia, as in jsdom', () => {
    expect(hasCoarsePointer()).toBe(false);
  });

  it.each([true, false])('asks for a coarse main pointer (%s)', (matches) => {
    const asked: string[] = [];

    vi.stubGlobal('matchMedia', (query: string) => {
      asked.push(query);

      return { matches };
    });

    expect(hasCoarsePointer()).toBe(matches);
    expect(asked).toEqual(['(pointer: coarse)']);
  });
});
