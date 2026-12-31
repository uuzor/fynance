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
    await expect(service.sweep(ORG, 25)).resolves.toEqual({
      ...swept,
      classified: 0,
    });
    expect(calls).toEqual([
      {
        path: 'matching:process',
        args: { orgId: ORG, costRecordId: COST, workerId: 'worker-1' },
      },
      { path: 'matching:runSweep', args: { orgId: ORG, limit: 25 } },
    ]);
  });

  it('classifies only ambiguous exceptions and records the model', async () => {
    const saved: Array<{ model: string; matches: unknown[] }> = [];
    const convex = {
      query: async (path: string) => {
        if (path === 'matching:exceptionCosts') return [{ id: COST }];
        if (path === 'matching:costFacts') {
          return {
            intent: 'receipt',
            amountCents: 48000,
            vendorName: 'Home Depot',
            incurredOn: '2026-12-24',
            currency: 'USD',
            description: 'Deck materials',
            lineItems: [],
            jobHint: null,
            confidence: 0.6,
            model: 'provider-import',
            sourceText: 'Home Depot | Deck materials',
            workerName: 'Ray',
            matchMethod: null,
            status: 'unmatched',
          };
        }
        return null;
      },
      mutation: async () => ({}),
    } as unknown as ConvexService;
    const matching = {
      candidatesForAi: async () => [
        { jobId: 'job-1', rulesScore: 0.6 },
        { jobId: 'job-2', rulesScore: 0.58 },
      ],
      saveAiCandidates: async (
        _orgId: string,
        _costId: string,
        model: string,
        matches: unknown[],
      ) => {
        saved.push({ model, matches });
        return [];
      },
    };
    const classifier = {
      configured: true,
      classify: async () => ({
        model: 'test-model',
        matches: [{ jobId: 'job-1', confidence: 0.8, reason: 'deck', evidence: [] }],
      }),
    };
    const service = new CostIngestService(
      convex,
      matching as never,
      classifier as never,
    );

    await expect(service.classifyExceptions(ORG)).resolves.toBe(1);
    expect(saved).toEqual([
      {
        model: 'llm:test-model',
        matches: [{ jobId: 'job-1', confidence: 0.8, reason: 'deck', evidence: [] }],
      },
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
