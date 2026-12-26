import { describe, expect, it } from 'vitest';
import { application, persona } from '../../shared/testing/fake-api';
import { defaultPersonaId } from './persona';

const day = (date: string) => new Date(`${date}T12:00:00.000Z`);

describe('defaultPersonaId', () => {
  const backend = persona({ name: 'Backend engineer' });
  const platform = persona({ name: 'Platform engineer' });
  const designer = persona({ name: 'Designer', archivedAt: day('2026-12-01') });

  it('picks the Persona of the Application created last', () => {
    const applications = [
      application({ personaId: backend.id, createdAt: day('2026-12-01'), appliedAt: null }),
      application({ personaId: platform.id, createdAt: day('2026-12-03'), appliedAt: null }),
      application({ personaId: backend.id, createdAt: day('2026-12-02'), appliedAt: null }),
    ];

    expect(defaultPersonaId(applications, [backend, platform])).toBe(platform.id);
  });

  it('counts when an Application was sent, if that’s later than when it was created', () => {
    const applications = [
      application({
        personaId: backend.id,
        createdAt: day('2026-12-01'),
        appliedAt: day('2026-12-05'),
      }),
      application({ personaId: platform.id, createdAt: day('2026-12-03'), appliedAt: null }),
    ];

    expect(defaultPersonaId(applications, [backend, platform])).toBe(backend.id);
  });

  it('counts when an Application was created, if that’s later than when it was sent', () => {
    const applications = [
      application({
        personaId: backend.id,
        createdAt: day('2026-12-04'),
        appliedAt: day('2026-12-01'),
      }),
      application({
        personaId: platform.id,
        createdAt: day('2026-12-03'),
        appliedAt: day('2026-12-03'),
      }),
    ];

    expect(defaultPersonaId(applications, [backend, platform])).toBe(backend.id);
  });

  it('skips Applications whose Persona is archived, gone or none', () => {
    const applications = [
      application({ personaId: backend.id, createdAt: day('2026-12-01'), appliedAt: null }),
      application({ personaId: designer.id, createdAt: day('2026-12-05'), appliedAt: null }),
      application({
        personaId: crypto.randomUUID(),
        createdAt: day('2026-12-06'),
        appliedAt: null,
      }),
      application({ personaId: null, createdAt: day('2026-12-07'), appliedAt: null }),
    ];

    expect(defaultPersonaId(applications, [backend, platform, designer])).toBe(backend.id);
  });

  it('picks the only active Persona when no Application has an active one', () => {
    const applications = [
      application({ personaId: designer.id }),
      application({ personaId: null }),
    ];

    expect(defaultPersonaId(applications, [designer, platform])).toBe(platform.id);
    expect(defaultPersonaId([], [platform])).toBe(platform.id);
  });

  it('picks none with two or more active Personas and no Application using one', () => {
    expect(defaultPersonaId([application({ personaId: null })], [backend, platform])).toBeNull();
  });

  it('picks none without an active Persona', () => {
    expect(defaultPersonaId([application({ personaId: designer.id })], [designer])).toBeNull();
    expect(defaultPersonaId([], [])).toBeNull();
  });
});
