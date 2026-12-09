import { useMutation, useMutationState } from '@tanstack/react-query';
import { Theme } from '@roundtable/contract';
import { Schema } from 'effect';
import { api } from '../../shared/api';
import { authClient } from './auth-client';

/** The cache's name for the change, so every menu sees one that is still running. */
const SET_THEME = ['identity', 'setTheme'] as const;

/** The server stored the Theme, but the session read back doesn't hold it (the read failed). */
class ThemeNotInSession extends Error {
  override name = 'ThemeNotInSession';
}

/** Better Auth's session state holding `theme`, read without an error. */
const holding = (theme: Theme) =>
  Schema.is(
    Schema.Struct({
      error: Schema.Null,
      data: Schema.Struct({ user: Schema.Struct({ theme: Schema.Literal(theme) }) }),
    }),
  );

/** No session any more: AuthGate shows sign-in, so there's nothing for the menu to report. */
const signedOut = Schema.is(Schema.Struct({ data: Schema.Null }));

const refetching = Schema.is(Schema.Struct({ isRefetching: Schema.Literal(true) }));

const isTheme = Schema.is(Theme);

/** What the session says once the Theme is stored: still reading, or one of three answers. */
type Answer = 'reading' | 'holds' | 'signedOut' | 'other';

/** The session's answer right now, from Better Auth's store, parsed. */
function answerFor(theme: Theme): Answer {
  // Stryker disable next-line OptionalChaining: Better Auth's client always creates the session atom
  const now = authClient.$store.atoms['session']?.get();

  if (refetching(now)) return 'reading';

  // Stryker disable next-line StringLiteral: the caller tells this answer only from 'other' and 'reading'
  if (signedOut(now)) return 'signedOut';

  return holding(theme)(now) ? 'holds' : 'other';
}

/**
 * The session's answer once no read is running. Better Auth cancels a read when it starts another
 * (the tab shown again, another tab's sign-in), and the cancelled one's `refetch()` resolves
 * without writing, so the answer is the last read's, once that one lands.
 */
function settledAnswer(theme: Theme): Promise<Exclude<Answer, 'reading'>> {
  const session = authClient.$store.atoms['session'];

  return new Promise((resolve) => {
    const answer = answerFor(theme);

    // Stryker disable next-line BlockStatement: Better Auth's client always creates the session atom
    if (!session) {
      // Stryker disable next-line StringLiteral,CallExpression: Better Auth's client always creates the session atom
      resolve('other');

      return;
    }

    if (answer !== 'reading') {
      resolve(answer);

      return;
    }

    const stop = session.listen(() => {
      const next = answerFor(theme);

      // Stryker disable next-line StringLiteral: Better Auth drops a set that changes nothing, so a read starting while one runs never notifies
      if (next === 'reading') return;

      // Stryker disable next-line CallExpression: a promise resolves once, and the listener only reads the session
      stop();
      resolve(next);
    });
  });
}

/**
 * Sets the account's Theme (`PUT /api/me/theme`, ADR-0103), then refetches the session, which
 * carries it. Identity owns the session, so the call is its own; the shell applies the Theme from
 * the refetched session, never from what it asked for, so a Theme shows only once the server has
 * stored it. Succeeds only once the session holds it, after every read in flight has landed:
 * Better Auth's refetch never fails, so a failed read is caught here and shows in the shell's
 * snackbar like a failed call. A session that ended meanwhile isn't a failure: AuthGate shows
 * sign-in.
 *
 * `pending` is the Theme being set, or null: it comes from the query cache rather than this hook,
 * so a menu closed and opened again while the call runs still sees it.
 */
export function useSetTheme() {
  const { refetch } = authClient.useSession();

  const { mutate } = useMutation({
    mutationKey: SET_THEME,
    mutationFn: async (theme: Theme) => {
      await api.setTheme({ theme });
      await refetch();

      if ((await settledAnswer(theme)) !== 'other') return;

      throw new ThemeNotInSession(`The session read back doesn't hold the Theme ${theme}`);
    },
    meta: { errorSnackbar: true },
  });

  const running = useMutationState({
    filters: { mutationKey: SET_THEME, status: 'pending' },
    select: (mutation) => mutation.state.variables,
  });

  return { setTheme: mutate, pending: running.findLast(isTheme) ?? null };
}
