import { sql, type AnyColumn, type SQL } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  DOCUMENT_KINDS,
  MAX_DOCUMENT_TEXT,
  MAX_PERSONA_NAME,
  MAX_SKILL_NAME,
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
    // When it was archived; null while active. Restoring clears it.
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    // One Skill per name per user, ignoring case. Every query filters by user, so it serves the
    // list and the count too.
    uniqueIndex('skills_user_id_name_key').on(t.userId, nameKey(t.name)),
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
