import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Roundel } from './Roundel';

const svg = (container: HTMLElement) => container.querySelector('svg');

describe('Roundel', () => {
  it('is decorative: hidden from screen readers and never focused', () => {
    const { container } = render(<Roundel />);

    expect(svg(container)?.getAttribute('aria-hidden')).toBe('true');
    expect(svg(container)?.getAttribute('focusable')).toBe('false');
  });

  it('is 32px square unless given a size', () => {
    const { container, rerender } = render(<Roundel />);

    expect([svg(container)?.getAttribute('width'), svg(container)?.getAttribute('height')]).toEqual(
      ['32', '32'],
    );

    rerender(<Roundel size={40} />);

    expect([svg(container)?.getAttribute('width'), svg(container)?.getAttribute('height')]).toEqual(
      ['40', '40'],
    );
  });

  it('parts its ring gules and or: the or ring dashed into 24 equal places', () => {
    const { container } = render(<Roundel />);
    const dashed = container.querySelector('circle[stroke-dasharray]');
    const radius = Number(dashed?.getAttribute('r'));
    const [dash, gap] = (dashed?.getAttribute('stroke-dasharray') ?? '').split(' ').map(Number);

    expect(dash).toBe(gap);
    expect((dash ?? 0) * 24).toBeCloseTo(2 * Math.PI * radius);
  });
});
