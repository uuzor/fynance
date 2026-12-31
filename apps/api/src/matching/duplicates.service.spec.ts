import { describe, expect, it } from 'vitest';
import type { ConvexService } from '../db/convex.service.js';
import { DuplicatesService } from './duplicates.service.js';

const ORG = '11111111-1111-1111-1111-111111111111';
const COST = '22222222-2222-2222-2222-222222222222';

describe('DuplicatesService', () => {
  it('delegates detection with the configured window', async () => {
    const calls: Array<{ path: string; args: Record<string, unknown> }> = [];
    const result = {
      linked: true,
      state: 'proposed' as const,
      primaryCostRecordId: COST,
      duplicateCostRecordId: COST,
    };
    const convex = {
      query: async () => null,
      mutation: async (path: string, args: Record<string, unknown>) => {
        calls.push({ path, args });
        return result;
      },
    } as unknown as ConvexService;

    await expect(new DuplicatesService(convex).detect(ORG, COST, 7)).resolves.toBe(
      result,
    );
    expect(calls).toEqual([
      {
        path: 'matching:detectDuplicate',
        args: { orgId: ORG, costRecordId: COST, windowDays: 7 },
      },
    ]);
  });
});
