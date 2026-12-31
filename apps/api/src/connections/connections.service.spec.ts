import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConvexService } from '../db/convex.service.js';
import { ConnectionsService, normaliseReturnTo } from './connections.service.js';

const ORG_ID = 'f1a2b3c4-0000-4000-8000-000000000001';

interface StateRecord {
  state: string;
  orgId: string;
  provider: string;
  codeVerifier: string;
  redirectUri: string;
  returnTo: string;
}

function fakeConvex() {
  const states = new Map<string, StateRecord>();
  const calls: Array<{ path: string; args: Record<string, unknown> }> = [];

  const query = vi.fn(async (path: string, args: Record<string, unknown>) => {
    calls.push({ path, args });
    if (path === 'connections:stateReturnTo') {
      return states.get(String(args.state))?.returnTo ?? null;
    }
    return null;
  });

  const mutation = vi.fn(async (path: string, args: Record<string, unknown>) => {
    calls.push({ path, args });
    if (path === 'connections:createState') {
      states.set(String(args.state), {
        state: String(args.state),
        orgId: String(args.orgId),
        provider: String(args.provider),
        codeVerifier: String(args.codeVerifier),
        redirectUri: String(args.redirectUri),
        returnTo: String(args.returnTo),
      });
      return null;
    }
    if (path === 'connections:consumeState') {
      const record = states.get(String(args.state));
      if (!record || record.provider !== args.provider) return null;
      states.delete(record.state);
      return {
        org_id: record.orgId,
        code_verifier: record.codeVerifier,
        redirect_uri: record.redirectUri,
        return_to: record.returnTo,
      };
    }
    if (path === 'connections:upsertConnection') return 'conn-1';
    if (path === 'connections:storeCredential') return null;
    return null;
  });

  return {
    convex: { query, mutation } as unknown as ConvexService,
    states,
    calls,
    query,
    mutation,
  };
}

function stubProviderEnv() {
  vi.stubEnv('JOBBER_CLIENT_ID', 'jobber-client');
  vi.stubEnv('JOBBER_CLIENT_SECRET', 'jobber-secret');
  vi.stubEnv('QBO_CLIENT_ID', 'qbo-client');
  vi.stubEnv('QBO_CLIENT_SECRET', 'qbo-secret');
  vi.stubEnv('APP_BASE_URL', 'http://localhost:3001');
  vi.stubEnv('TOKEN_ENCRYPTION_KEY', Buffer.alloc(32, 7).toString('base64'));
}

describe('ConnectionsService OAuth flows', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('normalises app-relative return paths and rejects absolute URLs', () => {
    expect(normaliseReturnTo(undefined)).toBe('/app/connections');
    expect(normaliseReturnTo('/onboarding?step=jobber')).toBe(
      '/onboarding?step=jobber',
    );
    expect(() => normaliseReturnTo('//evil.example')).toThrow(
      'returnTo must be an app-relative path',
    );
    expect(() => normaliseReturnTo('https://evil.example')).toThrow(
      'returnTo must be an app-relative path',
    );
    expect(() => normaliseReturnTo('/has space')).toThrow(
      'returnTo must be an app-relative path',
    );
  });

  it('stores the return path with Jobber PKCE state', async () => {
    stubProviderEnv();
    const fake = fakeConvex();
    const service = new ConnectionsService(fake.convex);
    const result = await service.createAuthorization(
      ORG_ID,
      '/onboarding?step=jobber',
    );
    expect(result.url).toContain('https://api.getjobber.com/api/oauth/authorize');
    const url = new URL(result.url);
    expect(url.searchParams.get('state')).toBe(result.state);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(fake.mutation).toHaveBeenCalledWith(
      'connections:createState',
      expect.objectContaining({
        state: result.state,
        orgId: ORG_ID,
        provider: 'jobber',
        returnTo: '/onboarding?step=jobber',
      }),
    );
    expect(fake.states.get(result.state)).toMatchObject({
      orgId: ORG_ID,
      provider: 'jobber',
      returnTo: '/onboarding?step=jobber',
    });
    await expect(service.returnToForState(result.state)).resolves.toBe(
      '/onboarding?step=jobber',
    );
    await expect(service.returnToForState('bad-state')).resolves.toBe(
      '/app/connections',
    );
  });

  it('refuses to start Jobber OAuth when credentials are missing', async () => {
    vi.stubEnv('JOBBER_CLIENT_ID', '');
    vi.stubEnv('JOBBER_CLIENT_SECRET', '');
    const fake = fakeConvex();
    const service = new ConnectionsService(fake.convex);
    await expect(service.createAuthorization(ORG_ID)).rejects.toThrow(
      'Jobber is not configured on this server',
    );
    expect(fake.mutation).not.toHaveBeenCalled();
  });

  it('builds the QuickBooks authorize URL and stores state', async () => {
    stubProviderEnv();
    const fake = fakeConvex();
    const service = new ConnectionsService(fake.convex);
    const result = await service.createQuickBooksAuthorization(
      ORG_ID,
      '/onboarding?step=quickbooks',
    );
    const url = new URL(result.url);
    expect(url.origin).toBe('https://appcenter.intuit.com');
    expect(url.pathname).toBe('/connect/oauth2');
    expect(url.searchParams.get('client_id')).toBe('qbo-client');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('scope')).toBe(
      'com.intuit.quickbooks.accounting',
    );
    expect(url.searchParams.get('redirect_uri')).toBe(
      'http://localhost:3001/api/oauth/quickbooks/callback',
    );
    expect(url.searchParams.get('state')).toBe(result.state);
    expect(fake.mutation).toHaveBeenCalledWith(
      'connections:createState',
      expect.objectContaining({
        state: result.state,
        orgId: ORG_ID,
        provider: 'quickbooks',
        returnTo: '/onboarding?step=quickbooks',
      }),
    );
  });

  it('refuses to start QuickBooks OAuth when credentials are missing', async () => {
    vi.stubEnv('QBO_CLIENT_ID', '');
    vi.stubEnv('QBO_CLIENT_SECRET', '');
    vi.stubEnv('QUICKBOOKS_CLIENT_ID', '');
    vi.stubEnv('QUICKBOOKS_CLIENT_SECRET', '');
    const fake = fakeConvex();
    const service = new ConnectionsService(fake.convex);
    await expect(service.createQuickBooksAuthorization(ORG_ID)).rejects.toThrow(
      'QuickBooks is not configured on this server',
    );
    expect(fake.mutation).not.toHaveBeenCalled();
  });

  it('exchanges the QuickBooks code, stores the connection and completes onboarding', async () => {
    stubProviderEnv();
    const fake = fakeConvex();
    const service = new ConnectionsService(fake.convex);
    const { state } = await service.createQuickBooksAuthorization(
      ORG_ID,
      '/onboarding?step=quickbooks',
    );
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          access_token: 'qbo-access',
          refresh_token: 'qbo-refresh',
          expires_in: 3600,
          scope: 'com.intuit.quickbooks.accounting',
        }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await service.completeQuickBooksAuthorization(
      'auth-code',
      state,
      '123456789',
    );
    expect(result).toEqual({
      orgId: ORG_ID,
      connectionId: 'conn-1',
      returnTo: '/onboarding?step=quickbooks',
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fake.states.has(state)).toBe(false);
    expect(fake.mutation).toHaveBeenCalledWith(
      'connections:upsertConnection',
      expect.objectContaining({
        orgId: ORG_ID,
        provider: 'quickbooks',
        externalAccountId: '123456789',
        onboardingStep: 'quickbooks',
      }),
    );
    expect(fake.mutation).toHaveBeenCalledWith(
      'connections:storeCredential',
      expect.objectContaining({ orgId: ORG_ID, connectionId: 'conn-1' }),
    );

    await expect(
      service.completeQuickBooksAuthorization('code', state, '123'),
    ).rejects.toThrow('unknown or expired state');
    await expect(
      service.completeQuickBooksAuthorization('code', state, 'not-a-realm'),
    ).rejects.toThrow('missing or invalid QuickBooks realmId');
  });

  it('completes Jobber authorization and returns the stored path', async () => {
    stubProviderEnv();
    const fake = fakeConvex();
    const service = new ConnectionsService(fake.convex);
    const { state } = await service.createAuthorization(
      ORG_ID,
      '/app/connections',
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            access_token: 'jobber-access',
            refresh_token: 'jobber-refresh',
            expires_in: 3600,
            scope: 'jobs:read',
          }),
      })),
    );
    const result = await service.completeAuthorization(
      'code',
      state,
      async () => ({ id: 'acct-1', name: 'Acme' }),
    );
    expect(result).toEqual({
      orgId: ORG_ID,
      connectionId: 'conn-1',
      returnTo: '/app/connections',
    });
    expect(fake.mutation).toHaveBeenCalledWith(
      'connections:upsertConnection',
      expect.objectContaining({
        orgId: ORG_ID,
        provider: 'jobber',
        externalAccountId: 'acct-1',
        onboardingStep: 'jobber',
      }),
    );
    expect(fake.mutation).toHaveBeenCalledWith(
      'connections:storeCredential',
      expect.objectContaining({ orgId: ORG_ID, connectionId: 'conn-1' }),
    );
  });
});
