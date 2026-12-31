import { Effect } from 'effect';
import { HttpApiBuilder } from 'effect/http-api';
import { CurrentUser, RoundtableApi } from '@roundtable/contract';
import { Archetypes } from './archetypes.js';
import { Documents } from './documents.js';
import { Exercises } from './exercises.js';
import { Personas } from './personas.js';
import { Skills } from './skills.js';

/**
 * The skill library's endpoints, for the signed-in user (CurrentUser, from the Authorization
 * middleware). The rules live in the Skills service, which other modules use too.
 */
export const SkillsApiLive = HttpApiBuilder.group(
  RoundtableApi,
  'skills',
  Effect.fn(function* (handlers) {
    const library = yield* Skills;

    return handlers.handleAll({
      list: () =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;

          return yield* library.list(user.id);
        }),

      tree: () =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;

          return yield* library.tree(user.id);
        }),

      create: ({ payload }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;

          return yield* library.create(user.id, payload);
        }),

      update: ({ params, payload }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;

          return yield* library.update(user.id, params.id, payload);
        }),
    });
  }),
);

/** The Exercises' endpoints, for the signed-in user. The rules live in the Exercises service. */
export const ExercisesApiLive = HttpApiBuilder.group(
  RoundtableApi,
  'exercises',
  Effect.fn(function* (handlers) {
    const service = yield* Exercises;

    return handlers.handleAll({
      listForSkill: ({ params }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;

          return yield* service.listForSkill(user.id, params.id);
        }),

      create: ({ payload }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;

          return yield* service.create(user.id, payload);
        }),

      update: ({ params, payload }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;

          return yield* service.update(user.id, params.id, payload);
        }),
    });
  }),
);

/** The Personas endpoints, for the signed-in user. The rules live in the Personas service. */
export const PersonasApiLive = HttpApiBuilder.group(
  RoundtableApi,
  'personas',
  Effect.fn(function* (handlers) {
    const service = yield* Personas;

    return handlers.handleAll({
      list: () =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;

          return yield* service.list(user.id);
        }),

      create: ({ payload }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;

          return yield* service.create(user.id, payload);
        }),

      update: ({ params, payload }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;

          return yield* service.update(user.id, params.id, payload);
        }),

      addSkill: ({ params, payload }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;

          return yield* service.addSkill(user.id, params.id, payload.skillId);
        }),

      removeSkill: ({ params }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;

          return yield* service.removeSkill(user.id, params.id, params.skillId);
        }),

      setArchetypes: ({ params, payload }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;

          return yield* service.setArchetypes(user.id, params.id, payload);
        }),

      hideSkill: ({ params, payload }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;

          return yield* service.hideSkill(
            user.id,
            params.id,
            params.skillId,
            payload.confirmed === true,
          );
        }),

      showSkill: ({ params }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;

          return yield* service.showSkill(user.id, params.id, params.skillId);
        }),
    });
  }),
);

/** The Archetypes, for the signed-in user to choose from: the same for everyone. */
export const ArchetypesApiLive = HttpApiBuilder.group(
  RoundtableApi,
  'archetypes',
  Effect.fn(function* (handlers) {
    const archetypes = yield* Archetypes;

    return handlers.handleAll({ list: () => archetypes.list() });
  }),
);

/** A Persona's Documents' endpoints, for the signed-in user. The rules live in the Documents service. */
export const DocumentsApiLive = HttpApiBuilder.group(
  RoundtableApi,
  'documents',
  Effect.fn(function* (handlers) {
    const service = yield* Documents;

    return handlers.handleAll({
      get: ({ params }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;

          return yield* service.get(user.id, params.id, params.kind);
        }),

      put: ({ params, payload }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;

          return yield* service.put(user.id, params.id, params.kind, payload);
        }),

      importDraft: ({ params, payload }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;

          return yield* service.importDraft(user.id, params.id, params.kind, payload);
        }),

      createVersion: ({ params, payload }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;

          return yield* service.createVersion(user.id, params.id, params.kind, payload);
        }),

      listVersions: ({ params }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;

          return yield* service.listVersions(user.id, params.id, params.kind);
        }),
    });
  }),
);

/** A Version by its own id, for the signed-in user. The rules live in the Documents service. */
export const VersionsApiLive = HttpApiBuilder.group(
  RoundtableApi,
  'versions',
  Effect.fn(function* (handlers) {
    const service = yield* Documents;

    return handlers.handleAll({
      get: ({ params }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;

          return yield* service.getVersion(user.id, params.id);
        }),
    });
  }),
);
