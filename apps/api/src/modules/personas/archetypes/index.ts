// The Archetype files (ADR-0134): every Archetype and Skill that ships with the app.
import { ACCESSIBILITY } from './accessibility.js';
import { ALGORITHMS } from './algorithms.js';
import { ARCHETYPES } from './archetypes.js';
import { BACKEND_SYSTEM_DESIGN } from './backend-system-design.js';
import { BEHAVIORAL } from './behavioral.js';
import { COMPONENT_DESIGN } from './component-design.js';
import { DATABASES } from './databases.js';
import { FRONTEND_SYSTEM_DESIGN } from './frontend-system-design.js';
import { LOW_LEVEL_DESIGN } from './low-level-design.js';
import { SECURITY } from './security.js';
import type { ArchetypeFiles } from './types.js';

export type * from './types.js';

export const ARCHETYPE_FILES: ArchetypeFiles = {
  archetypes: ARCHETYPES,
  skills: [
    ALGORITHMS,
    BEHAVIORAL,
    SECURITY,
    FRONTEND_SYSTEM_DESIGN,
    COMPONENT_DESIGN,
    ACCESSIBILITY,
    BACKEND_SYSTEM_DESIGN,
    LOW_LEVEL_DESIGN,
    DATABASES,
  ],
};
