import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DbService } from '../db/db.service.js';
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

function fakeDb() {
  const states = new Map<string, StateRecord>();
  const executed: string[] = [];

  const handler = async (sql: string, params: unknown[] = []) => {
    executed.push(sql);
    if (sql.includes('delete from oauth_state where expires_at <= now()')) {
      return { rows: [], rowCount: 0 };
    }
    if (sql.includes('insert into oauth_state')) {
      const provider = sql.includes("'quickbooks'") ? 'quickbooks' : 'jobber';
      states.set(String(params[0]), {
        state: String(params[0]),
        orgId: String(params[1]),
        provider,
        codeVerifier: String(params[2]),
        redirectUri: String(params[3]),
        returnTo: String(params[4]),
      });
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('delete from oauth_state')) {
      const state = String(params[0]);
      const record = states.get(state);
      if (!record || !sql.includes(`provider = '${record.provider}'`)) {
        return { rows: [], rowCount: 0 };
      }
      states.delete(state);
      if (sql.includes('returning code_verifier')) {
        return {
          rows: [
            {
              code_verifier: record.codeVerifier,
              redirect_uri: record.redirectUri,
              return_to: record.returnTo,
            },
          ],
          rowCount: 1,
        };
      }
      return {
        rows: [{ redirect_uri: record.redirectUri, return_to: record.returnTo }],
        rowCount: 1,
      };
    }
    if (sql.includes('select return_to from oauth_state')) {
      const record = states.get(String(params[0]));
      return {
        rows: record ? [{ return_to: record.returnTo }] : [],
        rowCount: record ? 1 : 0,
      };
    }
    if (sql.includes('insert into connection')) {
      return { rows: [{ id: 'conn-1' }], rowCount: 1 };
    }
    if (sql.includes('insert into connection_credential')) {
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('from connection_credential')) {
      return { rows: [], rowCount: 0 };
    }
    return { rows: [], rowCount: 0 };
  };

  const client = { query: handler };
  const db = {
    query: handler,
    withOrg: async (_orgId: string, fn: (c: typeof client) => Promise<unknown>) => fn(client),
  };
  return { db: db as unknown as DbService, states, executed };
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
    expect(normaliseReturnTo('/onboarding?step=jobber')).toBe('/onboarding?step=jobber');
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
    const fake = fakeDb();
    const service = new ConnectionsService(fake.db);
    const result = await service.createAuthorization(ORG_ID, '/onboarding?step=jobber');
    expect(result.url).toContain('https://api.getjobber.com/api/oauth/authorize');
    const url = new URL(result.url);
    expect(url.searchParams.get('state')).toBe(result.state);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    const stored = fake.states.get(result.state);
    expect(stored).toMatchObject({
      orgId: ORG_ID,
      provider: 'jobber',
      returnTo: '/onboarding?step=jobber',
    });
    await expect(service.returnToForState(result.state)).resolves.toBe(
      '/onboarding?step=jobber',
    );
    await expect(service.returnToForState('bad-state')).resolves.toBe('/app/connections');
  });

  it('refuses to start Jobber OAuth when credentials are missing', async () => {
    vi.stubEnv('JOBBER_CLIENT_ID', '');
    vi.stubEnv('JOBBER_CLIENT_SECRET', '');
    const fake = fakeDb();
    const service = new ConnectionsService(fake.db);
    await expect(service.createAuthorization(ORG_ID)).rejects.toThrow(
      'Jobber is not configured on this server',
    );
  });

  it('builds the QuickBooks authorize URL and stores state', async () => {
    stubProviderEnv();
    const fake = fakeDb();
    const service = new ConnectionsService(fake.db);
    const result = await service.createQuickBooksAuthorization(
      ORG_ID,
      '/onboarding?step=quickbooks',
    );
    const url = new URL(result.url);
    expect(url.origin).toBe('https://appcenter.intuit.com');
    expect(url.pathname).toBe('/connect/oauth2');
    expect(url.searchParams.get('client_id')).toBe('qbo-client');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('scope')).toBe('com.intuit.quickbooks.accounting');
    expect(url.searchParams.get('redirect_uri')).toBe(
      'http://localhost:3001/api/oauth/quickbooks/callback',
    );
    expect(url.searchParams.get('state')).toBe(result.state);
    expect(fake.states.get(result.state)).toMatchObject({
      orgId: ORG_ID,
      provider: 'quickbooks',
      returnTo: '/onboarding?step=quickbooks',
    });
  });

  it('refuses to start QuickBooks OAuth when credentials are missing', async () => {
    vi.stubEnv('QBO_CLIENT_ID', '');
    vi.stubEnv('QBO_CLIENT_SECRET', '');
    vi.stubEnv('QUICKBOOKS_CLIENT_ID', '');
    vi.stubEnv('QUICKBOOKS_CLIENT_SECRET', '');
    const fake = fakeDb();
    const service = new ConnectionsService(fake.db);
    await expect(service.createQuickBooksAuthorization(ORG_ID)).rejects.toThrow(
      'QuickBooks is not configured on this server',
    );
  });

  it('exchanges the QuickBooks code, stores the connection and completes onboarding', async () => {
    stubProviderEnv();
    const fake = fakeDb();
    const service = new ConnectionsService(fake.db);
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
    expect(
      fake.executed.some((sql) => sql.includes('insert into connection')),
    ).toBe(true);
    expect(
      fake.executed.some(
        (sql) => sql.includes('org_onboarding') && sql.includes('quickbooks_status'),
      ),
    ).toBe(true);

    await expect(
      service.completeQuickBooksAuthorization('code', state, '123'),
    ).rejects.toThrow('unknown or expired state');
    await expect(
      service.completeQuickBooksAuthorization('code', state, 'not-a-realm'),
    ).rejects.toThrow('missing or invalid QuickBooks realmId');
  });

  it('completes Jobber authorization and returns the stored path', async () => {
    stubProviderEnv();
    const fake = fakeDb();
    const service = new ConnectionsService(fake.db);
    const { state } = await service.createAuthorization(ORG_ID, '/app/connections');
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
    const result = await service.completeAuthorization('code', state, async () => ({
      id: 'acct-1',
      name: 'Acme',
    }));
    expect(result).toEqual({
      orgId: ORG_ID,
      connectionId: 'conn-1',
      returnTo: '/app/connections',
    });
    expect(
      fake.executed.some(
        (sql) => sql.includes('org_onboarding') && sql.includes('jobber_status'),
      ),
    ).toBe(true);
  });
});
