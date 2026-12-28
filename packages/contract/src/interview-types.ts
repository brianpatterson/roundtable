// Interview types (GLOSSARY.md): what a Round tests. A file of its own because the applications
// and personas contracts both need the list (ADR-0137).
import { Schema } from 'effect';

/**
 * Every Interview type, in display order. Fixed, so analytics can compare like with like. The
 * Postgres enum is made from it (apps/api/src/modules/applications/schema.ts): a new type needs a
 * migration, and removing one needs expand/contract (ADR-0014). Responses carry any of them.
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

/**
 * The Interview types a Round can be saved with, and the pickers offer, in the same order. A new
 * type ships in two releases (ADR-0137): the first reads it, and the second, which offers it,
 * deletes this list so every type in `INTERVIEW_TYPES` can be saved.
 */
export const OFFERED_INTERVIEW_TYPES = [
  'recruiter_screen',
  'hiring_manager',
  'coding',
  'system_design',
  'behavioral',
  'take_home',
  'presentation',
  'other',
] as const satisfies readonly InterviewType[];

export const OfferedInterviewType = Schema.Literals(OFFERED_INTERVIEW_TYPES);

export type OfferedInterviewType = typeof OfferedInterviewType.Type;
