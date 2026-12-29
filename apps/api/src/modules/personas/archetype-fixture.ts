// A small set of Archetype files for the tests of the rules that read them (ADR-0134), so they
// don't break when the owner edits the real lists: retired items, and ids that only a saved row
// could hold (`UNKNOWN`). Tests only.
import type { ArchetypeFiles, FileSkill } from './archetypes/types.js';

/** The fixture's ids, by what each is. */
export const IDS = {
  backend: '0a000000-0000-4000-8000-000000000001',
  frontend: '0a000000-0000-4000-8000-000000000002',
  retiredArchetype: '0a000000-0000-4000-8000-000000000003',
  design: '05000000-0000-4000-8000-000000000001',
  caching: '05000000-0000-4000-8000-000000000011',
  queues: '05000000-0000-4000-8000-000000000012',
  sharding: '05000000-0000-4000-8000-000000000013',
  algorithms: '05000000-0000-4000-8000-000000000002',
  graphs: '05000000-0000-4000-8000-000000000021',
  retiredSkill: '05000000-0000-4000-8000-000000000003',
  underRetired: '05000000-0000-4000-8000-000000000031',
  accessibility: '05000000-0000-4000-8000-000000000004',
  contrast: '05000000-0000-4000-8000-000000000041',
} as const;

/** An id the fixture doesn't have, as a row saved by a release with more in its files would. */
export const UNKNOWN = '0f000000-0000-4000-8000-000000000000';

const skill = (fields: Omit<FileSkill, 'exercises' | 'credits'>): FileSkill => ({
  exercises: [],
  credits: [],
  ...fields,
});

export const FIXTURE: ArchetypeFiles = {
  archetypes: [
    {
      id: IDS.backend,
      name: 'Backend',
      skillIds: [IDS.design, IDS.algorithms, IDS.retiredSkill],
    },
    { id: IDS.frontend, name: 'Frontend', skillIds: [IDS.algorithms] },
    {
      id: IDS.retiredArchetype,
      name: 'Old kind',
      skillIds: [IDS.accessibility],
      retired: true,
    },
  ],
  skills: [
    skill({
      id: IDS.design,
      name: 'System design',
      interviewTypes: ['system_design'],
      // Not in name order: the file's order is kept.
      subskills: [
        { id: IDS.queues, name: 'Queues' },
        { id: IDS.caching, name: 'Caching' },
        { id: IDS.sharding, name: 'Sharding', retired: true },
      ],
    }),
    skill({
      id: IDS.algorithms,
      name: 'Algorithms',
      interviewTypes: ['algorithms', 'coding'],
      subskills: [{ id: IDS.graphs, name: 'Graphs' }],
    }),
    skill({
      id: IDS.retiredSkill,
      name: 'Retired skill',
      interviewTypes: [],
      subskills: [{ id: IDS.underRetired, name: 'Under retired' }],
      retired: true,
    }),
    skill({
      id: IDS.accessibility,
      name: 'Accessibility',
      interviewTypes: [],
      subskills: [{ id: IDS.contrast, name: 'Contrast' }],
    }),
  ],
};
