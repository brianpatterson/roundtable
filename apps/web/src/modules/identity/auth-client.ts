import { oauthProviderClient } from '@better-auth/oauth-provider/client';
import { inferAdditionalFields } from 'better-auth/client/plugins';
import { createAuthClient } from 'better-auth/react';
import { recordingFetch } from '../../shared/diagnostics';

// Same origin: Vite (dev) or the reverse proxy (prod) routes /api/auth/* to the API. Each call is
// noted for problem reports (ADR-0041), network failures included: a failed sign-in is a common
// one. Like Better Auth's own default, it wraps the fetch there is when the client is created.
// The session's user carries its Theme (ADR-0103), declared here by hand: the web app never
// imports the API's `auth`. `input: false` keeps it out of sign-up's and updateUser's types, as
// the server refuses it there; PUT /api/me/theme sets it. `oauthProviderClient` carries the
// Connector's signed authorization request (ADR-0097) from /connect's address through sign-in and
// consent, as `oauth_query`.
export const authClient = createAuthClient({
  fetchOptions: { customFetchImpl: recordingFetch(fetch) },
  plugins: [
    inferAdditionalFields({ user: { theme: { type: 'string', required: false, input: false } } }),
    oauthProviderClient(),
  ],
});
