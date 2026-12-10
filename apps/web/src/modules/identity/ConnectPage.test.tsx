// SPIKE (chore/connector-spike): sign-in and consent at /connect send the signed query back.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The shape Better Auth signs (the API spike test logs a real one): every signed parameter's name
// as a `ba_param`, then `sig`.
const params = new URLSearchParams({
  response_type: 'code',
  client_id: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
  redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
  scope: 'connector offline_access',
  state: 's',
  exp: '9999999999',
});

for (const name of [...params.keys(), 'ba_param'].sort()) params.append('ba_param', name);

params.append('sig', 'abc');

const SIGNED_QUERY = params.toString();

let sent: { path: string; body: Record<string, unknown> }[];

async function answer(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const request = new Request(input, init);
  const { pathname } = new URL(request.url);

  if (pathname === '/api/auth-config') return Response.json({ providers: [] });

  if (pathname === '/api/auth/get-session') return Response.json(null);

  sent.push({ path: pathname, body: JSON.parse((await request.text()) || '{}') });

  return Response.json({ redirect: true, url: 'https://claude.ai/api/mcp/auth_callback?code=c' });
}

beforeEach(() => {
  sent = [];
  vi.stubGlobal('fetch', vi.fn(answer));
  window.history.replaceState(null, '', `/connect?${SIGNED_QUERY}`);
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('/connect', () => {
  it('keeps the signed query, and sign-in sends it as oauth_query', async () => {
    vi.resetModules();
    const { SignInPage } = await import('./SignInPage');

    render(
      <QueryClientProvider client={new QueryClient()}>
        <SignInPage sessionEnded={false} />
      </QueryClientProvider>,
    );

    await userEvent.type(screen.getByLabelText('Email'), 'ada@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'correct horse battery');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(window.location.search).toBe(`?${SIGNED_QUERY}`);
    expect(sent).toEqual([
      {
        path: '/api/auth/sign-in/email',
        body: expect.objectContaining({ oauth_query: SIGNED_QUERY }),
      },
    ]);
  });

  it('names the client from the allowlist and sends consent with the signed query', async () => {
    vi.resetModules();
    const { ConnectPage } = await import('./ConnectPage');

    render(<ConnectPage />);

    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(
      'Connect Claude to Roundtable?',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Allow' }));

    expect(sent).toEqual([
      { path: '/api/auth/oauth2/consent', body: { accept: true, oauth_query: SIGNED_QUERY } },
    ]);
  });
});
