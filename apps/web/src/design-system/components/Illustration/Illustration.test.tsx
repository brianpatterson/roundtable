import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Illustration } from './Illustration';

describe('Illustration', () => {
  it('draws its slot, hidden from screen readers', () => {
    const { container } = render(<Illustration name="not-found" />);
    const frame = container.firstElementChild;

    expect(frame?.getAttribute('data-illustration')).toBe('not-found');
    expect(frame?.getAttribute('aria-hidden')).toBe('true');
    expect(frame?.querySelector('svg')).not.toBeNull();
  });
});
