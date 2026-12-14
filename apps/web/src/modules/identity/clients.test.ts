import { describe, expect, it } from 'vitest';
import { connectorScopes } from './clients';

describe('connectorScopes', () => {
  it('keeps the known scopes, in order, each once', () => {
    expect(connectorScopes('offline_access connector offline_access')).toEqual([
      'offline_access',
      'connector',
    ]);
  });

  it('drops scopes the Connector does not know', () => {
    expect(connectorScopes('openid connector profile')).toEqual(['connector']);
  });

  it('finds none in a scope parameter of only unknown scopes', () => {
    expect(connectorScopes('openid email')).toEqual([]);
  });

  it('finds none when there is no scope parameter', () => {
    expect(connectorScopes(null)).toEqual([]);
  });
});
