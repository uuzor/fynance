// @ts-nocheck -- cross-package Convex generated types are checked by `convex dev`.
import { convexTest } from 'convex-test';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { api } from '../../../../convex/_generated/api.js';
import schema from '../../../../convex/schema.js';
import { JobClassifier } from '../ai/job-classifier.js';
import { StepFunClient } from '../ai/stepfun.client.js';

if (process.env.STEPFUN_LIVE_TESTS === '1' && !process.env.STEPFUN_API_KEY) {
  try {
    process.loadEnvFile(fileURLToPath(new URL('../../.env', import.meta.url)));
  } catch {
    // The test skips below when no key is available.
  }
}

const live = process.env.STEPFUN_LIVE_TESTS === '1';
const hasKey = Boolean(process.env.STEPFUN_API_KEY);
const ORG = 'org-pipeline-test';
const NOW = '2026-12-24T12:00:00.000Z';
const modules = import.meta.glob('../../../../convex/**/*.ts');

describe.skipIf(!live || !hasKey)('Jobber sync to classified match', () => {
  it('imports a job and expense, scores rules, then classifies the exception', async () => {
    const t = convexTest({ schema, modules });
    await t.run(async (ctx) => {
      await ctx.db.insert('org', {
        id: ORG,
        name: 'G&M Outdoor',
        timezone: 'America/Chicago',
        currency: 'USD',
        plan: null,
        loaded_rate_cents: null,
        created_at: NOW,
        updated_at: NOW,
      });
    });

    await t.mutation(api.sync.upsertJobberJobs, {
      orgId: ORG,
      jobs: [
        {
          externalId: 'job-johnson',
          jobNumber: '1042',
          title: 'Johnson backyard deck',
          status: 'in_progress',
          rawStatus: 'IN_PROGRESS',
          jobType: 'install',
          startAt: '2026-12-23T08:00:00Z',
          endAt: null,
          completedAt: null,
          quotedTotalCents: 850000,
          invoicedTotalCents: 0,
          sourceUpdatedAt: '2026-12-23T18:00:00Z',
          client: { externalId: 'customer-johnson', displayName: 'Pat Johnson' },
          property: {
            externalId: 'property-johnson',
            line1: '12 Maple St',
            line2: null,
            city: 'Austin',
            region: 'TX',
            postalCode: '78701',
            country: 'US',
          },
          visits: [
            {
              externalId: 'visit-johnson',
              startAt: '2026-12-23T08:00:00Z',
              endAt: '2026-12-23T16:00:00Z',
              status: 'COMPLETED',
              assignedWorkers: [{ externalId: 'worker-ray', displayName: 'Ray' }],
            },
          ],
          estimateLines: [
            {
              externalId: 'line-deck',
              lineType: 'material',
              description: 'Composite deck boards',
              quantity: 20,
              unit: null,
              unitCostCents: 2500,
              unitPriceCents: 3500,
              totalCents: 50000,
              category: 'Materials',
              itemExternalId: null,
            },
          ],
          raw: {},
        },
        {
          externalId: 'job-smith',
          jobNumber: '1050',
          title: 'Smith bathroom remodel',
          status: 'scheduled',
          rawStatus: 'SCHEDULED',
          jobType: 'remodel',
          startAt: '2026-12-10T08:00:00Z',
          endAt: null,
          completedAt: null,
          quotedTotalCents: 1200000,
          invoicedTotalCents: 0,
          sourceUpdatedAt: '2026-12-10T18:00:00Z',
          client: { externalId: 'customer-smith', displayName: 'Alex Smith' },
          property: {
            externalId: 'property-smith',
            line1: '9 Oak Ave',
            line2: null,
            city: 'Dallas',
            region: 'TX',
            postalCode: '75201',
            country: 'US',
          },
          visits: [],
          estimateLines: [
            {
              externalId: 'line-tile',
              lineType: 'material',
              description: 'Bathroom tile',
              quantity: 10,
              unit: null,
              unitCostCents: 4000,
              unitPriceCents: 6000,
              totalCents: 60000,
              category: 'Materials',
              itemExternalId: null,
            },
          ],
          raw: {},
        },
      ],
    });

    const imported = await t.run(async (ctx) => {
      const jobs = await ctx.db.query('job').collect();
      const job = jobs.find((row) => row.source_external_id === 'job-johnson');
      const assignment = await ctx.db.query('visit_assignment').first();
      return { jobId: job?.id ?? null, assignment };
    });
    expect(imported.jobId).toBeTruthy();
    expect(imported.assignment).toBeTruthy();

    await t.mutation(api.sync.upsertJobberExpenses, {
      orgId: ORG,
      expenses: [
        {
          externalId: 'expense-home-depot',
          amountCents: 48000,
          incurredOn: '2026-12-24',
          description: 'Home Depot receipt for Johnson backyard deck',
          linkedJobExternalId: null,
          raw: {},
        },
      ],
    });

    const cost = await t.run(async (ctx) =>
      ctx.db
        .query('cost_record')
        .withIndex('by_org_ingest', (q) =>
          q.eq('org_id', ORG).eq('ingest_key', 'jobber:expense:expense-home-depot'),
        )
        .first(),
    );
    expect(cost).toBeTruthy();

    const processed = await t.mutation(api.matching.process, {
      orgId: ORG,
      costRecordId: cost!.id,
      workerId: null,
    });
    expect(processed.skipped).toBe(false);
    expect(processed.candidates.length).toBeGreaterThan(0);

    const candidates = await t.query(api.matching.candidatesForAi, {
      orgId: ORG,
      costRecordId: cost!.id,
      workerId: null,
    });
    const facts = await t.query(api.matching.costFacts, {
      orgId: ORG,
      costRecordId: cost!.id,
      workerId: null,
    });
    expect(candidates.length).toBeGreaterThan(0);
    expect(facts?.amountCents).toBe(48000);
    expect(facts?.vendorName ?? facts?.sourceText).toContain('Home Depot');

    const classifier = new JobClassifier(new StepFunClient());
    const result = await classifier.classify({
      facts: facts!,
      candidates,
      workerName: 'Ray',
      orgName: 'G&M Outdoor',
    });
    expect(result).not.toBeNull();
    expect(result?.matches[0]?.jobId).toBe(imported.jobId);

    await t.mutation(api.matching.saveAiCandidates, {
      orgId: ORG,
      costRecordId: cost!.id,
      modelVersion: `llm:${result!.model}`,
      candidates: result!.matches,
    });

    const saved = await t.run(async (ctx) => {
      const record = await ctx.db
        .query('cost_record')
        .withIndex('by_org_ingest', (q) =>
          q.eq('org_id', ORG).eq('ingest_key', 'jobber:expense:expense-home-depot'),
        )
        .first();
      const matches = await ctx.db
        .query('match_candidate')
        .withIndex('by_record_model', (q) =>
          q.eq('cost_record_id', cost!.id).eq('model_version', `llm:${result!.model}`),
        )
        .collect();
      return { record, matches };
    });
    expect(saved.record?.match_method).toBe(`llm:${result!.model}`);
    expect(saved.record?.status).toBe('proposed');
    expect(saved.matches.length).toBeGreaterThan(0);

    await t.mutation(api.matching.runSweep, { orgId: ORG, limit: 10 });
    const afterSweep = await t.run(async (ctx) =>
      ctx.db
        .query('cost_record')
        .withIndex('by_org_ingest', (q) =>
          q.eq('org_id', ORG).eq('ingest_key', 'jobber:expense:expense-home-depot'),
        )
        .first(),
    );
    expect(afterSweep?.match_method).toBe(`llm:${result!.model}`);
  }, 120_000);
});
