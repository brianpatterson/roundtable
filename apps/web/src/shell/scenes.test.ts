import { describe, expect, it } from 'vitest';
import { sceneFor } from './scenes';

describe('sceneFor', () => {
  it('gives the round table to the Agenda and to any route not listed', () => {
    expect(sceneFor('/')).toEqual({ name: 'round-table', zoom: false });
    expect(sceneFor('/no-such-page')).toEqual({ name: 'round-table', zoom: false });
    // A route that only starts with a listed one's letters isn't under it.
    expect(sceneFor('/applicationsx')).toEqual({ name: 'round-table', zoom: false });
    expect(sceneFor('/personas-old')).toEqual({ name: 'round-table', zoom: false });
  });

  it('gives the map room to the Applications, and closer in to every route under them', () => {
    expect(sceneFor('/applications')).toEqual({ name: 'map-room', zoom: false });
    expect(sceneFor('/applications/42')).toEqual({ name: 'map-room', zoom: true });
    expect(sceneFor('/applications/42/documents/resume/compare')).toEqual({
      name: 'map-room',
      zoom: true,
    });
  });

  it('gives the armory to the Personas, every route under them, and the Versions', () => {
    expect(sceneFor('/personas')).toEqual({ name: 'armory', zoom: false });
    expect(sceneFor('/personas/7/documents/resume')).toEqual({ name: 'armory', zoom: false });
    expect(sceneFor('/versions/3')).toEqual({ name: 'armory', zoom: false });
    expect(sceneFor('/versions/3/compare/4')).toEqual({ name: 'armory', zoom: false });
  });

  it('gives the armory to the Skills page and each Skill’s page, as the Personas’', () => {
    expect(sceneFor('/skills')).toEqual({ name: 'armory', zoom: false });
    expect(sceneFor('/skills/5')).toEqual({ name: 'armory', zoom: false });
    expect(sceneFor('/skills-old')).toEqual({ name: 'round-table', zoom: false });
  });
});
