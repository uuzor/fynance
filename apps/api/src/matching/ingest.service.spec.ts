import { describe, expect, it } from 'vitest';
import type { ConvexService } from '../db/convex.service.js';
import { CostIngestService } from './ingest.service.js';

const ORG = '11111111-1111-1111-1111-111111111111';
const COST = '22222222-2222-2222-2222-222222222222';

describe('CostIngestService', () => {
  it('delegates process and sweep to Convex', async () => {
    const calls: Array<{ path: string; args: Record<string, unknown> }> = [];
    const processed = { skipped: false, duplicate: null, candidates: [] };
    const swept = { processed: 1, skipped: 0, failed: 0, duplicates: 0, proposed: 1 };
    const convex = {
      query: async () => null,
      mutation: async (path: string, args: Record<string, unknown>) => {
        calls.push({ path, args });
        return path === 'matching:process' ? processed : swept;
      },
    } as unknown as ConvexService;
    const service = new CostIngestService(convex);

    await expect(service.process(ORG, COST, 'worker-1')).resolves.toBe(processed);
    await expect(service.sweep(ORG, 25)).resolves.toBe(swept);
    expect(calls).toEqual([
      {
        path: 'matching:process',
        args: { orgId: ORG, costRecordId: COST, workerId: 'worker-1' },
      },
      { path: 'matching:runSweep', args: { orgId: ORG, limit: 25 } },
    ]);
  });

  it('returns a failed sweep when Convex is unavailable', async () => {
    const convex = {
      query: async () => null,
      mutation: async () => {
        throw new Error('down');
      },
    } as unknown as ConvexService;

    await expect(new CostIngestService(convex).sweep(ORG)).resolves.toMatchObject({
      failed: 1,
    });
  });
});
