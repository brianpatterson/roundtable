import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Schema } from 'effect';
import i18next from 'i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The Connector's consent page (ADR-0097) and sign-in on it, against a stand-in for Better Auth's
// server behind `fetch`: both send the app's signed request back as `oauth_query`.

/** A request as Better Auth signs it: each signed parameter named in a `ba_param`, then `sig`. */
function signedQuery(fields: Readonly<Record<string, string>>) {
  const params = new URLSearchParams(fields);

  for (const name of [...params.keys(), 'ba_param'].sort()) params.append('ba_param', name);

  params.append('sig', 'signature');

  return params.toString();
}

const CLAUDE_REQUEST = signedQuery({
  response_type: 'code',
  client_id: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
  redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
  scope: 'connector offline_access',
  state: 'state',
  exp: '9999999999',
});

const readBody = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)),
);

/** The path and JSON body of each request the page sent, other than the session's and config's. */
let sent: { readonly path: string; readonly body: Readonly<Record<string, Schema.Json>> }[];

/** What consent answers: where to send the browser, or an error status. */
let consentAnswer: Response;

/** Whether consent's request fails before reaching the server, as it does offline. */
let consentUnreached: boolean;

async function answer(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const request = new Request(input, init);
  const { pathname } = new URL(request.url);

  if (pathname === '/api/auth-config') return Response.json({ providers: ['github'] });

  if (pathname === '/api/auth/get-session') return Response.json(null);

  sent.push({ path: pathname, body: readBody((await request.text()) || '{}') });

  if (pathname === '/api/auth/oauth2/consent') {
    if (consentUnreached) throw new TypeError('Failed to fetch');

    return consentAnswer;
  }

  return Response.json({ redirect: false });
}

beforeEach(() => {
  sent = [];
  consentUnreached = false;
  consentAnswer = Response.json({
    redirect: true,
    url: 'https://claude.ai/api/mcp/auth_callback?code=c&state=state',
  });
  vi.stubGlobal('fetch', vi.fn(answer));
  window.history.replaceState(null, '', `/connect?${CLAUDE_REQUEST}`);
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

/** A fresh identity module: Better Auth's client keeps the `fetch` it was created with. */
async function freshModule() {
  vi.resetModules();

  return import('./index.js').then(() => ({
    connect: import('./ConnectPage'),
    signIn: import('./SignInPage'),
  }));
}

async function renderConnectPage(onSwitchAccount = () => {}) {
  const { ConnectPage } = await (await freshModule()).connect;

  render(
    <ConnectPage
      email="ada@example.com"
      onSwitchAccount={onSwitchAccount}
      switchAccountError={null}
    />,
  );
}

async function renderSignInPage() {
  const { SignInPage } = await (await freshModule()).signIn;

  render(
    <QueryClientProvider client={new QueryClient()}>
      <SignInPage sessionEnded={false} />
    </QueryClientProvider>,
  );
}

describe('the consent page', () => {
  it('names the app and what it will be able to do', async () => {
    await renderConnectPage();

    expect(screen.getByRole('heading', { name: 'Connect Claude to Roundtable?' })).toBeDefined();
    expect(screen.getByText('Claude will be able to:')).toBeDefined();
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      "Read your saved applications and their documents, suggest edits that you accept or dismiss in Roundtable, and save a job's description when you haven't",
      'Stay connected until you disconnect it from your account page',
    ]);
    expect(screen.getByText("You'll go back to claude.ai.")).toBeDefined();
    expect(
      screen.getByRole('link', { name: 'how Roundtable handles your data' }).getAttribute('href'),
    ).toBe('/privacy');
  });

  // Fantasy, the default Theme, says the same in its own words (ADR-0129).
  it('says in Fantasy’s words that Claude may save a quest’s job description the user hasn’t', async () => {
    await i18next.changeLanguage('en-x-fantasy');
    await renderConnectPage();

    expect(
      screen.getByText(
        "Read your saved quests and their documents, suggest edits that you accept or dismiss in Roundtable, and save a quest's job description when you haven't",
      ),
    ).toBeDefined();
  });

  it('Allow sends consent with the signed request, and waits for the app’s page', async () => {
    await renderConnectPage();
    await userEvent.click(screen.getByRole('button', { name: 'Allow' }));

    expect(sent).toEqual([
      { path: '/api/auth/oauth2/consent', body: { accept: true, oauth_query: CLAUDE_REQUEST } },
    ]);
    // Better Auth's client sends the browser on (jsdom can't leave the page); nothing to click.
    expect(screen.getByRole('button', { name: 'Allow' }).hasAttribute('disabled')).toBe(true);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('Deny sends consent refused', async () => {
    consentAnswer = Response.json({
      redirect: true,
      url: 'https://claude.ai/api/mcp/auth_callback?error=access_denied',
    });
    await renderConnectPage();
    await userEvent.click(screen.getByRole('button', { name: 'Deny' }));

    expect(sent).toEqual([
      { path: '/api/auth/oauth2/consent', body: { accept: false, oauth_query: CLAUDE_REQUEST } },
    ]);
  });

  it('names the account the app would act for, and offers another', async () => {
    const onSwitchAccount = vi.fn();

    await renderConnectPage(onSwitchAccount);

    expect(screen.getByText('Signed in as ada@example.com.')).toBeDefined();

    await userEvent.click(screen.getByRole('button', { name: 'Use another account' }));

    expect(onSwitchAccount).toHaveBeenCalledOnce();
    expect(sent).toEqual([]);
  });

  it('refused, says the request expired and to start again from the app', async () => {
    consentAnswer = Response.json({ message: 'expired' }, { status: 400 });
    await renderConnectPage();
    await userEvent.click(screen.getByRole('button', { name: 'Allow' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'This request has expired or was already answered. Start again from the app.',
    );
    // Answering again can't work.
    expect(screen.getByRole('button', { name: 'Allow' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: 'Deny' }).hasAttribute('disabled')).toBe(true);
  });

  it('unreached, says so and lets the user answer again', async () => {
    consentAnswer = Response.json({ message: 'down' }, { status: 503 });
    await renderConnectPage();
    await userEvent.click(screen.getByRole('button', { name: 'Allow' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      "Couldn't reach Roundtable. Check your connection and try again.",
    );
    expect(screen.getByRole('button', { name: 'Allow' }).hasAttribute('disabled')).toBe(false);
  });

  it('answered with a server error, says Roundtable was unreached rather than expired', async () => {
    consentAnswer = Response.json({ message: 'broken' }, { status: 500 });
    await renderConnectPage();
    await userEvent.click(screen.getByRole('button', { name: 'Allow' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      "Couldn't reach Roundtable. Check your connection and try again.",
    );
    expect(screen.getByRole('button', { name: 'Allow' }).hasAttribute('disabled')).toBe(false);
  });

  it('offline, says Roundtable was unreached rather than expired', async () => {
    consentUnreached = true;
    await renderConnectPage();
    await userEvent.click(screen.getByRole('button', { name: 'Allow' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      "Couldn't reach Roundtable. Check your connection and try again.",
    );
    expect(screen.getByRole('button', { name: 'Allow' }).hasAttribute('disabled')).toBe(false);
  });

  it('answered again after a failure, clears the failure', async () => {
    consentAnswer = Response.json({ message: 'down' }, { status: 503 });
    await renderConnectPage();
    await userEvent.click(screen.getByRole('button', { name: 'Allow' }));
    await screen.findByRole('alert');

    consentAnswer = Response.json({
      redirect: true,
      url: 'https://claude.ai/api/mcp/auth_callback?code=c&state=state',
    });
    await userEvent.click(screen.getByRole('button', { name: 'Allow' }));

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'Allow' }).hasAttribute('disabled')).toBe(true);
  });

  it('opened without a client id, names no app it can’t identify', async () => {
    window.history.replaceState(
      null,
      '',
      `/connect?${signedQuery({ response_type: 'code', scope: 'connector', exp: '9999999999' })}`,
    );
    await renderConnectPage();

    expect(screen.getByRole('heading', { name: 'Connect to Roundtable?' })).toBeDefined();
  });

  it('opened without an app’s signed request, asks to start again from the app', async () => {
    window.history.replaceState(null, '', '/connect');
    await renderConnectPage();

    expect(screen.getByRole('alert').textContent).toBe(
      'This page opens when an app asks to connect to Roundtable. Start again from the app.',
    );
    expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
  });
});

describe('signing in on the consent page', () => {
  it('sends the signed request with the email sign-in', async () => {
    await renderSignInPage();
    await userEvent.type(screen.getByLabelText('Email'), 'ada@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'correct horse battery');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(sent).toEqual([
      {
        path: '/api/auth/sign-in/email',
        body: expect.objectContaining({ oauth_query: CLAUDE_REQUEST }),
      },
    ]);
  });

  it('brings a new account back to the request from its confirmation link', async () => {
    await renderSignInPage();
    await userEvent.click(screen.getByRole('button', { name: 'Create an account' }));
    await userEvent.type(screen.getByLabelText('Name'), 'Ada');
    await userEvent.type(screen.getByLabelText('Email'), 'ada@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'correct horse battery');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));

    expect(sent[0]).toMatchObject({
      path: '/api/auth/sign-up/email',
      body: { callbackURL: `/connect?${CLAUDE_REQUEST}` },
    });
  });

  it('brings a provider’s sign-in back to the request', async () => {
    await renderSignInPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Continue with GitHub' }));

    expect(sent[0]).toMatchObject({
      path: '/api/auth/sign-in/social',
      body: { callbackURL: `/connect?${CLAUDE_REQUEST}` },
    });
  });
});
