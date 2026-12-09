import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createSnackbars } from '../../design-system';
import { Providers, createQueryClient } from '../Providers';
import { FantasySignedOutFrame } from './FantasySignedOutFrame';

// Rendered directly, the Frame alone; `App.test.tsx` shows it from the cached Theme.
const renderFrame = () => {
  const snackbars = createSnackbars();

  return render(
    <Providers snackbars={snackbars} queryClient={createQueryClient(snackbars)}>
      <FantasySignedOutFrame>
        <h2>Sign in</h2>
      </FantasySignedOutFrame>
    </Providers>,
  );
};

describe("Fantasy's signed-out Frame", () => {
  it('shows the brand above the page, and Report a problem inside the page, under it', () => {
    renderFrame();

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Roundtable');

    const main = screen.getByRole('main');

    expect(within(main).getByRole('heading', { name: 'Sign in', level: 2 })).toBeDefined();
    expect(within(main).getByRole('button', { name: 'Report a problem' })).toBeDefined();
  });

  it('sits at the round table, the Agenda’s Scene, hidden from screen readers', () => {
    const { container } = renderFrame();
    const scene = container.querySelector('[data-scene]');

    expect(scene?.getAttribute('data-scene')).toBe('round-table');
    expect(scene?.getAttribute('aria-hidden')).toBe('true');
  });
});
