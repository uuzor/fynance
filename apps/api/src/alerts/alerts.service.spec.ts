import { describe, expect, it } from 'vitest';
import type { ConvexService } from '../db/convex.service.js';
import { AlertsService, type AlertEvaluationResult } from './alerts.service.js';

const ORG = '11111111-1111-1111-1111-111111111111';

const result: AlertEvaluationResult = {
  active: 2,
  created: 1,
  updated: 1,
  resolved: 0,
  byType: {
    margin_deterioration: { active: 0, created: 0, updated: 0, resolved: 0, muted: false },
    unmatched_expense: { active: 1, created: 1, updated: 0, resolved: 0, muted: false },
    missing_receipt: { active: 0, created: 0, updated: 0, resolved: 0, muted: false },
    unbilled_extra: { active: 0, created: 0, updated: 0, resolved: 0, muted: false },
    duplicate: { active: 1, created: 0, updated: 1, resolved: 0, muted: false },
  },
};

describe('AlertsService', () => {
  it('delegates evaluation to Convex', async () => {
    const calls: Array<{ path: string; args: Record<string, unknown> }> = [];
    const convex = {
      query: async () => null,
      mutation: async (path: string, args: Record<string, unknown>) => {
        calls.push({ path, args });
        return result;
      },
    } as unknown as ConvexService;
    const service = new AlertsService(convex);

    await expect(service.evaluate(ORG)).resolves.toEqual(result);
    expect(calls).toEqual([{ path: 'alerts:evaluate', args: { orgId: ORG } }]);
  });
});
