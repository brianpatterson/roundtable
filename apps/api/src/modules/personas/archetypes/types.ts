// The shape of the Archetype files (ADR-0134): the Archetypes, Skills, subskills and Exercises that
// ship with the app. Every `id` is a permanent UUID, since users' rows name it: a rename keeps it,
// and an item that's dropped is marked `retired` and stays in its file.
import type { InterviewType } from '@roundtable/contract';

export interface FileSubskill {
  readonly id: string;
  readonly name: string;
  readonly retired?: true;
}

/** Something to do to practice. Never the question's text, only its title and where it is. */
export interface FileExercise {
  readonly id: string;
  readonly title: string;
  readonly link?: string;
  /** The one to three subskills it's best for, all of the Skill whose file it's in. */
  readonly subskillIds: readonly string[];
  readonly retired?: true;
}

/** Whose work a Skill's lists draw on, shown on its page. The full notices are in `NOTICES.md`. */
export interface FileCredit {
  readonly name: string;
  readonly url: string;
  readonly license: string;
  readonly licenseUrl: string;
  /** What we changed, which CC BY asks us to say. */
  readonly changes: string;
}

export interface FileSkill {
  readonly id: string;
  readonly name: string;
  /** The Interview types that test it, or none. */
  readonly interviewTypes: readonly InterviewType[];
  /** In display order. */
  readonly subskills: readonly FileSubskill[];
  /** From easiest to hardest; Algorithms goes by topic first, in the order of its subskills. */
  readonly exercises: readonly FileExercise[];
  readonly credits: readonly FileCredit[];
  readonly retired?: true;
}

export interface FileArchetype {
  readonly id: string;
  readonly name: string;
  readonly skillIds: readonly string[];
  readonly retired?: true;
}

export interface ArchetypeFiles {
  readonly archetypes: readonly FileArchetype[];
  readonly skills: readonly FileSkill[];
}
