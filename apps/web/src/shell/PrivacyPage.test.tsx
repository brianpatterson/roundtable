import { render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { describe, expect, it } from 'vitest';
import { en } from './en';
import { enFantasy } from './en.fantasy';
import { FANTASY_LANGUAGE } from './i18n';
import { PrivacyPage } from './PrivacyPage';

// The privacy page (ADR-0096): every part of it is something a reader deciding whether to sign up
// or connect an app needs, so each heading and each statement must show. The long statements are
// read from the English catalog rather than copied here.
const page = en.privacyPage;

describe('PrivacyPage', () => {
  it('heads the page and each of its parts', () => {
    render(<PrivacyPage />);

    expect(screen.getByRole('heading', { level: 2, name: 'Privacy' })).toBeDefined();
    expect(
      screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent),
    ).toEqual([
      'What Roundtable keeps',
      'Who else handles it',
      'Connecting an AI app',
      'Questions, or deleting your data',
    ]);
  });

  it('says what it keeps, how it connects to AI apps, and how to ask or delete', () => {
    render(<PrivacyPage />);

    for (const text of [
      page.intro,
      page.keeps.body,
      page.connect.reads,
      page.connect.injection,
      page.connect.records,
      page.contact.body,
    ]) {
      expect(screen.getByText(text)).toBeDefined();
    }
  });

  // Fantasy overrides the statement, so both say what a connected app may now do (ADR-0129).
  it.each([
    ['English', en.privacyPage.connect.records],
    ['Fantasy', enFantasy.privacyPage.connect.records],
  ])('says in %s that a connected app may also replace a suggestion', (_, records) => {
    expect(records).toContain(
      'The app may also replace a suggestion you haven’t decided with a new one on the same passage',
    );
    expect(records).toContain('the app replaces it');
  });

  // A connected app may now save a missing Job description, and opens job links itself (ADR-0129).
  // Fantasy, the default Theme, overrides `reads` in its own words, and reads `injection` as is.
  it.each([
    [
      'en',
      'It can also save a job’s description when you haven’t. It can’t change a description that’s already there, your documents or an application’s status.',
    ],
    [
      FANTASY_LANGUAGE,
      'It can also save a quest’s job description when you haven’t. It can’t change a description that’s already there, your documents or a quest’s status.',
    ],
  ])(
    'says in %s what else a connected app may change, and what a posting could try',
    async (language, reads) => {
      await i18next.changeLanguage(language);
      render(<PrivacyPage />);

      const shown = (words: string) =>
        screen.getByText(
          (_, element) => element?.tagName === 'P' && (element.textContent ?? '').includes(words),
        );

      expect(shown(reads)).toBeDefined();
      expect(screen.queryByText(/It can’t change anything else\./)).toBeNull();

      for (const words of [
        'whether you paste it or the app opens a job’s link itself',
        'a posting could try to make the app send what it read elsewhere, by opening an address that holds it',
        'so save links and paste postings only from sources you trust',
      ]) {
        expect(shown(words)).toBeDefined();
      }
    },
  );

  it('lists everyone else who handles the data, in order', () => {
    render(<PrivacyPage />);

    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      page.others.hosting,
      page.others.email,
      page.others.errors,
      page.others.signIn,
      page.others.reports,
    ]);
  });
});
