import { describe, expect, it } from 'vitest';
import { Redacted } from 'effect';
import { loadEnv } from './env.js';
import { createLogger } from '../observability/logging.js';

const secret = 'test-secret-that-is-at-least-32-characters-long';

const baseEnv = {
  DATABASE_URL: 'postgres://app:db-password@localhost/app',
  BETTER_AUTH_SECRET: secret,
  BETTER_AUTH_URL: 'https://example.com',
};

const githubApp = {
  GITHUB_ISSUES_APP_ID: '123',
  GITHUB_ISSUES_INSTALLATION_ID: '42',
  GITHUB_ISSUES_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\\ngithub-app-private-key-value',
};

describe('loadEnv', () => {
  it('requires a real mailer in production', () => {
    expect(() => loadEnv({ ...baseEnv, NODE_ENV: 'production' })).toThrow(/RESEND_API_KEY/);
    expect(() =>
      loadEnv({ ...baseEnv, NODE_ENV: 'production', RESEND_API_KEY: '', EMAIL_FROM: '' }),
    ).toThrow(/RESEND_API_KEY/);

    const key = loadEnv({
      ...baseEnv,
      NODE_ENV: 'production',
      RESEND_API_KEY: 're_x',
      EMAIL_FROM: 'a@b.c',
    }).RESEND_API_KEY;

    expect(key && Redacted.value(key)).toBe('re_x');
  });

  it('requires both the Resend key and the sender in production', () => {
    for (const half of [{ RESEND_API_KEY: 're_x' }, { EMAIL_FROM: 'a@b.c' }]) {
      expect(() => loadEnv({ ...baseEnv, NODE_ENV: 'production', ...half })).toThrow(
        /RESEND_API_KEY and EMAIL_FROM are required in production/,
      );
    }
  });

  it('allows the log mailer outside production', () => {
    expect(loadEnv(baseEnv).RESEND_API_KEY).toBeUndefined();
  });

  it('treats blank variables as unset and applies defaults', () => {
    const env = loadEnv({
      ...baseEnv,
      GITHUB_CLIENT_ID: '',
      API_PORT: '',
      EMAIL_LIMIT_PER_DAY: '5',
    });

    expect(env.GITHUB_CLIENT_ID).toBeUndefined();
    expect(env.API_PORT).toBe(3001);
    expect(env.EMAIL_LIMIT_PER_DAY).toBe(5);
  });

  it('takes extra Connector client ids only as https URLs', () => {
    const extra = 'https://a.example/client.json, https://b.example/client.json';

    expect(
      loadEnv({ ...baseEnv, CONNECTOR_EXTRA_CLIENT_IDS: extra }).CONNECTOR_EXTRA_CLIENT_IDS,
    ).toBe(extra);
    // Blank entries are dropped, as the allowlist drops them: a trailing comma is harmless.
    expect(() =>
      loadEnv({ ...baseEnv, CONNECTOR_EXTRA_CLIENT_IDS: 'https://a.example/client.json,' }),
    ).not.toThrow();
    expect(() =>
      loadEnv({ ...baseEnv, CONNECTOR_EXTRA_CLIENT_IDS: 'http://a.example/client.json' }),
    ).toThrow(/must be https:\/\/ URLs, comma separated/);
    // Every entry must be https: one good id doesn't let a plain http one through beside it.
    expect(() =>
      loadEnv({
        ...baseEnv,
        CONNECTOR_EXTRA_CLIENT_IDS: 'https://a.example/client.json, http://b.example/client.json',
      }),
    ).toThrow(/must be https:\/\/ URLs, comma separated/);
  });

  it('reads the report settings, with a daily cap of 20 by default', () => {
    const env = loadEnv({
      ...baseEnv,
      ...githubApp,
      GITHUB_ISSUES_REPOSITORY: 'owner/repo',
      REPORTS_EMAIL: 'owner@example.com',
    });

    expect(env.GITHUB_ISSUES_APP_ID).toBe('123');
    expect(env.GITHUB_ISSUES_INSTALLATION_ID).toBe('42');
    expect(env.GITHUB_ISSUES_REPOSITORY).toBe('owner/repo');
    expect(env.REPORTS_EMAIL).toBe('owner@example.com');
    expect(env.REPORT_LIMIT_PER_DAY).toBe(20);
    expect(loadEnv(baseEnv).GITHUB_ISSUES_PRIVATE_KEY).toBeUndefined();
  });

  it('requires the GitHub App settings together, with a repository written owner/name', () => {
    expect(() => loadEnv({ ...baseEnv, ...githubApp })).toThrow(
      /GITHUB_ISSUES_REPOSITORY is required with the GitHub App/,
    );
    expect(() =>
      loadEnv({
        ...baseEnv,
        ...githubApp,
        GITHUB_ISSUES_INSTALLATION_ID: '',
        GITHUB_ISSUES_REPOSITORY: 'owner/repo',
      }),
    ).toThrow(/go together/);
    expect(() =>
      loadEnv({
        ...baseEnv,
        ...githubApp,
        GITHUB_ISSUES_APP_ID: 'my-app',
        GITHUB_ISSUES_REPOSITORY: 'owner/repo',
      }),
    ).toThrow(/must be a number[\s\S]*GITHUB_ISSUES_APP_ID/);
    expect(() => loadEnv({ ...baseEnv, GITHUB_ISSUES_REPOSITORY: 'just-a-name' })).toThrow(
      /must be owner\/name/,
    );
  });

  it('rejects an App id with anything around its digits', () => {
    for (const id of ['123abc', 'abc123']) {
      for (const name of ['GITHUB_ISSUES_APP_ID', 'GITHUB_ISSUES_INSTALLATION_ID']) {
        expect(() =>
          loadEnv({ ...baseEnv, ...githubApp, [name]: id, GITHUB_ISSUES_REPOSITORY: 'owner/repo' }),
        ).toThrow(new RegExp(`must be a number[\\s\\S]*${name}`));
      }
    }
  });

  it('rejects a repository with anything around owner/name', () => {
    for (const repository of ['owner/repo/issues', 'https://github.com/owner/repo']) {
      expect(() => loadEnv({ ...baseEnv, GITHUB_ISSUES_REPOSITORY: repository })).toThrow(
        /must be owner\/name/,
      );
    }
  });

  it('names the invalid variable', () => {
    expect(() => loadEnv({ ...baseEnv, BETTER_AUTH_SECRET: 'short' })).toThrow(
      /BETTER_AUTH_SECRET/,
    );
    expect(() => loadEnv({ ...baseEnv, BETTER_AUTH_URL: 'not a url' })).toThrow(
      /must be a URL[\s\S]*BETTER_AUTH_URL/,
    );
    expect(() => loadEnv({ ...baseEnv, EMAIL_LIMIT_PER_DAY: '0' })).toThrow(/EMAIL_LIMIT_PER_DAY/);
  });
});

describe('secrets stay out of logs and errors', () => {
  const env = loadEnv({
    ...baseEnv,
    GITHUB_CLIENT_ID: 'gh-id',
    GITHUB_CLIENT_SECRET: 'gh-client-secret-value',
    RESEND_API_KEY: 're_api_key_value',
    SENTRY_DSN: 'https://dsn-key-value@o0.ingest.sentry.io/0',
    ...githubApp,
    GITHUB_ISSUES_REPOSITORY: 'owner/repo',
    FACTORY_REPORTS_TOKEN: 'factory-reports-token-value-0123456789abcdef',
  });

  const secrets = [
    secret,
    'db-password',
    'gh-client-secret-value',
    're_api_key_value',
    'dsn-key-value',
    'github-app-private-key-value',
    'factory-reports-token-value-0123456789abcdef',
  ];

  it('the whole env, logged or serialised, shows none of them', () => {
    const lines: string[] = [];
    const log = createLogger({ stream: { write: (line) => void lines.push(line) } });

    log.info({ env }, 'config');
    const outputs = [JSON.stringify(env), String(env.BETTER_AUTH_SECRET), lines.join('\n')];

    for (const output of outputs) {
      for (const value of secrets) expect(output).not.toContain(value);
    }

    expect(lines.join('\n')).toContain('gh-id');
  });

  it('a rejected secret is not echoed in the startup error', () => {
    const tooShort = 'short-but-real-secret';

    expect(() => loadEnv({ ...baseEnv, BETTER_AUTH_SECRET: tooShort })).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining(tooShort) }),
    );
  });
});
