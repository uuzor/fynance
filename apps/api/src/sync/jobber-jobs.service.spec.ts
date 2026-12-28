import { describe, expect, it } from 'vitest';
import type { ConvexService } from '../db/convex.service.js';
import type { JobberClient } from '../providers/jobber/jobber.client.js';
import type { JobberJob } from '../providers/jobber/jobber.types.js';
import { JobberJobSyncService } from './jobber-jobs.service.js';

const ORG = 'f1a2b3c4-0000-4000-8000-000000000001';
const CONNECTION = 'f1a2b3c4-0000-4000-8000-000000000201';

const node = {
  id: 'job-1',
  jobNumber: 1042,
  title: 'Johnson install',
  jobStatus: 'SCHEDULED',
  jobType: 'INSTALL',
  startAt: '2026-12-29T14:00:00.000Z',
  endAt: '2026-12-29T18:00:00.000Z',
  completedAt: null,
  total: 1250,
  invoicedTotal: 0,
  updatedAt: '2026-12-26T12:00:00.000Z',
  client: { id: 'client-1', companyName: 'Maple St LLC' },
  property: { id: 'property-1', address: { street1: '412 Maple St', city: 'Austin' } },
  visits: { nodes: [] },
  lineItems: { nodes: [] },
} as unknown as JobberJob;

function fakeJobber(pages: { nodes: JobberJob[]; hasNextPage: boolean; endCursor: string | null }[]) {
  const calls: Record<string, unknown>[] = [];
  let index = 0;
  const query = async (_org: string, _connection: string, _query: string, variables: Record<string, unknown>) => {
    calls.push(variables);
    const page = pages[Math.min(index, pages.length - 1)];
    index += 1;
    return {
      data: {
        jobs: {
          edges: page.nodes.map((row) => ({ node: row })),
          pageInfo: { hasNextPage: page.hasNextPage, endCursor: page.endCursor },
        },
      },
      cost: 4,
    };
  };
  return { client: { query } as unknown as JobberClient, calls };
}

function fakeConvex() {
  const calls: { path: string; args: Record<string, unknown> }[] = [];
  const mutation = async (path: string, args: Record<string, unknown>) => {
    calls.push({ path, args });
    if (path === 'sync:startRun') return 'run-1';
    if (path === 'sync:upsertJobberJobs') {
      const jobs = args.jobs as unknown[];
      return { seen: jobs.length, created: jobs.length, updated: 0, skipped: 0 };
    }
    if (path === 'sync:finishRun' || path === 'connections:touchSynced') return true;
    throw new Error(`unexpected mutation: ${path}`);
  };
  return { convex: { mutation } as unknown as ConvexService, calls };
}

describe('JobberJobSyncService', () => {
  it('maps a Jobber page, applies it to Convex and records a successful run', async () => {
    const jobber = fakeJobber([
      { nodes: [node], hasNextPage: false, endCursor: null },
    ]);
    const { convex, calls } = fakeConvex();
    const service = new JobberJobSyncService(convex, jobber.client);

    const stats = await service.sync(ORG, CONNECTION, 'backfill');

    expect(stats).toMatchObject({
      fetched: 1,
      created: 1,
      updated: 0,
      skipped: 0,
      pages: 1,
      cost: 4,
    });
    const upsert = calls.find((call) => call.path === 'sync:upsertJobberJobs');
    expect(upsert?.args.jobs).toEqual([
      expect.objectContaining({
        externalId: 'job-1',
        jobNumber: '1042',
        status: 'scheduled',
        quotedTotalCents: 125000,
      }),
    ]);
    expect(calls.filter((call) => call.path === 'sync:finishRun')[0]?.args).toMatchObject({
      status: 'succeeded',
      error: null,
    });
    expect(calls.some((call) => call.path === 'connections:touchSynced')).toBe(true);
  });

  it('follows cursors and batches mapped jobs in groups of 25', async () => {
    const nodes = Array.from({ length: 26 }, (_, index) => ({
      ...(node as unknown as Record<string, unknown>),
      id: `job-${index + 1}`,
    })) as unknown as JobberJob[];
    const jobber = fakeJobber([
      { nodes: nodes.slice(0, 26), hasNextPage: false, endCursor: null },
    ]);
    const { convex, calls } = fakeConvex();
    const service = new JobberJobSyncService(convex, jobber.client);

    await service.sync(ORG, CONNECTION, 'incremental');

    const upserts = calls.filter((call) => call.path === 'sync:upsertJobberJobs');
    expect(upserts.map((call) => (call.args.jobs as unknown[]).length)).toEqual([25, 1]);
  });

  it('records a failed run and surfaces the provider error', async () => {
    const jobber = {
      client: {
        query: async () => {
          throw new Error('jobber exploded');
        },
      } as unknown as JobberClient,
    };
    const { convex, calls } = fakeConvex();
    const service = new JobberJobSyncService(convex, jobber.client);

    await expect(service.sync(ORG, CONNECTION, 'backfill')).rejects.toThrow('jobber exploded');

    const finish = calls.find((call) => call.path === 'sync:finishRun');
    expect(finish?.args).toMatchObject({
      status: 'failed',
      error: 'jobber exploded',
    });
  });
});
