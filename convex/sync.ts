import { v } from 'convex/values';
import { mutation } from './_generated/server';
import {
  fail,
  getByUuid,
  getOrg,
  manyBy,
  newId,
  nowIso,
  oneBy,
  recomputeJobCostSummary,
} from './lib';

const nullableString = v.optional(v.union(v.string(), v.null()));
const nullableNumber = v.optional(v.union(v.number(), v.null()));

const clientValidator = v.union(
  v.object({
    externalId: v.string(),
    displayName: v.string(),
  }),
  v.null(),
);

const propertyValidator = v.object({
  externalId: nullableString,
  line1: nullableString,
  line2: nullableString,
  city: nullableString,
  region: nullableString,
  postalCode: nullableString,
  country: nullableString,
});

const visitValidator = v.object({
  externalId: v.string(),
  startAt: nullableString,
  endAt: nullableString,
  status: nullableString,
});

const estimateLineValidator = v.object({
  externalId: v.string(),
  lineType: v.string(),
  description: nullableString,
  quantity: nullableNumber,
  unit: nullableString,
  unitCostCents: nullableNumber,
  unitPriceCents: nullableNumber,
  totalCents: v.number(),
  category: nullableString,
  itemExternalId: nullableString,
});

const jobberJobValidator = v.object({
  externalId: v.string(),
  jobNumber: nullableString,
  title: nullableString,
  status: v.string(),
  rawStatus: nullableString,
  jobType: nullableString,
  startAt: nullableString,
  endAt: nullableString,
  completedAt: nullableString,
  quotedTotalCents: nullableNumber,
  invoicedTotalCents: v.number(),
  sourceUpdatedAt: nullableString,
  client: clientValidator,
  property: propertyValidator,
  visits: v.array(visitValidator),
  estimateLines: v.union(v.array(estimateLineValidator), v.null()),
  raw: v.any(),
});

export const startRun = mutation({
  args: {
    orgId: v.string(),
    connectionId: v.string(),
    resource: v.string(),
    mode: v.string(),
    stats: v.any(),
  },
  handler: async (ctx, args) => {
    const connection = await getByUuid(ctx, 'connection', args.connectionId);
    if (!connection || connection.org_id !== args.orgId) {
      fail('not_found', 'connection not found');
    }
    const id = newId();
    await ctx.db.insert('sync_run', {
      id,
      org_id: args.orgId,
      connection_id: args.connectionId,
      resource: args.resource,
      mode: args.mode,
      status: 'running',
      started_at: nowIso(),
      finished_at: null,
      stats: args.stats,
      error: null,
    });
    return id;
  },
});

export const finishRun = mutation({
  args: {
    orgId: v.string(),
    runId: v.string(),
    status: v.string(),
    stats: v.any(),
    error: v.union(v.string(), v.null()),
  },
  handler: async (ctx, args) => {
    if (args.status !== 'succeeded' && args.status !== 'failed') {
      fail('bad_request', 'run status must be succeeded or failed');
    }
    const run = await getByUuid(ctx, 'sync_run', args.runId);
    if (!run || run.org_id !== args.orgId) fail('not_found', 'sync run not found');
    await ctx.db.patch(run._id, {
      status: args.status,
      finished_at: nowIso(),
      stats: args.stats,
      error: args.error,
    });
    return true;
  },
});

/**
 * Apply one page of mapped Jobber jobs. Nest owns the GraphQL call and
 * normalisation; this transaction owns tenant-scoped upserts and summaries.
 */
export const upsertJobberJobs = mutation({
  args: {
    orgId: v.string(),
    jobs: v.array(jobberJobValidator),
  },
  handler: async (ctx, args) => {
    const org = await getOrg(ctx, args.orgId);
    const now = nowIso();
    let created = 0;
    let updated = 0;
    let skipped = 0;

    for (const job of args.jobs) {
      let customerId: string | null = null;
      if (job.client) {
        const existingCustomer = await oneBy(ctx, 'customer', 'by_org_source', {
          org_id: args.orgId,
          source_provider: 'jobber',
          source_external_id: job.client.externalId,
        });
        if (existingCustomer) {
          customerId = existingCustomer.id;
          if (existingCustomer.display_name !== job.client.displayName) {
            await ctx.db.patch(existingCustomer._id, {
              display_name: job.client.displayName,
              updated_at: now,
            });
          }
        } else {
          customerId = newId();
          await ctx.db.insert('customer', {
            id: customerId,
            org_id: args.orgId,
            source_provider: 'jobber',
            source_external_id: job.client.externalId,
            display_name: job.client.displayName,
            email: null,
            phone: null,
            qbo_customer_id: null,
            created_at: now,
            updated_at: now,
          });
        }
      }

      let propertyId: string | null = null;
      if (job.property.externalId) {
        const existingProperty = await oneBy(ctx, 'property', 'by_org_source', {
          org_id: args.orgId,
          source_provider: 'jobber',
          source_external_id: job.property.externalId,
        });
        const propertyFields = {
          customer_id: customerId,
          line1: job.property.line1 ?? null,
          line2: job.property.line2 ?? null,
          city: job.property.city ?? null,
          region: job.property.region ?? null,
          postal_code: job.property.postalCode ?? null,
          country: job.property.country ?? null,
        };
        if (existingProperty) {
          propertyId = existingProperty.id;
          await ctx.db.patch(existingProperty._id, propertyFields);
        } else {
          propertyId = newId();
          await ctx.db.insert('property', {
            id: propertyId,
            org_id: args.orgId,
            source_provider: 'jobber',
            source_external_id: job.property.externalId,
            ...propertyFields,
            latitude: null,
            longitude: null,
          });
        }
      }

      const existingJob = await oneBy(ctx, 'job', 'by_org_source', {
        org_id: args.orgId,
        source_provider: 'jobber',
        source_external_id: job.externalId,
      });
      if (
        existingJob?.source_updated_at &&
        job.sourceUpdatedAt &&
        job.sourceUpdatedAt < existingJob.source_updated_at
      ) {
        skipped += 1;
        continue;
      }

      const providerFields = {
        job_number: job.jobNumber ?? null,
        title: job.title ?? null,
        status: job.status,
        raw_status: job.rawStatus ?? null,
        job_type: job.jobType ?? null,
        customer_id: customerId,
        property_id: propertyId,
        start_at: job.startAt ?? null,
        end_at: job.endAt ?? null,
        completed_at: job.completedAt ?? null,
        quoted_total_cents: job.quotedTotalCents ?? null,
        invoiced_total_cents: job.invoicedTotalCents,
        source_updated_at: job.sourceUpdatedAt ?? null,
        synced_at: now,
        raw: job.raw,
        updated_at: now,
      };

      let jobId: string;
      if (existingJob) {
        jobId = existingJob.id;
        await ctx.db.patch(existingJob._id, providerFields);
        updated += 1;
      } else {
        jobId = newId();
        await ctx.db.insert('job', {
          id: jobId,
          org_id: args.orgId,
          source_provider: 'jobber',
          source_external_id: job.externalId,
          display_name: null,
          reference: null,
          currency: org.currency ?? 'USD',
          qbo_project_id: null,
          data_hash: null,
          created_at: now,
          ...providerFields,
        });
        created += 1;
      }

      for (const visit of job.visits) {
        const existingVisit = await oneBy(ctx, 'job_visit', 'by_org_source', {
          org_id: args.orgId,
          source_provider: 'jobber',
          source_external_id: visit.externalId,
        });
        const visitFields = {
          job_id: jobId,
          start_at: visit.startAt ?? null,
          end_at: visit.endAt ?? null,
          status: visit.status ?? null,
          property_id: propertyId,
        };
        if (existingVisit) {
          await ctx.db.patch(existingVisit._id, visitFields);
        } else {
          await ctx.db.insert('job_visit', {
            id: newId(),
            org_id: args.orgId,
            source_provider: 'jobber',
            source_external_id: visit.externalId,
            ...visitFields,
          });
        }
      }

      if (job.estimateLines !== null) {
        const existingLines = await manyBy(ctx, 'estimate_line', 'by_job', {
          job_id: jobId,
        });
        for (const line of existingLines) {
          if (line.org_id === args.orgId && line.source_provider === 'jobber') {
            await ctx.db.delete(line._id);
          }
        }
        for (const line of job.estimateLines) {
          await ctx.db.insert('estimate_line', {
            id: newId(),
            org_id: args.orgId,
            job_id: jobId,
            source_provider: 'jobber',
            source_external_id: line.externalId,
            line_type: line.lineType,
            description: line.description ?? null,
            quantity: line.quantity ?? null,
            unit: line.unit ?? null,
            unit_cost_cents: line.unitCostCents ?? null,
            unit_price_cents: line.unitPriceCents ?? null,
            total_cents: line.totalCents,
            category: line.category ?? null,
            item_external_id: line.itemExternalId ?? null,
          });
        }
      }

      await recomputeJobCostSummary(ctx, jobId);
    }

    return { seen: args.jobs.length, created, updated, skipped };
  },
});
