import { sql, type AnyColumn, type SQL } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  DOCUMENT_KINDS,
  MAX_DOCUMENT_TEXT,
  MAX_EXERCISE_LINK,
  MAX_EXERCISE_NOTE,
  MAX_EXERCISE_TITLE,
  MAX_PERSONA_NAME,
  MAX_SKILL_NAME,
  MAX_SUGGESTION_JOB_QUOTE,
  MAX_SUGGESTION_PASSAGE,
  MAX_SUGGESTION_REASON,
  MAX_SUGGESTION_REPLACEMENT,
  MAX_VERSION_LABEL,
} from '@roundtable/contract';
import { timestamps } from '../../platform/database/columns.js';
import { users } from '../identity/index.js';

/**
 * What makes two names the same one, for Skills and Personas alike: their lower case. The contract
 * trims them first. The unique indexes are built on it, and a query looking for the row a name
 * collides with uses the same expression, so names are compared in one way only.
 */
export const nameKey = (name: SQL | AnyColumn) => sql`lower(${name})`;

// The skill library (GLOSSARY.md): the Skills a user practices. Archived, never deleted: prep
// tasks refer to them by id (ADR-0044 rule 3). They go with the account, through the foreign key
// to users (ADR-0044 rule 2).
export const skills = pgTable(
  'skills',
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    // The Skill this one is a subskill of; null for a top-level Skill. A plain id with no foreign
    // key, since it may name an item of the Archetype files (ADR-0138). Never changes.
    parentId: uuid('parent_id'),
    // The inherited Skill or subskill this one stands for, when the user said they're the same
    // (ADR-0138's Matching); null for none. A plain id of an item of the Archetype files, so no
    // foreign key: one the files don't have does nothing.
    standsFor: uuid('stands_for'),
    // When it was archived; null while active. Restoring clears it.
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    // Every query filters by user: it serves the list, the tree and the count.
    index('skills_user_id_idx').on(t.userId),
    // One name per place per user, ignoring case: once at the top, and once under each Skill. A
    // subskill can have a top-level Skill's name, or another Skill's subskill's.
    uniqueIndex('skills_user_id_top_name_key')
      .on(t.userId, nameKey(t.name))
      .where(sql`${t.parentId} is null`),
    uniqueIndex('skills_user_id_parent_id_name_key')
      .on(t.userId, t.parentId, nameKey(t.name))
      .where(sql`${t.parentId} is not null`),
    // At most one of a user's Skills stands for each inherited one. Per user, since inherited ids
    // are the same for everyone.
    uniqueIndex('skills_user_id_stands_for_key')
      .on(t.userId, t.standsFor)
      .where(sql`${t.standsFor} is not null`),
    check(
      'skills_name_check',
      sql`char_length(${t.name}) between 1 and ${sql.raw(String(MAX_SKILL_NAME))}`,
    ),
  ],
);

// Personas (GLOSSARY.md): the kinds of candidate a user applies as. Shaped like skills: archived,
// never deleted, since Applications refer to them by id (ADR-0044 rule 3), and gone with the
// account through the foreign key to users (ADR-0044 rule 2).
export const personas = pgTable(
  'personas',
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    // When it was archived; null while active. Restoring clears it.
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    // One Persona per name per user, ignoring case; it serves the list and the count too.
    uniqueIndex('personas_user_id_name_key').on(t.userId, nameKey(t.name)),
    check(
      'personas_name_check',
      sql`char_length(${t.name}) between 1 and ${sql.raw(String(MAX_PERSONA_NAME))}`,
    ),
  ],
);

// The Skills each Persona needs. Both sides are this module's, so both are real foreign keys, and
// a Persona's links go with it (and so with the account).
export const personaSkills = pgTable(
  'persona_skills',
  {
    personaId: uuid('persona_id')
      .notNull()
      .references(() => personas.id, { onDelete: 'cascade' }),
    skillId: uuid('skill_id')
      .notNull()
      .references(() => skills.id, { onDelete: 'cascade' }),
    createdAt: timestamps.createdAt,
  },
  (t) => [
    primaryKey({ columns: [t.personaId, t.skillId] }),
    // For the foreign key from skills: Postgres doesn't index the referencing side itself.
    index('persona_skills_skill_id_idx').on(t.skillId),
  ],
);

// The Archetypes each Persona is based on (ADR-0134). `archetype_id` names an item of the Archetype
// files, so it's a plain id: one the files no longer have is kept, and does nothing (ADR-0138). A
// Persona's go with it, and so with the account.
export const personaArchetypes = pgTable(
  'persona_archetypes',
  {
    personaId: uuid('persona_id')
      .notNull()
      .references(() => personas.id, { onDelete: 'cascade' }),
    archetypeId: uuid('archetype_id').notNull(),
  },
  (t) => [primaryKey({ columns: [t.personaId, t.archetypeId] })],
);

// The inherited Skills and subskills each Persona hides (ADR-0138). `skill_id` names an item of the
// Archetype files, so it's a plain id. A hide is kept when the Persona stops using the Archetype
// that holds it, and does nothing until it's based on it again. They go with their Persona.
export const personaHiddenSkills = pgTable(
  'persona_hidden_skills',
  {
    personaId: uuid('persona_id')
      .notNull()
      .references(() => personas.id, { onDelete: 'cascade' }),
    skillId: uuid('skill_id').notNull(),
  },
  (t) => [primaryKey({ columns: [t.personaId, t.skillId] })],
);

// The user's own Exercises (GLOSSARY.md): things to do to practice Skills. Archived, never
// deleted, and gone with the account through the foreign key to users (ADR-0044 rule 2). The
// Archetype files' Exercises aren't stored: they're read from the files. `skill_ids` are plain ids
// of Skills and subskills, the user's own or the files', so no foreign key (ADR-0138); how many
// there are is kept by the contract alone, as a Round's Tags are.
export const exercises = pgTable(
  'exercises',
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text().notNull(),
    // Null when it has none.
    link: text(),
    // Null when it has none; kept as sent, and a blank one is none.
    note: text(),
    skillIds: uuid('skill_ids').array().notNull(),
    // When it was archived; null while active. Restoring clears it.
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    // Every query filters by user, and lists in the order they were added; it serves the count too.
    index('exercises_user_id_created_at_idx').on(t.userId, t.createdAt),
    check(
      'exercises_title_check',
      sql`char_length(${t.title}) between 1 and ${sql.raw(String(MAX_EXERCISE_TITLE))}`,
    ),
    check(
      'exercises_link_check',
      sql`char_length(${t.link}) between 1 and ${sql.raw(String(MAX_EXERCISE_LINK))}`,
    ),
    check(
      'exercises_note_check',
      sql`char_length(${t.note}) between 1 and ${sql.raw(String(MAX_EXERCISE_NOTE))}`,
    ),
  ],
);

export const documentKind = pgEnum('document_kind', DOCUMENT_KINDS);

// A Persona's Documents (GLOSSARY.md): one draft of each kind. A row exists only once the draft is
// first saved, at revision 1; before that it reads as the empty draft at revision 0. It goes with
// its Persona, and so with the account.
export const documents = pgTable(
  'documents',
  {
    personaId: uuid('persona_id')
      .notNull()
      .references(() => personas.id, { onDelete: 'cascade' }),
    kind: documentKind().notNull(),
    text: text().notNull(),
    // One more on each save: a save names the one it was edited from, or it's refused.
    revision: integer().notNull(),
    ...timestamps,
  },
  (t) => [
    primaryKey({ columns: [t.personaId, t.kind] }),
    check(
      'documents_text_check',
      sql`char_length(${t.text}) <= ${sql.raw(String(MAX_DOCUMENT_TEXT))}`,
    ),
    check('documents_revision_check', sql`${t.revision} >= 1`),
  ],
);

// A Document's Versions (GLOSSARY.md): its draft frozen, numbered from 1 for each Document. Never
// changed or deleted while the Persona exists; they go with it, and so with the account.
export const documentVersions = pgTable(
  'document_versions',
  {
    id: uuid().primaryKey().defaultRandom(),
    personaId: uuid('persona_id')
      .notNull()
      .references(() => personas.id, { onDelete: 'cascade' }),
    kind: documentKind().notNull(),
    number: integer().notNull(),
    // Null when it has none; the contract trims it, and a blank one is none.
    label: text(),
    text: text().notNull(),
    createdAt: timestamps.createdAt,
  },
  (t) => [
    // One Version per number per Document. It serves the list, newest first, and the latest too.
    uniqueIndex('document_versions_persona_id_kind_number_key').on(t.personaId, t.kind, t.number),
    check('document_versions_number_check', sql`${t.number} >= 1`),
    check(
      'document_versions_label_check',
      sql`char_length(${t.label}) between 1 and ${sql.raw(String(MAX_VERSION_LABEL))}`,
    ),
    check(
      'document_versions_text_check',
      sql`char_length(${t.text}) between 1 and ${sql.raw(String(MAX_DOCUMENT_TEXT))}`,
    ),
  ],
);

// Forks (GLOSSARY.md): an Application's own copy of a Version, tailored for that company, stored
// whole (ADR-0092). `application_id` is the applications module's: an opaque owner key personas
// files and finds Forks by but never resolves, so it has no foreign key (ADR-0044 rule 4), and
// applications deletes an Application's Forks after the Application. Whose a Fork is goes through
// its Persona; one whose Persona isn't its Application's is a stray, which lookups ignore. A Fork
// goes with its Persona, and so with the account.
export const documentForks = pgTable(
  'document_forks',
  {
    id: uuid().primaryKey().defaultRandom(),
    applicationId: uuid('application_id').notNull(),
    personaId: uuid('persona_id')
      .notNull()
      .references(() => personas.id, { onDelete: 'cascade' }),
    // The Version it was tailored from. Versions go only with their Persona, and so does the Fork.
    versionId: uuid('version_id')
      .notNull()
      .references(() => documentVersions.id),
    kind: documentKind().notNull(),
    text: text().notNull(),
    // One more on each save, as a Document's draft: a save names the one it was edited from.
    revision: integer().notNull(),
    // When it was sent with its Application: null until then. Set by `freezeForSend`, cleared when
    // the Application moves back to saved; while it's set, the Fork can't change (ADR-0092).
    sentAt: timestamp('sent_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    // One Fork of each kind per Application, strays included: tailoring replaces a stray.
    uniqueIndex('document_forks_application_id_kind_key').on(t.applicationId, t.kind),
    // For the foreign keys: Postgres doesn't index the referencing side itself.
    index('document_forks_persona_id_idx').on(t.personaId),
    index('document_forks_version_id_idx').on(t.versionId),
    check(
      'document_forks_text_check',
      sql`char_length(${t.text}) <= ${sql.raw(String(MAX_DOCUMENT_TEXT))}`,
    ),
    check('document_forks_revision_check', sql`${t.revision} >= 1`),
  ],
);

// Suggestions (GLOSSARY.md, ADR-0124): edits the user's Claude proposes to a Fork, pending until
// the user decides them or they expire. Each goes with its Fork. Every write to a Fork's
// Suggestions or their records takes the Fork's row first, then these, then the records.
export const suggestions = pgTable(
  'suggestions',
  {
    id: uuid().primaryKey().defaultRandom(),
    forkId: uuid('fork_id')
      .notNull()
      .references(() => documentForks.id, { onDelete: 'cascade' }),
    passage: text().notNull(),
    replacement: text().notNull(),
    reason: text().notNull(),
    // Null when it quoted nothing.
    jobQuote: text('job_quote'),
    newClaim: boolean('new_claim').notNull(),
    // Its place in the call that made it, from 0: those made together share `created_at`.
    ordinal: smallint().notNull(),
    // The pending Suggestion it replaced (ADR-0129), and what that one said: all three null when it
    // replaced none. The id has no foreign key, as the replaced one is deleted. Only
    // `Suggestions.create` writes them, all set or all null.
    replacedId: uuid('replaced_id'),
    replacedPassage: text('replaced_passage'),
    replacedReplacement: text('replaced_replacement'),
    // Whether its `jobQuote` was checked against the user's own Job description (ADR-0129): false
    // only for a quote saved while there was none to check it against, or only one Claude saved.
    // Never changes after. Defaulted, so the release before it still inserts, as checked.
    jobQuoteChecked: boolean('job_quote_checked').notNull().default(true),
    createdAt: timestamps.createdAt,
  },
  (t) => [
    index('suggestions_fork_id_idx').on(t.forkId),
    check('suggestions_ordinal_check', sql`${t.ordinal} >= 0`),
    check(
      'suggestions_passage_check',
      sql`char_length(${t.passage}) between 1 and ${sql.raw(String(MAX_SUGGESTION_PASSAGE))}`,
    ),
    check(
      'suggestions_replacement_check',
      sql`char_length(${t.replacement}) <= ${sql.raw(String(MAX_SUGGESTION_REPLACEMENT))}`,
    ),
    check(
      'suggestions_reason_check',
      sql`char_length(${t.reason}) between 1 and ${sql.raw(String(MAX_SUGGESTION_REASON))}`,
    ),
    check(
      'suggestions_job_quote_check',
      sql`char_length(${t.jobQuote}) between 1 and ${sql.raw(String(MAX_SUGGESTION_JOB_QUOTE))}`,
    ),
  ],
);

/**
 * How a Suggestion left: accepted alone or through Accept all, dismissed, deleted unanswered, or
 * replaced by a new one from the user's Claude (ADR-0129).
 */
export const SUGGESTION_OUTCOMES = [
  'accepted',
  'accepted_all',
  'dismissed',
  'expired',
  'replaced',
] as const;

export const suggestionOutcome = pgEnum('suggestion_outcome', SUGGESTION_OUTCOMES);

// A Suggestion record (ADR-0124): one per Suggestion, written with it and closed with its outcome,
// holding none of its text. `id` is its Suggestion's, with no foreign key, so it outlives the
// Suggestion, its Fork and its Application; it goes with the account. A user keeps at most
// `MAX_SUGGESTION_RECORDS` decided ones (suggestions.ts).
export const suggestionRecords = pgTable(
  'suggestion_records',
  {
    id: uuid().primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: documentKind().notNull(),
    newClaim: boolean('new_claim').notNull(),
    // Whether it quoted the Job description.
    quotedJob: boolean('quoted_job').notNull(),
    // In UTF-16 code units, as JavaScript's `.length` counts them.
    passageLength: integer('passage_length').notNull(),
    replacementLength: integer('replacement_length').notNull(),
    // The Suggestion's own `created_at`.
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    // Both null while it's pending.
    outcome: suggestionOutcome(),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
  },
  (t) => [
    // The cap's count and delete, by user and newest decided first.
    index('suggestion_records_user_id_decided_at_idx').on(t.userId, t.decidedAt),
    check(
      'suggestion_records_decided_check',
      sql`(${t.outcome} is null) = (${t.decidedAt} is null)`,
    ),
  ],
);
