// Interview types (GLOSSARY.md): what a Round tests. A file of its own because the applications
// and personas contracts both need the list (ADR-0137).
import { Schema } from 'effect';

/**
 * Every Interview type, in display order. Fixed, so analytics can compare like with like. The
 * Postgres enum is made from it (apps/api/src/modules/applications/schema.ts): a new type needs a
 * migration, and removing one needs expand/contract (ADR-0014). A new one ships in two releases,
 * read first and saved second (ADR-0137): every one here can be saved now.
 */
export const INTERVIEW_TYPES = [
  'recruiter_screen',
  'hiring_manager',
  'coding',
  'algorithms',
  'low_level_design',
  'system_design',
  'behavioral',
  'take_home',
  'presentation',
  'other',
] as const;

export const InterviewType = Schema.Literals(INTERVIEW_TYPES);

export type InterviewType = typeof InterviewType.Type;
