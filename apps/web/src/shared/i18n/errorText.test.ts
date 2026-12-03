import { SkillNameTaken, TooManyTags } from '@roundtable/contract';
import { ApiError, errorKeys } from '@roundtable/contract/client';
import i18next from 'i18next';
import { describe, expect, it } from 'vitest';
import { errorText } from './errorText';

// The test setup starts i18next with every catalog, as the app does.
const t = i18next.getFixedT(null, 'errors');

describe('the errors catalog', () => {
  it('has text for every key the contract gives an API error', () => {
    expect(errorKeys.length).toBeGreaterThan(2);

    for (const key of errorKeys) {
      expect(i18next.exists(key, { ns: 'errors' }), key).toBe(true);
    }
  });
});

describe('errorText', () => {
  // Each message differs from its key's text, so showing `message` would fail.
  it("shows an API error's key with its numbers filled in", () => {
    const error = new ApiError('too many tags (for logs)', {
      cause: new TooManyTags(),
      key: 'tooManyTags',
      values: { max: 10 },
    });

    expect(errorText(error, t)).toBe('A round can have at most 10 tags.');
  });

  it('shows the key a taken name picked, archived or not', () => {
    const error = new ApiError('skill name taken (for logs)', {
      cause: new SkillNameTaken({ archived: true }),
      key: 'skillNameTaken.archived',
      values: {},
    });

    expect(errorText(error, t)).toBe(
      'You have an archived skill with that name. Restore it instead.',
    );
  });

  it('shows the generic text for an error that isn’t an API error', () => {
    expect(errorText(new Error('fetch failed: ECONNRESET'), t)).toBe(
      'Something went wrong. Please try again.',
    );
  });
});
