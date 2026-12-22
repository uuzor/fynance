import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConnectionsService } from '../../connections/connections.service.js';
import { JobberClient, JobberGraphqlError } from './jobber.client.js';

function client() {
  const connections = { accessToken: vi.fn().mockResolvedValue('token-123') };
  return new JobberClient(connections as unknown as ConnectionsService);
}

function respond(body: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => body } as Response;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('JobberClient', () => {
  it('sends the bearer token and API version header', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(respond({ data: { account: { id: '1', name: 'Acme' } } }));

    const result = await client().withToken<{ account: { id: string } }>(
      'token-123',
      'query { account { id } }',
    );

    expect(result.data.account.id).toBe('1');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.getjobber.com/api/graphql');
    expect(init?.headers).toMatchObject({
      authorization: 'Bearer token-123',
      'x-jobber-graphql-version': expect.any(String),
    });
  });

  it('returns the query cost from extensions', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      respond({ data: { ok: true }, extensions: { cost: { actualQueryCost: 42 } } }),
    );
    const result = await client().withToken<{ ok: boolean }>('t', 'query { ok }');
    expect(result.cost).toBe(42);
  });

  it('throws on GraphQL errors even with HTTP 200', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      respond({ errors: [{ message: 'Field "jobCosting" does not exist' }] }),
    );
    await expect(client().withToken('t', 'query { x }')).rejects.toBeInstanceOf(JobberGraphqlError);
  });

  it('retries a throttled query and then succeeds', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        respond({ errors: [{ message: 'throttled', extensions: { code: 'THROTTLED' } }] }),
      )
      .mockResolvedValueOnce(respond({ data: { ok: true } }));

    const result = await client().withToken<{ ok: boolean }>('t', 'query { ok }');
    expect(result.data.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('surfaces an HTTP failure with the provider message', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      respond({ errors: [{ message: 'invalid token' }] }, 401),
    );
    await expect(client().withToken('t', 'query { x }')).rejects.toThrow(/invalid token/);
  });

  it('reports missing fields from the schema probe', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      respond({
        data: {
          __schema: {
            types: [
              { name: 'Job', fields: [{ name: 'id' }, { name: 'title' }] },
              { name: 'Expense', fields: [{ name: 'id' }, { name: 'total' }] },
            ],
          },
        },
      }),
    );

    const report = await client().probe('org', 'connection');
    expect(report.Job.missing).toContain('jobNumber');
    expect(report.Expense.missing).toContain('linkedJob');
    expect(report.User.missing).toContain('name');
  });
});
