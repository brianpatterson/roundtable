import { render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { describe, expect, it } from 'vitest';
import { round } from '../../shared/testing/fake-api';
import {
  draftOf,
  EMPTY_SCHEDULE,
  type ScheduleDraft,
  type ScheduleKind,
  ScheduleFields,
  scheduleOf,
} from './Schedule';

const t = i18next.getFixedT(null, 'applications');

// The tests run in America/Los_Angeles (vite.config.ts): UTC−8 on these November dates.
describe('a Round’s schedule, ready to edit', () => {
  it('leaves the duration empty for a start without one, so saving it sends just the start', () => {
    const draft = draftOf(round({ startsAt: new Date('2026-11-25T18:00:00.000Z') }));

    expect(draft).toEqual({
      kind: 'time',
      startsAt: '2026-11-25T10:00',
      durationMinutes: '',
      dueOn: '',
    });
    expect(scheduleOf(draft, t)).toEqual({
      ok: true,
      schedule: { startsAt: new Date('2026-11-25T18:00:00.000Z') },
    });
  });
});

describe('what a schedule asks the API for', () => {
  it('says to enter the start when it isn’t a date and time', () => {
    const draft: ScheduleDraft = { ...EMPTY_SCHEDULE, kind: 'time', startsAt: 'not a date' };

    expect(scheduleOf(draft, t)).toEqual({
      ok: false,
      error: 'Enter the date and time it starts.',
    });
  });
});

const renderFields = (kind: ScheduleKind) =>
  render(<ScheduleFields draft={{ ...EMPTY_SCHEDULE, kind }} onChange={() => {}} />);

describe('the schedule’s fields', () => {
  it.each([
    ['none', []],
    ['time', ['Starts', 'Duration (minutes)']],
    ['due', ['Due date']],
  ] satisfies [ScheduleKind, string[]][])(
    'shows only the fields of the kind picked: %s',
    (kind, labels) => {
      renderFields(kind);

      const shown = ['Starts', 'Duration (minutes)', 'Due date'].filter(
        (label) => screen.queryByLabelText(label) !== null,
      );

      expect(shown).toEqual(labels);
    },
  );

  it('says the duration is optional', async () => {
    renderFields('time');

    const optional = screen.getByText('Optional');

    await waitFor(() =>
      expect(
        screen.getByLabelText('Duration (minutes)').getAttribute('aria-describedby'),
      ).toContain(optional.id),
    );
  });
});
