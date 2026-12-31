import { v } from 'convex/values';
import { mutation, query } from './_generated/server';
import {
  byOrg,
  fail,
  getByUuid,
  getOrg,
  manyBy,
  newId,
  nowIso,
  oneBy,
  recomputeJobCostSummary,
  replaceProviderAllocations,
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

const assignedWorkerValidator = v.object({
  externalId: v.string(),
  displayName: v.string(),
});

const visitValidator = v.object({
  externalId: v.string(),
  startAt: nullableString,
  endAt: nullableString,
  status: nullableString,
  assignedWorkers: v.array(assignedWorkerValidator),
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

const expenseValidator = v.object({
  externalId: v.string(),
  amountCents: v.number(),
  incurredOn: v.string(),
  description: nullableString,
  linkedJobExternalId: nullableString,
  raw: v.any(),
});

const timesheetValidator = v.object({
  externalId: v.string(),
  minutes: v.number(),
  workDate: v.string(),
  startedAt: nullableString,
  endedAt: nullableString,
  billRateCents: nullableNumber,
  approved: v.optional(v.union(v.boolean(), v.null())),
  payable: v.optional(v.union(v.boolean(), v.null())),
  jobExternalId: nullableString,
  worker: clientValidator,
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
    if (!['succeeded', 'failed', 'partial'].includes(args.status)) {
      fail('bad_request', 'run status must be succeeded, partial or failed');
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
        let visitId: string;
        if (existingVisit) {
          visitId = existingVisit.id;
          await ctx.db.patch(existingVisit._id, visitFields);
        } else {
          visitId = newId();
          await ctx.db.insert('job_visit', {
            id: visitId,
            org_id: args.orgId,
            source_provider: 'jobber',
            source_external_id: visit.externalId,
            ...visitFields,
          });
        }

        const existingAssignments = await manyBy(ctx, 'visit_assignment', 'by_visit', {
          visit_id: visitId,
        });
        const assignedWorkerIds = new Set<string>();
        for (const assigned of visit.assignedWorkers) {
          const existingWorker = await oneBy(ctx, 'worker', 'by_org_source', {
            org_id: args.orgId,
            source_provider: 'jobber',
            source_external_id: assigned.externalId,
          });
          let workerId: string;
          if (existingWorker) {
            workerId = existingWorker.id;
            if (existingWorker.display_name !== assigned.displayName) {
              await ctx.db.patch(existingWorker._id, {
                display_name: assigned.displayName,
              });
            }
          } else {
            workerId = newId();
            await ctx.db.insert('worker', {
              id: workerId,
              org_id: args.orgId,
              source_provider: 'jobber',
              source_external_id: assigned.externalId,
              display_name: assigned.displayName,
              is_active: true,
              loaded_rate_cents: null,
              qbo_employee_id: null,
              phone_e164: null,
              preferred_channel: 'sms',
            });
          }
          assignedWorkerIds.add(workerId);
          if (!existingAssignments.some((row) => row.worker_id === workerId)) {
            await ctx.db.insert('visit_assignment', {
              id: newId(),
              org_id: args.orgId,
              visit_id: visitId,
              worker_id: workerId,
            });
          }
        }
        for (const assignment of existingAssignments) {
          if (!assignedWorkerIds.has(assignment.worker_id)) {
            await ctx.db.delete(assignment._id);
          }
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

export const upsertJobberExpenses = mutation({
  args: {
    orgId: v.string(),
    expenses: v.array(expenseValidator),
  },
  handler: async (ctx, args) => {
    const org = await getOrg(ctx, args.orgId);
    const now = nowIso();
    let created = 0;
    let updated = 0;

    for (const expense of args.expenses) {
      const ingestKey = `jobber:expense:${expense.externalId}`;
      const existing = await oneBy(ctx, 'cost_record', 'by_org_ingest', {
        org_id: args.orgId,
        ingest_key: ingestKey,
      });
      const priorAllocations = existing
        ? await manyBy(ctx, 'cost_allocation', 'by_record', {
            cost_record_id: existing.id,
          })
        : [];
      const manualAllocated = priorAllocations
        .filter((row) => row.source !== 'provider_link' && row.created_by != null)
        .reduce((sum, row) => sum + Number(row.amount_cents), 0);
      const amountCents =
        !expense.linkedJobExternalId &&
        manualAllocated > expense.amountCents
          ? Number(existing.amount_cents)
          : expense.amountCents;

      let recordId: string;
      if (existing) {
        recordId = existing.id;
        await ctx.db.patch(existing._id, {
          source: 'fsm',
          source_provider: 'jobber',
          source_external_id: expense.externalId,
          cost_type: 'material',
          amount_cents: amountCents,
          description: expense.description ?? existing.description ?? null,
          incurred_on: expense.incurredOn,
          raw: expense.raw,
          updated_at: now,
        });
        updated += 1;
      } else {
        recordId = newId();
        await ctx.db.insert('cost_record', {
          id: recordId,
          org_id: args.orgId,
          source: 'fsm',
          source_provider: 'jobber',
          source_external_id: expense.externalId,
          cost_type: 'material',
          status: 'unmatched',
          amount_cents: amountCents,
          allocated_cents: 0,
          currency: org.currency ?? 'USD',
          vendor_id: null,
          vendor_name_raw: null,
          description: expense.description ?? null,
          incurred_on: expense.incurredOn,
          confidence: null,
          match_method: null,
          superseded_by_id: null,
          ingest_key: ingestKey,
          created_by: null,
          raw: expense.raw,
          created_at: now,
          updated_at: now,
        });
        created += 1;
      }

      const job = expense.linkedJobExternalId
        ? await oneBy(ctx, 'job', 'by_org_source', {
            org_id: args.orgId,
            source_provider: 'jobber',
            source_external_id: expense.linkedJobExternalId,
          })
        : null;

      await replaceProviderAllocations(
        ctx,
        args.orgId,
        recordId,
        job && amountCents > 0 ? [{ jobId: job.id, amountCents }] : [],
        { authoritative: Boolean(job) },
      );
      if (job) {
        await ctx.db.patch((await getByUuid(ctx, 'cost_record', recordId))._id, {
          match_method: 'provider_link',
          confidence: 1,
        });
      }
    }

    return { seen: args.expenses.length, created, updated, skipped: 0 };
  },
});

async function recomputeJobWorkerDay(
  ctx: any,
  orgId: string,
  jobId: string | null,
  workerId: string | null,
  workDate: string | null,
): Promise<void> {
  if (!jobId || !workerId || !workDate) return;
  const entries = (await byOrg(ctx, 'time_entry', orgId)).filter(
    (row) =>
      row.job_id === jobId &&
      row.worker_id === workerId &&
      String(row.work_date).slice(0, 10) === workDate,
  );
  const minutes = entries.reduce((sum, row) => sum + Number(row.minutes ?? 0), 0);
  const existing = await oneBy(ctx, 'job_worker_day', 'by_job_worker_date', {
    job_id: jobId,
    worker_id: workerId,
    work_date: workDate,
  });
  if (minutes > 0) {
    if (existing) {
      await ctx.db.patch(existing._id, { minutes, source: 'timesheet' });
    } else {
      await ctx.db.insert('job_worker_day', {
        id: newId(),
        org_id: orgId,
        job_id: jobId,
        worker_id: workerId,
        work_date: workDate,
        minutes,
        source: 'timesheet',
      });
    }
  } else if (existing) {
    await ctx.db.delete(existing._id);
  }
}

export const upsertJobberTimesheets = mutation({
  args: {
    orgId: v.string(),
    timesheets: v.array(timesheetValidator),
  },
  handler: async (ctx, args) => {
    const org = await getOrg(ctx, args.orgId);
    const now = nowIso();
    let created = 0;
    let updated = 0;

    for (const entry of args.timesheets) {
      let workerId: string | null = null;
      if (entry.worker) {
        const existingWorker = await oneBy(ctx, 'worker', 'by_org_source', {
          org_id: args.orgId,
          source_provider: 'jobber',
          source_external_id: entry.worker.externalId,
        });
        if (existingWorker) {
          workerId = existingWorker.id;
          await ctx.db.patch(existingWorker._id, {
            display_name: entry.worker.displayName,
          });
        } else {
          workerId = newId();
          await ctx.db.insert('worker', {
            id: workerId,
            org_id: args.orgId,
            source_provider: 'jobber',
            source_external_id: entry.worker.externalId,
            display_name: entry.worker.displayName,
            is_active: true,
            loaded_rate_cents: null,
            qbo_employee_id: null,
            phone_e164: null,
            preferred_channel: 'sms',
          });
        }
      }

      const job = entry.jobExternalId
        ? await oneBy(ctx, 'job', 'by_org_source', {
            org_id: args.orgId,
            source_provider: 'jobber',
            source_external_id: entry.jobExternalId,
          })
        : null;
      const ingestKey = `jobber:timesheet:${entry.externalId}`;
      const existing = await oneBy(ctx, 'time_entry', 'by_org_ingest', {
        org_id: args.orgId,
        ingest_key: ingestKey,
      });
      const previous = existing
        ? {
            jobId: existing.job_id,
            workerId: existing.worker_id,
            workDate: existing.work_date,
          }
        : null;
      const fields = {
        job_id: job?.id ?? null,
        worker_id: workerId,
        source_provider: 'jobber',
        source_external_id: entry.externalId,
        work_date: entry.workDate,
        started_at: entry.startedAt ?? null,
        ended_at: entry.endedAt ?? null,
        minutes: entry.minutes,
        bill_rate_cents: entry.billRateCents ?? null,
        currency: org.currency ?? 'USD',
        status:
          entry.approved === false
            ? 'unapproved'
            : job?.id
              ? 'matched'
              : 'unmatched',
        approved: entry.approved ?? null,
        payable: entry.payable ?? null,
        confidence: null,
        raw: entry.raw,
        updated_at: now,
      };
      if (existing) {
        await ctx.db.patch(existing._id, fields);
        updated += 1;
      } else {
        await ctx.db.insert('time_entry', {
          id: newId(),
          org_id: args.orgId,
          loaded_rate_cents: null,
          ingest_key: ingestKey,
          created_at: now,
          ...fields,
        });
        created += 1;
      }

      await recomputeJobWorkerDay(
        ctx,
        args.orgId,
        job?.id ?? null,
        workerId,
        entry.workDate,
      );
      if (
        previous &&
        (previous.jobId !== (job?.id ?? null) ||
          previous.workerId !== workerId ||
          previous.workDate !== entry.workDate)
      ) {
        await recomputeJobWorkerDay(
          ctx,
          args.orgId,
          previous.jobId,
          previous.workerId,
          previous.workDate,
        );
      }
      await recomputeJobCostSummary(ctx, job?.id ?? null);
      if (previous?.jobId && previous.jobId !== job?.id) {
        await recomputeJobCostSummary(ctx, previous.jobId);
      }
    }

    return { seen: args.timesheets.length, created, updated, skipped: 0 };
  },
});

export const getCursor = query({
  args: {
    orgId: v.string(),
    connectionId: v.string(),
    resource: v.string(),
  },
  handler: async (ctx, args) => {
    const row = await oneBy(ctx, 'sync_cursor', 'by_connection_resource', {
      connection_id: args.connectionId,
      resource: args.resource,
    });
    if (!row || row.org_id !== args.orgId) return null;
    return {
      cursor: row.cursor ?? null,
      lastRunAt: row.last_run_at ?? null,
      lastSuccessAt: row.last_success_at ?? null,
      status: row.status,
    };
  },
});

export const saveCursor = mutation({
  args: {
    orgId: v.string(),
    connectionId: v.string(),
    resource: v.string(),
    cursor: v.any(),
    status: v.string(),
  },
  handler: async (ctx, args) => {
    const connection = await getByUuid(ctx, 'connection', args.connectionId);
    if (!connection || connection.org_id !== args.orgId) {
      fail('not_found', 'connection not found');
    }
    const existing = await oneBy(ctx, 'sync_cursor', 'by_connection_resource', {
      connection_id: args.connectionId,
      resource: args.resource,
    });
    const now = nowIso();
    const fields = {
      cursor: args.cursor,
      last_run_at: now,
      last_success_at:
        args.status === 'succeeded' || args.status === 'partial'
          ? now
          : (existing?.last_success_at ?? null),
      status: args.status,
    };
    if (existing) {
      await ctx.db.patch(existing._id, fields);
    } else {
      await ctx.db.insert('sync_cursor', {
        id: newId(),
        org_id: args.orgId,
        connection_id: args.connectionId,
        resource: args.resource,
        ...fields,
      });
    }
    return true;
  },
});

export const listRuns = query({
  args: { orgId: v.string(), connectionId: v.string(), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const rows = (await byOrg(ctx, 'sync_run', args.orgId))
      .filter((row) => row.connection_id === args.connectionId)
      .sort((a, b) => {
        const at = String(b.started_at).localeCompare(String(a.started_at));
        return at !== 0 ? at : a.id < b.id ? 1 : -1;
      })
      .slice(0, Math.min(Math.max(Math.trunc(args.limit ?? 25), 1), 100));
    return rows.map((row) => ({
      id: row.id,
      resource: row.resource,
      mode: row.mode,
      status: row.status,
      started_at: row.started_at,
      finished_at: row.finished_at,
      stats: row.stats,
      error: row.error,
    }));
  },
});
