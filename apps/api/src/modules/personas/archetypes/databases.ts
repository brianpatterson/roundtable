import type { FileSkill, FileSubskill } from './types.js';

/** Its subskills in display order, by the name the Exercises below use for them. */
const subskills = {
  modeling: { id: '49b06cfc-0779-48aa-ba1c-8efe290a514c', name: 'Data modeling' },
  queries: { id: '81fa577b-c0c9-4651-84cf-099d99f09dd3', name: 'SQL queries' },
  indexes: { id: 'd8c1b0f2-c12b-4513-8dc1-f50fd0f827c3', name: 'Indexes and query plans' },
  transactions: { id: '1aa64fec-8e75-4c69-b475-75aaff35d0fb', name: 'Transactions and locking' },
  storage: { id: '9455534f-554f-49c9-aaac-54c811adc37e', name: 'Storage engines' },
  scaling: { id: '39f45c8d-cbbe-4bb3-ba38-a47311508da2', name: 'Replication and partitioning' },
  choosing: { id: '09566f47-0958-4048-b480-532f80e81cfd', name: 'Choosing a database' },
  operations: { id: '72ebdd60-8e67-48a5-9d6d-4dc45d344ead', name: 'Migrations and backups' },
} as const satisfies Record<string, FileSubskill>;

export const DATABASES: FileSkill = {
  id: 'a0edf405-d00d-4383-9b9f-dbe1c9d13f19',
  name: 'Databases',
  interviewTypes: [],
  subskills: Object.values(subskills),
  // From easiest to hardest: the app keeps this order.
  exercises: [
    {
      id: '753929a9-3175-40f1-8edd-f2510c73b586',
      title: 'Write joins and subqueries',
      link: 'https://pgexercises.com/questions/joins/',
      subskillIds: [subskills.queries.id],
    },
    {
      id: 'cbe2c921-8874-4bf6-8625-0868dc01a96b',
      title: 'Model customers, orders and products in third normal form',
      subskillIds: [subskills.modeling.id],
    },
    {
      id: 'a3e6026c-c1a0-4d55-91b1-2a79bccde437',
      title: 'Write aggregates and window functions',
      link: 'https://pgexercises.com/questions/aggregates/',
      subskillIds: [subskills.queries.id],
    },
    {
      id: 'ec3596d2-6ed5-4ce3-af80-4790c521da64',
      title: 'Choose between SQL and NoSQL for three products',
      link: 'https://github.com/donnemartin/system-design-primer#sql-or-nosql',
      subskillIds: [subskills.choosing.id],
    },
    {
      id: 'bd3f43f4-5657-41e7-9b84-b2a7443abd97',
      title: 'Explain how an index finds a row, and when it isn’t used',
      link: 'https://github.com/design-gurus/grokking-system-design/blob/main/patterns/database-indexing.md',
      subskillIds: [subskills.indexes.id],
    },
    {
      id: '1006d5da-c5ab-4320-bc6f-b2c748ea717e',
      title: 'Read a query plan and speed up a slow query',
      link: 'https://www.postgresql.org/docs/current/using-explain.html',
      subskillIds: [subskills.indexes.id, subskills.queries.id],
    },
    {
      id: 'b10bad75-779c-4611-8521-bb71d862e7cd',
      title: 'Choose the column order of a composite index',
      link: 'https://use-the-index-luke.com/sql/where-clause/the-equals-operator/concatenated-keys',
      subskillIds: [subskills.indexes.id],
    },
    {
      id: '60188d44-a1ca-47ea-aa23-d35316fe1439',
      title: 'Page through a large table without OFFSET',
      link: 'https://use-the-index-luke.com/no-offset',
      subskillIds: [subskills.queries.id, subskills.indexes.id],
    },
    {
      id: 'f57e9a08-b6f4-4523-a179-8566a8044310',
      title: 'Decide when to denormalize',
      link: 'https://github.com/donnemartin/system-design-primer#denormalization',
      subskillIds: [subskills.modeling.id],
    },
    {
      id: '5f4b4ff7-389b-4f4d-99e4-92f0ffe94e3d',
      title: 'Explain each isolation level by what it still lets go wrong',
      link: 'https://www.postgresql.org/docs/current/transaction-iso.html',
      subskillIds: [subskills.transactions.id],
    },
    {
      id: '12c61169-dd0e-4b51-907e-68e84da35a6c',
      title: 'Stop two people from booking the same seat',
      link: 'https://github.com/design-gurus/grokking-system-design/blob/main/cheat-sheets/optimistic-vs-pessimistic-locking.md',
      subskillIds: [subskills.transactions.id],
    },
    {
      id: 'e60d05e6-4eca-49d2-9a7d-1bf326c59d8e',
      title: 'Rename a column with no downtime',
      subskillIds: [subskills.operations.id, subskills.modeling.id],
    },
    {
      id: 'a4aa42f0-95c5-410d-a86b-1fe34b025ed2',
      title: 'Plan backups, and a restore to one point in time',
      link: 'https://www.postgresql.org/docs/current/continuous-archiving.html',
      subskillIds: [subskills.operations.id],
    },
    {
      id: '0853126a-b26e-45bb-acf7-73808b172697',
      title: 'Add read replicas, and handle their lag',
      link: 'https://github.com/design-gurus/grokking-system-design/blob/main/patterns/replication.md',
      subskillIds: [subskills.scaling.id],
    },
    {
      id: 'f09f48e8-4819-4d87-9840-bc6df08ae23e',
      title: 'Explain how a write-ahead log survives a crash',
      link: 'https://github.com/design-gurus/grokking-system-design/blob/main/patterns/write-ahead-log.md',
      subskillIds: [subskills.storage.id, subskills.transactions.id],
    },
    {
      id: 'c350b3de-711f-4acf-bcb4-44e277c8346d',
      title: 'Compare a B-tree with an LSM tree',
      link: 'https://github.com/design-gurus/grokking-system-design/blob/main/cheat-sheets/b-tree-vs-lsm-tree.md',
      subskillIds: [subskills.storage.id, subskills.choosing.id],
    },
    {
      id: '75d53649-6131-4bf5-af53-9c98cb0c4693',
      title: 'Choose a shard key, and say what gets harder',
      link: 'https://github.com/design-gurus/grokking-system-design/blob/main/patterns/sharding-partitioning.md',
      subskillIds: [subskills.scaling.id, subskills.modeling.id],
    },
    {
      id: '17a21495-8f64-43f0-b958-0c1c48fbe7a4',
      title: 'Model an app’s access patterns for a key-value store',
      link: 'https://github.com/design-gurus/grokking-system-design/blob/main/deep-dives/dynamodb-managed-nosql.md',
      subskillIds: [subskills.modeling.id, subskills.choosing.id],
    },
    {
      id: 'cdf98683-d578-485b-99d6-8a6a5c8a1585',
      title: 'Choose between Postgres, DynamoDB and Cassandra for one workload',
      link: 'https://github.com/design-gurus/grokking-system-design/blob/main/cheat-sheets/postgres-vs-dynamodb-vs-cassandra.md',
      subskillIds: [subskills.choosing.id, subskills.scaling.id],
    },
    {
      id: 'aa6a7243-4360-4c9b-bce1-5ec653db3878',
      title: 'Keep two databases consistent without one transaction',
      link: 'https://github.com/design-gurus/grokking-system-design/blob/main/patterns/distributed-transactions.md',
      subskillIds: [subskills.transactions.id, subskills.scaling.id],
    },
  ],
  credits: [
    {
      name: 'Grokking System Design by DesignGurus.io',
      url: 'https://github.com/design-gurus/grokking-system-design',
      license: 'CC BY 4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
      changes:
        'We link to 9 of its pages. The titles, the grouping and the other Exercises are ours.',
    },
    {
      name: 'The System Design Primer by Donne Martin',
      url: 'https://github.com/donnemartin/system-design-primer',
      license: 'CC BY 4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
      changes: 'We link to 2 of its sections. The titles are ours.',
    },
  ],
};
