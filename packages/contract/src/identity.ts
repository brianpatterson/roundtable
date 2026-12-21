// The identity module's contract: who the caller is, and how they can sign in. Better Auth's own
// routes under /api/auth/* are mounted by the API outside this contract.
import { Context, ErrorReporter, Option, Schema } from 'effect';
import { HttpApiEndpoint, HttpApiGroup, HttpApiMiddleware, HttpApiSchema } from 'effect/http-api';
import { isFreeOfNul } from './requests.js';

/** The shortest password Better Auth accepts; the web app's forms say and check the same. */
export const PASSWORD_MIN_LENGTH = 10;

export const AuthProvider = Schema.Literals(['github', 'google']);

export type AuthProvider = typeof AuthProvider.Type;

/** Which social sign-in providers this deployment has configured. */
export const AuthConfig = Schema.Struct({ providers: Schema.Array(AuthProvider) });

export type AuthConfig = typeof AuthConfig.Type;

// Expected outcomes set ErrorReporter.ignore, or Sentry reports every 401 as an error
// (ADR-0022). contract.test.ts fails if a 4xx error forgets it.
export class Unauthorized extends Schema.TaggedError<
  Unauthorized,
  { readonly brand: unique symbol }
>()('Unauthorized', {}, { httpApiStatus: 401 }) {
  readonly [ErrorReporter.ignore] = true;
}

/** The signed-in user, provided by the Authorization middleware to every handler behind it. */
export class CurrentUser extends Context.Service<CurrentUser, { readonly id: string }>()(
  'roundtable/CurrentUser',
) {}

/**
 * Resolves the caller to a CurrentUser, or fails with Unauthorized. Other modules' groups put
 * this middleware in front of their endpoints; the identity module implements it.
 */
export class Authorization extends HttpApiMiddleware.Service<
  Authorization,
  { provides: CurrentUser; requires: never }
>()('roundtable/Authorization', { error: Unauthorized }) {}

/**
 * Who is calling a public endpoint, if anyone: `Option.some` with a valid session, `Option.none`
 * without one. Provided by the OptionalSession middleware.
 */
export class Viewer extends Context.Service<Viewer, Option.Option<{ readonly id: string }>>()(
  'roundtable/Viewer',
) {}

/**
 * For public endpoints that link what they store to the caller when there is one (a problem
 * report). Never fails: no session, or an expired one, is simply no Viewer. The identity module
 * implements it.
 */
export class OptionalSession extends HttpApiMiddleware.Service<
  OptionalSession,
  { provides: Viewer; requires: never }
>()('roundtable/OptionalSession') {}

/** Public: the sign-in page asks which providers to offer before anyone is signed in. */
export class IdentityApi extends HttpApiGroup.make('identity').add(
  HttpApiEndpoint.get('authConfig', '/api/auth-config', { success: AuthConfig }),
) {}

/** Every Theme the product defines (ADR-0103); null on an account means the default one. */
export const Theme = Schema.Literals(['fantasy', 'corporate']);

export type Theme = typeof Theme.Type;

/** The body of `PUT /api/me/theme` and its answer: the user's Theme, or null for the default. */
export const ThemeChoice = Schema.Struct({ theme: Schema.NullOr(Theme) });

export type ThemeChoice = typeof ThemeChoice.Type;

/** Every Paper size (GLOSSARY.md): the size of the sheets a Document is previewed and exported at. */
export const PaperSize = Schema.Literals(['letter', 'a4']);

export type PaperSize = typeof PaperSize.Type;

/**
 * The user's preferences (ADR-0126), every one with its default filled in: what
 * `GET /api/me/preferences` answers, and `PATCH` after storing its change.
 */
export const Preferences = Schema.Struct({ paperSize: PaperSize });

export type Preferences = typeof Preferences.Type;

/**
 * The body of `PATCH /api/me/preferences`: the preferences to change, at least one. A field left
 * out is kept as stored, so two tabs changing different settings never undo each other.
 */
export const UpdatePreferences = Schema.Struct({
  paperSize: Schema.optional(PaperSize),
}).check(
  Schema.makeFilter((value) =>
    value.paperSize === undefined ? 'At least one field is required' : undefined,
  ),
);

export type UpdatePreferences = typeof UpdatePreferences.Type;

/**
 * A client the user has connected to Roundtable as its Connector (ADR-0097), such as Claude: one
 * that holds their consent or a token. `id` is the client's own id here; `clientId` is the URL
 * that names it (its metadata document), and `name` what that document calls it, if anything.
 * `lastUsedAt` is when it last got a token: Claude gets one when it connects and then each hour
 * it's used.
 */
export const ConnectedApp = Schema.Struct({
  id: Schema.String,
  clientId: Schema.String,
  name: Schema.NullOr(Schema.String),
  connectedAt: Schema.DateFromString,
  lastUsedAt: Schema.NullOr(Schema.DateFromString),
});

export type ConnectedApp = typeof ConnectedApp.Type;

/** No connected app with that id for this user: never connected, already disconnected, or someone else's. */
export class ConnectedAppNotFound extends Schema.TaggedError<
  ConnectedAppNotFound,
  { readonly brand: unique symbol }
>()('ConnectedAppNotFound', {}, { httpApiStatus: 404 }) {
  readonly [ErrorReporter.ignore] = true;
}

/** A client's id here, as Better Auth makes them. */
const ConnectedAppParams = {
  id: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,64}$/)),
};

/**
 * The signed-in user's own account settings that Better Auth doesn't own. Its Theme is set here,
 * never through Better Auth's update-user, which refuses it (ADR-0103), and so are its
 * preferences (ADR-0126) and the apps it has connected as the Connector.
 */
export class MeApi extends HttpApiGroup.make('me')
  .add(
    HttpApiEndpoint.put('setTheme', '/theme', {
      payload: ThemeChoice.check(isFreeOfNul),
      success: ThemeChoice,
    }),
  )
  // The user's preferences, defaults filled in (ADR-0126).
  .add(HttpApiEndpoint.get('getPreferences', '/preferences', { success: Preferences }))
  // Changes only the preferences the body names, and answers them all as stored.
  .add(
    HttpApiEndpoint.patch('updatePreferences', '/preferences', {
      payload: UpdatePreferences.check(isFreeOfNul),
      success: Preferences,
    }),
  )
  // The clients connected as the Connector, most recently connected first.
  .add(
    HttpApiEndpoint.get('listConnectedApps', '/connected-apps', {
      success: Schema.Array(ConnectedApp),
    }),
  )
  // Disconnect: removes the user's consent and every token the client holds for them, so it
  // can do nothing more until they connect it again.
  .add(
    HttpApiEndpoint.delete('disconnectApp', '/connected-apps/:id', {
      params: ConnectedAppParams,
      success: HttpApiSchema.NoContent,
      error: ConnectedAppNotFound,
    }),
  )
  .middleware(Authorization)
  .prefix('/api/me') {}
