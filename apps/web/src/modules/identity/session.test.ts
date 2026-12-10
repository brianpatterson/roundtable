import { createAuthClient } from 'better-auth/react';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { betterAuthSource, createSession, type Account } from './session';
import { ada, fakeSource, flush, signedIn } from './testing';

const holdsFantasy = (account: Account) => account.theme === 'fantasy';

/** Whether a promise has settled yet, and with what. */
interface Tracked<T> {
  settled: boolean;
  value?: T;
}

function track<T>(promise: Promise<T>): Tracked<T> {
  const result: Tracked<T> = { settled: false };

  void promise.then((value) => {
    result.settled = true;
    result.value = value;
  });

  return result;
}

describe('Session.refetchUntil', () => {
  it('answers holds once the read lands holding it, and stops listening', async () => {
    const fake = fakeSource();
    const answer = track(createSession(fake.source).refetchUntil(holdsFantasy));

    fake.land({ account: { ...ada, theme: 'fantasy' } });
    fake.reads[0]?.();
    await flush();

    expect(answer).toEqual({ settled: true, value: 'holds' });
    expect(fake.listeners.size).toBe(0);
  });

  it('waits past a read a newer one cancelled, and answers with the newer one’s', async () => {
    const fake = fakeSource();
    const answer = track(createSession(fake.source).refetchUntil(holdsFantasy));

    // The tab is shown again: Better Auth starts another read, and the first resolves unwritten.
    void fake.source.refetch();
    fake.reads[0]?.();
    await flush();
    expect(answer.settled).toBe(false);

    fake.land({ account: { ...ada, theme: 'fantasy' } });
    fake.reads[1]?.();
    await flush();
    expect(answer).toEqual({ settled: true, value: 'holds' });
    expect(fake.listeners.size).toBe(0);
  });

  it('keeps waiting through a change that comes while a read still runs', async () => {
    const fake = fakeSource();
    const answer = track(createSession(fake.source).refetchUntil(holdsFantasy));

    void fake.source.refetch();
    fake.reads[0]?.();
    await flush();

    // It listens now; yet another read starts, and the session changes with no read landed.
    void fake.source.refetch();
    await flush();
    expect(answer.settled).toBe(false);

    fake.land({ account: { ...ada, theme: 'fantasy' } });
    await flush();
    expect(answer).toEqual({ settled: true, value: 'holds' });
  });

  it('answers failed when the read that cancelled its own fails', async () => {
    const fake = fakeSource();
    const answer = track(createSession(fake.source).refetchUntil(holdsFantasy));

    // Another tab signs in mid-read: a newer read cancels the first, then fails.
    void fake.source.refetch();
    fake.reads[0]?.();
    await flush();
    expect(answer.settled).toBe(false);

    fake.land({ failed: true });
    fake.reads[1]?.();
    await flush();
    expect(answer).toEqual({ settled: true, value: 'failed' });
  });

  it('answers failed when the read fails, though the account is still there', async () => {
    const fake = fakeSource();
    const answer = track(createSession(fake.source).refetchUntil(holdsFantasy));

    fake.land({ failed: true });
    fake.reads[0]?.();
    await flush();

    expect(answer).toEqual({ settled: true, value: 'failed' });
  });

  it('answers failed when the read fails with the account already holding it', async () => {
    const fake = fakeSource({ ...signedIn, account: { ...ada, theme: 'fantasy' } });
    const answer = track(createSession(fake.source).refetchUntil(holdsFantasy));

    fake.land({ failed: true });
    fake.reads[0]?.();
    await flush();

    expect(answer).toEqual({ settled: true, value: 'failed' });
  });

  it('answers failed when the read lands without it', async () => {
    const fake = fakeSource();
    const answer = track(createSession(fake.source).refetchUntil(holdsFantasy));

    fake.land({ account: { ...ada, theme: 'corporate' } });
    fake.reads[0]?.();
    await flush();

    expect(answer).toEqual({ settled: true, value: 'failed' });
  });

  it('answers failed when the read lands the same account, still without it', async () => {
    const fake = fakeSource();
    const answer = track(createSession(fake.source).refetchUntil(holdsFantasy));

    fake.land({});
    fake.reads[0]?.();
    await flush();

    expect(answer).toEqual({ settled: true, value: 'failed' });
  });

  it('answers signedOut when the session ended meanwhile', async () => {
    const fake = fakeSource();
    const answer = track(createSession(fake.source).refetchUntil(holdsFantasy));

    fake.land({ account: null });
    fake.reads[0]?.();
    await flush();

    expect(answer).toEqual({ settled: true, value: 'signedOut' });
  });
});

describe('betterAuthSource: Better Auth’s client as the session’s source', () => {
  /** A session as Better Auth's server answers it, its user with `theme`. */
  const sessionOf = (theme: string | null) => ({
    session: {
      id: 'session-1',
      userId: 'user-1',
      token: 'token-1',
      expiresAt: '2099-01-01T00:00:00.000Z',
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z',
    },
    user: {
      id: 'user-1',
      name: 'Ada',
      email: 'ada@example.com',
      emailVerified: true,
      theme,
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z',
    },
  });

  /** Each read of the session, waiting for the test to `answer` it. */
  type Read = { readonly answer: (response: Response) => void };

  const unsubscribes: (() => void)[] = [];

  afterEach(() => {
    for (const unsubscribe of unsubscribes.splice(0)) unsubscribe();
  });

  // Better Auth's store lets go of `window` a second after its last listener leaves.
  afterAll(() => new Promise((resolve) => setTimeout(resolve, 1100)));

  /** A real client, its fetch held by the test, once its first read has answered `first`. */
  async function client(first: ReturnType<typeof sessionOf> | null) {
    const reads: Read[] = [];

    const auth = createAuthClient({
      baseURL: 'http://localhost:3000',
      fetchOptions: {
        customFetchImpl: () =>
          new Promise<Response>((resolve) => {
            reads.push({ answer: resolve });
          }),
      },
    });

    const session = createSession(betterAuthSource(auth));

    // The store reads the session when something first listens.
    unsubscribes.push(session.subscribe(() => {}));
    await vi.waitFor(() => expect(reads).toHaveLength(1));
    reads[0]?.answer(Response.json(first));
    await vi.waitFor(() => expect(session.current().reading).toBe(false));

    return { session, reads };
  }

  it('reads the signed-in account, its Theme null until the user sets one', async () => {
    const { session } = await client(sessionOf(null));

    expect(session.current()).toEqual({
      account: { sessionId: 'session-1', name: 'Ada', email: 'ada@example.com', theme: null },
      pending: false,
      reading: false,
      failed: false,
    });
    // The same object until the store changes, as useSyncExternalStore needs.
    expect(session.current()).toBe(session.current());
  });

  it('reads a store of a shape it doesn’t know as a failed read, keeping the account', async () => {
    const known = {
      data: { session: { id: 'session-1' }, user: { name: 'Ada', email: 'ada@example.com' } },
      error: null,
      isPending: false,
      isRefetching: false,
      refetch: async () => {},
    };

    // What a Better Auth upgrade might store instead: parsed, so typed `any` as the store is.
    const changed = JSON.parse('{"session":null}');
    let value = known;

    const source = betterAuthSource({
      $store: { atoms: { session: { get: () => value, listen: () => () => {} } } },
    });

    expect(source.current().account?.name).toBe('Ada');
    value = changed;
    expect(source.current()).toEqual({
      account: { sessionId: 'session-1', name: 'Ada', email: 'ada@example.com', theme: null },
      pending: false,
      reading: false,
      failed: true,
    });
    await expect(source.refetch()).rejects.toThrow('shape');
  });

  it('refuses a client with no session store', () => {
    expect(() => betterAuthSource({ $store: { atoms: {} } })).toThrow(
      "Better Auth's client has no session store",
    );
  });

  it('reads a store of a shape it doesn’t know from the start as a failed read, with no account', () => {
    // What a Better Auth upgrade might store instead: parsed, so typed `any` as the store is.
    const changed = JSON.parse('{"session":null}');

    const source = betterAuthSource({
      $store: { atoms: { session: { get: () => changed, listen: () => () => {} } } },
    });

    expect(source.current()).toEqual({
      account: null,
      pending: false,
      reading: false,
      failed: true,
    });
  });

  it('reads a store holding nothing yet as a failed read, with no account', () => {
    // A store with no value at all: parsed, so typed `any` as the store is.
    const nothing = JSON.parse('[]')[0];

    const source = betterAuthSource({
      $store: { atoms: { session: { get: () => nothing, listen: () => () => {} } } },
    });

    expect(source.current()).toEqual({
      account: null,
      pending: false,
      reading: false,
      failed: true,
    });
  });

  it('reads a store with no error as a read that worked', () => {
    const source = betterAuthSource({
      $store: {
        atoms: {
          session: {
            get: () => ({
              data: null,
              error: undefined,
              isPending: false,
              isRefetching: false,
              refetch: async () => {},
            }),
            listen: () => () => {},
          },
        },
      },
    });

    expect(source.current()).toEqual({
      account: null,
      pending: false,
      reading: false,
      failed: false,
    });
  });

  it('reads no account, nothing pending, when no one is signed in', async () => {
    const { session } = await client(null);

    expect(session.current()).toMatchObject({ account: null, pending: false, failed: false });
  });

  it('settles holding it past a read Better Auth cancelled for a newer one', async () => {
    const { session, reads } = await client(sessionOf('corporate'));
    const answer = track(session.refetchUntil(holdsFantasy));

    await vi.waitFor(() => expect(reads).toHaveLength(2));
    // Another read (the tab shown again) cancels the first, which then answers the old Theme.
    void session.refetch();
    await vi.waitFor(() => expect(reads).toHaveLength(3));
    reads[1]?.answer(Response.json(sessionOf('corporate')));
    await flush();
    expect(answer.settled).toBe(false);

    reads[2]?.answer(Response.json(sessionOf('fantasy')));
    await vi.waitFor(() => expect(answer).toEqual({ settled: true, value: 'holds' }));
    expect(session.current().account?.theme).toBe('fantasy');
  });

  it('settles failed, keeping the account, when the read fails', async () => {
    const { session, reads } = await client(sessionOf('corporate'));
    const answer = track(session.refetchUntil(holdsFantasy));

    await vi.waitFor(() => expect(reads).toHaveLength(2));
    reads[1]?.answer(new Response(null, { status: 500 }));
    await vi.waitFor(() => expect(answer).toEqual({ settled: true, value: 'failed' }));
    expect(session.current()).toMatchObject({ failed: true, account: { theme: 'corporate' } });
  });

  it('settles signedOut when the session ended', async () => {
    const { session, reads } = await client(sessionOf('corporate'));
    const answer = track(session.refetchUntil(holdsFantasy));

    await vi.waitFor(() => expect(reads).toHaveLength(2));
    reads[1]?.answer(Response.json(null));
    await vi.waitFor(() => expect(answer).toEqual({ settled: true, value: 'signedOut' }));
  });
});
