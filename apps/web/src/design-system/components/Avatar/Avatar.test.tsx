import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Avatar, initials } from './Avatar';

describe('initials', () => {
  it.each([
    ['Ada Lovelace', 'AL'],
    ['Ada King Lovelace', 'AL'],
    ['ada', 'A'],
    ['  grace   hopper  ', 'GH'],
    ['Émile Zola', 'ÉZ'],
    ['𝒜da Byron', '𝒜B'],
    ['', ''],
  ])('of %j is %j', (name, expected) => {
    expect(initials(name)).toBe(expected);
  });
});

describe('Avatar', () => {
  it('is read out as the name, with the initials drawn rather than written as text', () => {
    render(<Avatar name="Ada Lovelace" />);

    const avatar = screen.getByRole('img', { name: 'Ada Lovelace' });

    expect(avatar.getAttribute('data-initials')).toBe('AL');
    expect(avatar.textContent).toBe('');
  });
});
