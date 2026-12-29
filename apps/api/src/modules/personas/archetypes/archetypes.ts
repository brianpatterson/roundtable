import { ACCESSIBILITY } from './accessibility.js';
import { ALGORITHMS } from './algorithms.js';
import { BACKEND_SYSTEM_DESIGN } from './backend-system-design.js';
import { BEHAVIORAL } from './behavioral.js';
import { COMPONENT_DESIGN } from './component-design.js';
import { DATABASES } from './databases.js';
import { FRONTEND_SYSTEM_DESIGN } from './frontend-system-design.js';
import { LOW_LEVEL_DESIGN } from './low-level-design.js';
import { SECURITY } from './security.js';
import type { FileArchetype } from './types.js';

/** The kinds of candidate Roundtable describes, each with the Skills it calls for. */
export const ARCHETYPES: readonly FileArchetype[] = [
  {
    id: 'a9ea6d94-d895-4440-993f-9e2ae9bec1d4',
    name: 'Frontend engineer',
    skillIds: [
      ALGORITHMS.id,
      FRONTEND_SYSTEM_DESIGN.id,
      COMPONENT_DESIGN.id,
      ACCESSIBILITY.id,
      SECURITY.id,
      BEHAVIORAL.id,
    ],
  },
  {
    id: '5a195f05-cdd5-4ca6-89b1-07e181d8c0dc',
    name: 'Backend engineer',
    skillIds: [
      ALGORITHMS.id,
      BACKEND_SYSTEM_DESIGN.id,
      LOW_LEVEL_DESIGN.id,
      DATABASES.id,
      SECURITY.id,
      BEHAVIORAL.id,
    ],
  },
];
