import { createContext, useContext, useSyncExternalStore } from 'react';
import { Option, Schema } from 'effect';
import { authClient } from './auth-client';

// The session, the one way identity reads it. Better Auth keeps it in a store whose shape it
// doesn't document; only `betterAuthSource` below knows that shape (and that the client has a
// store at all). Everything else in identity (AuthGate, `useSetTheme`) goes through `Session`,
// and its tests stand a fake `SessionSource` in for Better Auth's.

/** The signed-in account, as the session holds it. */
export interface Account {
  readonly sessionId: string;
  readonly name: string;
  readonly email: string;
  /**
   * The account's Theme, null for the default. Not decoded: identity doesn't know which Themes
   * the design system has, so the shell checks it.
   */
  readonly theme: string | null;
}

/** The session at one moment. */
export interface SessionState {
  /** Who is signed in; null when no one is, or no read has answered yet. */
  readonly account: Account | null;
  /** Nothing is known yet: no one is signed in, and the first read (or the next) hasn't answered. */
  readonly pending: boolean;
  /** A read is running. One that a newer read cancelled counts until the newer one lands. */
  readonly reading: boolean;
  /**
   * The last read failed. With an account, it's still the one from before the read; a read the
   * server refused (401) leaves none, which counts as signed out.
   */
  readonly failed: boolean;
}

/** Where the session comes from: Better Auth's client, or a test's fake. */
export interface SessionSource {
  /** The session now: the same object until it changes, as `useSyncExternalStore` needs. */
  readonly current: () => SessionState;
  /** Calls `listener` on each change; returns the unsubscribe function. */
  readonly subscribe: (listener: () => void) => () => void;
  /**
   * Starts a read. Resolves once that read is over: written, or cancelled by a newer read (which
   * may still be running).
   */
  readonly refetch: () => Promise<void>;
}

/**
 * How the session settled once no read was running: it `holds` what was asked for, no one is
 * signed in any more (`signedOut`), or it `failed`: the last read failed, or answered without it.
 */
export type Settled = 'holds' | 'signedOut' | 'failed';

export interface Session {
  readonly current: () => SessionState;
  readonly subscribe: (listener: () => void) => () => void;
  /**
   * Reads the session again (the API stopped accepting it, say); resolves once that read is over.
   * Rejects only when Better Auth's store has a shape identity doesn't know.
   */
  readonly refetch: () => Promise<void>;
  /**
   * Reads the session again and answers how it settled, once every read in flight has landed: a
   * read that a newer one cancelled (the tab shown again, another tab's sign-in) resolves without
   * writing, so the answer is the last read's. `holds` says what the caller is waiting for.
   */
  readonly refetchUntil: (holds: (account: Account) => boolean) => Promise<Settled>;
}

/** The session's answer now, or undefined while a read is running. */
function settled(state: SessionState, holds: (account: Account) => boolean): Settled | undefined {
  if (state.reading) return undefined;

  if (state.account === null) return 'signedOut';

  return !state.failed && holds(state.account) ? 'holds' : 'failed';
}

/** The session module over one source. */
export function createSession(source: SessionSource): Session {
  return {
    current: source.current,
    subscribe: source.subscribe,
    refetch: source.refetch,
    refetchUntil: async (holds) => {
      await source.refetch();

      return new Promise((resolve) => {
        const now = settled(source.current(), holds);

        if (now !== undefined) {
          resolve(now);

          return;
        }

        const stop = source.subscribe(() => {
          const next = settled(source.current(), holds);

          if (next === undefined) return;

          stop();
          resolve(next);
        });
      });
    },
  };
}

/** Better Auth's `refetch`: starts a read, resolving once it's over (written or cancelled). */
const Refetch = Schema.declare((u: unknown): u is () => Promise<void> => u instanceof Function);

/**
 * The part of Better Auth's session store identity reads; extra fields are ignored. `error` is
 * null after a read that worked; `refetch` is the one `useSession()` returns.
 */
const BetterAuthState = Schema.Struct({
  data: Schema.NullOr(
    Schema.Struct({
      session: Schema.Struct({ id: Schema.String }),
      user: Schema.Struct({
        name: Schema.String,
        email: Schema.String,
        theme: Schema.optional(Schema.NullOr(Schema.String)),
      }),
    }),
  ),
  error: Schema.Unknown,
  isPending: Schema.Boolean,
  isRefetching: Schema.Boolean,
  refetch: Refetch,
});

const decodeBetterAuthState = Schema.decodeOption(BetterAuthState);

/**
 * The store the client keeps its session in: a nanostore, typed `any` by Better Auth. Its value
 * is declared as the shape identity expects (the lint rules refuse `unknown` here), and decoded
 * on every change to check it.
 */
interface Store {
  get(): typeof BetterAuthState.Encoded;
  listen(listener: () => void): () => void;
}

/**
 * Better Auth's session store as a `SessionSource`. The store is the client's undocumented
 * `$store.atoms.session`: its value is decoded here, so a Better Auth upgrade that changes it
 * fails `session.test.ts`, which runs this against a real client.
 */
export function betterAuthSource(client: {
  readonly $store: { readonly atoms: Record<string, Store | undefined> };
}): SessionSource {
  const store = client.$store.atoms['session'];

  if (!store) throw new Error("Better Auth's client has no session store");

  let raw: typeof BetterAuthState.Encoded | undefined;
  let state: SessionState | undefined;

  return {
    current: () => {
      const now = store.get();

      if (state !== undefined && now === raw) return state;

      const decoded = decodeBetterAuthState(now);

      raw = now;

      // A shape this adapter doesn't know (a Better Auth upgrade): a failed read, keeping the
      // account there was, rather than a render error that blanks the app. session.test.ts runs
      // the adapter against the real client, so an upgrade that does this fails there first.
      if (Option.isNone(decoded)) {
        state = { account: state?.account ?? null, pending: false, reading: false, failed: true };

        return state;
      }

      const { data, error, isPending, isRefetching } = decoded.value;

      state = {
        account: data && {
          sessionId: data.session.id,
          name: data.user.name,
          email: data.user.email,
          theme: data.user.theme ?? null,
        },
        pending: isPending,
        reading: isRefetching,
        failed: error !== null && error !== undefined,
      };

      return state;
    },
    subscribe: (listener) => store.listen(listener),
    refetch: () =>
      Option.match(decodeBetterAuthState(store.get()), {
        onNone: () =>
          Promise.reject(
            new Error("Better Auth's session store has a shape identity doesn't know"),
          ),
        onSome: ({ refetch }) => refetch(),
      }),
  };
}

/** The app's session: Better Auth's. A test provides its own through `SessionContext`. */
export const SessionContext = createContext<Session>(createSession(betterAuthSource(authClient)));

/** The session module, to read it again or wait for it to settle. Doesn't re-render on changes. */
export function useSession(): Session {
  return useContext(SessionContext);
}

/** The session now, re-rendering when it changes. */
export function useSessionState(): SessionState {
  const session = useSession();

  return useSyncExternalStore(session.subscribe, session.current);
}
