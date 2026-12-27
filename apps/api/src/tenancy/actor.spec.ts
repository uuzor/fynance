import type { PoolClient } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { runWithRequestContext } from '../observability/request-context.js';
import { resolveActorId } from './actor.js';

const ORG = 'f1a2b3c4-0000-4000-8000-000000000001';

describe('resolveActorId', () => {
  it('uses the signed-in user when the request context matches the org', async () => {
    const query = vi.fn();
    const client = { query } as unknown as PoolClient;
    const actor = await runWithRequestContext(
      { requestId: 'req-1', orgId: ORG, userId: 'user-9' },
      () => resolveActorId(client, ORG),
    );
    expect(actor).toBe('user-9');
    expect(query).not.toHaveBeenCalled();
  });

  it('falls back to the senior member outside a request context', async () => {
    const query = vi.fn().mockResolvedValue({
      rows: [{ user_id: 'fallback-owner' }],
      rowCount: 1,
    });
    const client = { query } as unknown as PoolClient;
    await expect(resolveActorId(client, ORG)).resolves.toBe('fallback-owner');
    expect(query).toHaveBeenCalledTimes(1);
  });
});
