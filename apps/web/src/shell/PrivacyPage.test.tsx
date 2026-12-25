import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { en } from './en';
import { enFantasy } from './en.fantasy';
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
