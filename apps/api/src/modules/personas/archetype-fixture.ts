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
  designCache: '0e000000-0000-4000-8000-000000000001',
  designQueue: '0e000000-0000-4000-8000-000000000002',
  retiredExercise: '0e000000-0000-4000-8000-000000000003',
  shardTable: '0e000000-0000-4000-8000-000000000004',
  shortestPath: '0e000000-0000-4000-8000-000000000005',
  underRetiredExercise: '0e000000-0000-4000-8000-000000000006',
  checkContrast: '0e000000-0000-4000-8000-000000000007',
} as const;

/** An id the fixture doesn't have, as a row saved by a release with more in its files would. */
export const UNKNOWN = '0f000000-0000-4000-8000-000000000000';

/** System design's credit, the only one in the fixture. */
export const DESIGN_CREDIT = {
  name: 'Some source',
  url: 'https://example.com/source',
  license: 'CC BY 4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
  changes: 'Titles shortened.',
};

const skill = (
  fields: Omit<FileSkill, 'exercises' | 'credits'> &
    Partial<Pick<FileSkill, 'exercises' | 'credits'>>,
): FileSkill => ({
  // Stryker disable next-line ArrayDeclaration: every Skill in the fixture gives its own exercises, which replace this default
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
      exercises: [
        { id: IDS.designCache, title: 'Design a cache', subskillIds: [IDS.caching] },
        {
          id: IDS.designQueue,
          title: 'Design a queue',
          link: 'https://example.com/queue',
          subskillIds: [IDS.queues, IDS.caching],
        },
        {
          id: IDS.retiredExercise,
          title: 'Retired exercise',
          subskillIds: [IDS.caching],
          retired: true,
        },
        // Names only a retired subskill, so it's never available.
        { id: IDS.shardTable, title: 'Shard a table', subskillIds: [IDS.sharding] },
      ],
      credits: [DESIGN_CREDIT],
    }),
    skill({
      id: IDS.algorithms,
      name: 'Algorithms',
      interviewTypes: ['algorithms', 'coding'],
      subskills: [{ id: IDS.graphs, name: 'Graphs' }],
      exercises: [{ id: IDS.shortestPath, title: 'Shortest path', subskillIds: [IDS.graphs] }],
    }),
    skill({
      id: IDS.retiredSkill,
      name: 'Retired skill',
      interviewTypes: [],
      subskills: [{ id: IDS.underRetired, name: 'Under retired' }],
      exercises: [
        { id: IDS.underRetiredExercise, title: 'Under retired', subskillIds: [IDS.underRetired] },
      ],
      retired: true,
    }),
    skill({
      id: IDS.accessibility,
      name: 'Accessibility',
      interviewTypes: [],
      subskills: [{ id: IDS.contrast, name: 'Contrast' }],
      exercises: [{ id: IDS.checkContrast, title: 'Check contrast', subskillIds: [IDS.contrast] }],
    }),
  ],
};
