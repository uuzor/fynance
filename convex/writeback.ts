import { v } from 'convex/values';
import { mutation, query } from './_generated/server';
import {
  byOrg,
  fail,
  getByUuid,
  getSettingsDoc,
  jobLabel,
  newId,
  nowIso,
  resolveActorId,
  writeAudit,
  type Ctx,
} from './lib';

const nullableString = v.union(v.string(), v.null());
const WRITEBACK_OPERATION = 'purchase.create';
const BLOCKING_STATUSES = new Set([
  'approved',
  'sent',
  'succeeded',
  'failed',
  'needs_manual',
]);

function day(value: unknown): string | null {
  if (!value) return null;
  return String(value).slice(0, 10);
}

function newBatchId(now = new Date()): string {
  const yy = String(now.getUTCFullYear()).slice(-2);
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `QBO-${yy}${mm}-${newId().slice(0, 4).toUpperCase()}`;
}

interface EligibleItem {
  costRecordId: string;
  jobId: string | null;
  jobLabel: string | null;
  jobNumber: string | null;
  jobReference: string | null;
  allocations: { jobId: string | null; amountCents: number }[];
  amountCents: number;
  allocatedCents: number;
  vendor: string | null;
  incurredOn: string | null;
  source: string;
  channel: 'qbo' | 'whatsapp';
}

async function loadEligible(
  ctx: Ctx,
  orgId: string,
  jobId?: string | null,
  costRecordIds?: string[] | null,
): Promise<EligibleItem[]> {
  const [records, allocations, jobs, writebacks] = await Promise.all([
    byOrg(ctx, 'cost_record', orgId),
    byOrg(ctx, 'cost_allocation', orgId),
    byOrg(ctx, 'job', orgId),
    byOrg(ctx, 'write_back', orgId),
  ]);
  const jobById = new Map(jobs.map((row) => [row.id, row]));
  const blocked = new Set(
    writebacks
      .filter((row) => BLOCKING_STATUSES.has(row.status))
      .map((row) => row.cost_record_id),
  );
  const allocationsByRecord = new Map<string, any[]>();
  for (const allocation of allocations) {
    const list = allocationsByRecord.get(allocation.cost_record_id) ?? [];
    list.push(allocation);
    allocationsByRecord.set(allocation.cost_record_id, list);
  }
  const requested =
    costRecordIds && costRecordIds.length > 0 ? new Set(costRecordIds) : null;

  return records
    .filter((row) => {
      if (row.status !== 'matched') return false;
      if (row.superseded_by_id) return false;
      const amount = Number(row.amount_cents);
      if (amount <= 0 || Number(row.allocated_cents) !== amount) return false;
      if (blocked.has(row.id)) return false;
      if (
        (row.source === 'qbo' || row.source_provider === 'quickbooks') &&
        row.source_external_id
      ) {
        return false;
      }
      return !requested || requested.has(row.id);
    })
    .sort((a, b) => {
      const at = String(a.incurred_on).localeCompare(String(b.incurred_on));
      return at !== 0 ? at : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    })
    .flatMap((row) => {
      const recordAllocations = allocationsByRecord.get(row.id) ?? [];
      const relevant = jobId
        ? recordAllocations.filter((allocation) => allocation.job_id === jobId)
        : recordAllocations;
      if (jobId && relevant.length === 0) return [];
      const allocations =
        relevant.length > 0
          ? relevant.map((allocation) => ({
              jobId: allocation.job_id as string | null,
              amountCents: Number(allocation.amount_cents),
            }))
          : [{ jobId: null, amountCents: Number(row.allocated_cents) }];
      const primary = allocations[0];
      const job = primary?.jobId ? jobById.get(primary.jobId) : null;
      const source = String(row.source ?? '');
      return [
        {
          costRecordId: row.id,
          jobId: primary?.jobId ?? null,
          jobLabel: job ? jobLabel(job) || null : null,
          jobNumber: job?.job_number ?? null,
          jobReference:
            job?.reference?.trim() ||
            job?.job_number?.trim() ||
            (primary?.jobId ? primary.jobId.slice(0, 8) : null),
          allocations,
          amountCents: Number(row.amount_cents),
          allocatedCents: Number(row.allocated_cents),
          vendor: row.vendor_name_raw ?? null,
          incurredOn: day(row.incurred_on),
          source,
          channel:
            source === 'qbo' || source === 'quickbooks' ? 'qbo' : 'whatsapp',
        },
      ];
    });
}

export const eligible = query({
  args: {
    orgId: v.string(),
    jobId: v.optional(nullableString),
    costRecordIds: v.optional(v.union(v.array(v.string()), v.null())),
  },
  handler: async (ctx, args) => {
    const items = await loadEligible(
      ctx,
      args.orgId,
      args.jobId ?? null,
      args.costRecordIds ?? null,
    );
    return {
      items,
      count: items.length,
      totalCents: items.reduce((sum, item) => sum + item.amountCents, 0),
    };
  },
});

export const createDryRunBatch = mutation({
  args: {
    orgId: v.string(),
    jobId: v.optional(nullableString),
    costRecordIds: v.optional(v.union(v.array(v.string()), v.null())),
    trigger: v.optional(nullableString),
    actorId: v.optional(nullableString),
    batchId: v.optional(nullableString),
  },
  handler: async (ctx, args) => {
    const eligible = await loadEligible(
      ctx,
      args.orgId,
      args.jobId ?? null,
      args.costRecordIds ?? null,
    );
    if (eligible.length === 0) {
      return { batchId: null, approved: 0, skipped: 0, items: [] };
    }
    const batchId = args.batchId ?? newBatchId();
    const trigger = args.trigger ?? 'manual';
    const now = nowIso();
    const actorId = await resolveActorId(ctx, args.orgId, args.actorId ?? null);
    const batchRecordId = newId();
    const totalCents = eligible.reduce((sum, item) => sum + item.amountCents, 0);
    await ctx.db.insert('write_back_batch', {
      id: batchRecordId,
      batch_id: batchId,
      org_id: args.orgId,
      trigger,
      execution_mode: 'dry_run',
      status: 'running',
      total_cents: totalCents,
      entry_count: eligible.length,
      succeeded_count: 0,
      failed_count: 0,
      capability: null,
      created_by: actorId,
      sent_at: null,
      recalled_at: null,
      created_at: now,
      updated_at: now,
    });
    const items = [];
    for (const [index, item] of eligible.entries()) {
      const writeBackId = newId();
      const externalId = `DRY-${batchId}-${index + 1}`;
      await ctx.db.insert('write_back', {
        id: writeBackId,
        org_id: args.orgId,
        cost_record_id: item.costRecordId,
        target_provider: 'quickbooks',
        operation: WRITEBACK_OPERATION,
        idempotency_key: `qbo:${WRITEBACK_OPERATION}:${item.costRecordId}`,
        request: {
          dryRun: true,
          batchId,
          costRecordId: item.costRecordId,
          jobId: item.jobId,
          jobLabel: item.jobLabel,
          allocations: item.allocations,
          amountCents: item.amountCents,
          vendor: item.vendor,
          incurredOn: item.incurredOn,
        },
        status: 'succeeded',
        external_id: externalId,
        external_sync_token: null,
        attempts: 0,
        last_error: null,
        approved_by: actorId,
        approved_at: now,
        completed_at: now,
        created_at: now,
      });
      await ctx.db.insert('outbox', {
        id: newId(),
        org_id: args.orgId,
        aggregate_type: 'write_back',
        aggregate_id: writeBackId,
        event_type: 'writeback.execute',
        payload: { batchId, writeBackId, trigger, dryRun: true },
        status: 'dispatched',
        attempts: 0,
        available_at: now,
        created_at: now,
        dispatched_at: now,
        last_error: null,
      });
      await ctx.db.insert('write_back_batch_item', {
        id: newId(),
        org_id: args.orgId,
        batch_id: batchId,
        write_back_id: writeBackId,
        cost_record_id: item.costRecordId,
        status: 'succeeded',
        external_id: externalId,
        amount_cents: item.amountCents,
        vendor: item.vendor,
        incurred_on: item.incurredOn,
        error: null,
        created_at: now,
        updated_at: now,
      });
      items.push({
        writeBackId,
        costRecordId: item.costRecordId,
        status: 'succeeded',
        externalId,
      });
    }
    await ctx.db.patch(batchRecordId, {
      status: 'succeeded',
      succeeded_count: items.length,
      sent_at: now,
      updated_at: now,
    });
    await writeAudit(ctx, {
      orgId: args.orgId,
      actorId,
      action: 'write_back.batch.dry_run',
      entityType: 'write_back_batch',
      entityId: batchId,
      after: { batchId, trigger, entries: items.length, mode: 'dry_run' },
    });
    return {
      batchId,
      approved: items.length,
      skipped: 0,
      items,
    };
  },
});

export const recallDryRunBatch = mutation({
  args: {
    orgId: v.string(),
    batchId: v.string(),
    actorId: v.optional(nullableString),
  },
  handler: async (ctx, args) => {
    const batch = (await byOrg(ctx, 'write_back_batch', args.orgId)).find(
      (row) => row.batch_id === args.batchId,
    );
    const outbox = (await byOrg(ctx, 'outbox', args.orgId)).filter(
      (row) =>
        row.aggregate_type === 'write_back' &&
        row.event_type === 'writeback.execute' &&
        row.payload?.batchId === args.batchId,
    );
    if (!batch && outbox.length === 0) fail('not_found', 'batch not found');
    if (outbox.some((row) => row.payload?.dryRun !== true)) {
      fail('conflict', 'only dry-run batches can be recalled');
    }
    if (batch && batch.execution_mode !== 'dry_run') {
      fail('conflict', 'only dry-run batches can be recalled');
    }
    const writeBackIds = new Set(
      outbox.map((row) => row.payload?.writeBackId ?? row.aggregate_id),
    );
    const writebacks = (await byOrg(ctx, 'write_back', args.orgId)).filter(
      (row) => writeBackIds.has(row.id),
    );
    for (const row of writebacks) await ctx.db.delete(row._id);
    for (const row of outbox) await ctx.db.delete(row._id);
    const now = nowIso();
    if (batch) {
      await ctx.db.patch(batch._id, {
        status: 'recalled',
        recalled_at: now,
        updated_at: now,
      });
      const batchItems = (await byOrg(ctx, 'write_back_batch_item', args.orgId)).filter(
        (row) => row.batch_id === args.batchId,
      );
      for (const row of batchItems) {
        await ctx.db.patch(row._id, { status: 'recalled', updated_at: now });
      }
    }
    const actorId = await resolveActorId(ctx, args.orgId, args.actorId ?? null);
    await writeAudit(ctx, {
      orgId: args.orgId,
      actorId,
      action: 'write_back.batch.recall',
      entityType: 'write_back_batch',
      entityId: args.batchId,
      before: { batchId: args.batchId, entries: writebacks.length },
      after: { batchId: args.batchId, recalled: true },
    });
    return {
      batchId: args.batchId,
      recalled: writebacks.length,
      mode: 'dry_run',
    };
  },
});

export const list = query({
  args: { orgId: v.string(), status: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    const [rows, costs] = await Promise.all([
      byOrg(ctx, 'write_back', args.orgId),
      byOrg(ctx, 'cost_record', args.orgId),
    ]);
    const costById = new Map(costs.map((row) => [row.id, row]));
    return {
      items: rows
        .filter((row) => !args.status || row.status === args.status)
        .sort((a, b) => {
          const at = String(b.created_at).localeCompare(String(a.created_at));
          return at !== 0 ? at : a.id < b.id ? 1 : -1;
        })
        .slice(0, 200)
        .map((row) => {
          const cost = costById.get(row.cost_record_id);
          return {
            id: row.id,
            costRecordId: row.cost_record_id,
            status: row.status,
            operation: row.operation,
            idempotencyKey: row.idempotency_key,
            externalId: row.external_id,
            attempts: Number(row.attempts ?? 0),
            lastError: row.last_error,
            createdAt: new Date(row.created_at).toISOString(),
            completedAt: row.completed_at
              ? new Date(row.completed_at).toISOString()
              : null,
            vendor: cost?.vendor_name_raw ?? null,
            amountCents: Number(cost?.amount_cents ?? 0),
            incurredOn: day(cost?.incurred_on),
          };
        }),
    };
  },
});

export const latestBatch = query({
  args: { orgId: v.string() },
  handler: async (ctx, args) => {
    const batch = (await byOrg(ctx, 'write_back_batch', args.orgId))
      .filter((row) => row.status !== 'recalled')
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
    if (batch) {
      return {
        batchId: batch.batch_id,
        createdAt: batch.created_at,
        trigger: batch.trigger,
        dryRun: batch.execution_mode === 'dry_run',
        entries: Number(batch.entry_count ?? 0),
        status: batch.status,
        totalCents: Number(batch.total_cents ?? 0),
      };
    }
    const events = (await byOrg(ctx, 'outbox', args.orgId))
      .filter(
        (row) =>
          row.aggregate_type === 'write_back' &&
          row.event_type === 'writeback.execute' &&
          typeof row.payload?.batchId === 'string',
      )
      .sort((a, b) => {
        const at = String(b.created_at).localeCompare(String(a.created_at));
        return at !== 0 ? at : a.id < b.id ? 1 : -1;
      });
    const latest = events[0];
    if (!latest) return null;
    const batchId = latest.payload.batchId as string;
    const batchEvents = events.filter((row) => row.payload?.batchId === batchId);
    return {
      batchId,
      createdAt: latest.created_at,
      trigger: latest.payload?.trigger ?? null,
      dryRun: latest.payload?.dryRun === true,
      entries: batchEvents.length,
      status: 'sent',
      totalCents: null,
    };
  },
});

export const listBatches = query({
  args: { orgId: v.string(), status: v.optional(v.union(v.string(), v.null())), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const rows = (await byOrg(ctx, 'write_back_batch', args.orgId))
      .filter((row) => !args.status || row.status === args.status)
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
      .slice(0, Math.min(Math.max(Math.trunc(args.limit ?? 50), 1), 200));
    return {
      items: rows.map((row) => ({
        id: row.id,
        batchId: row.batch_id,
        trigger: row.trigger,
        executionMode: row.execution_mode,
        status: row.status,
        totalCents: Number(row.total_cents ?? 0),
        entryCount: Number(row.entry_count ?? 0),
        succeededCount: Number(row.succeeded_count ?? 0),
        failedCount: Number(row.failed_count ?? 0),
        createdAt: row.created_at,
        sentAt: row.sent_at,
        recalledAt: row.recalled_at,
      })),
    };
  },
});

export const listOutbox = query({
  args: { orgId: v.string(), status: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    const rows = await byOrg(ctx, 'outbox', args.orgId);
    return {
      items: rows
        .filter((row) => !args.status || row.status === args.status)
        .sort((a, b) => {
          const at = String(b.created_at).localeCompare(String(a.created_at));
          return at !== 0 ? at : a.id < b.id ? 1 : -1;
        })
        .slice(0, 200),
    };
  },
});

export const batchData = query({
  args: { orgId: v.string(), batchId: v.string() },
  handler: async (ctx, args) => {
    const [batch, batchItems, outbox, writebacks, costs] = await Promise.all([
      byOrg(ctx, 'write_back_batch', args.orgId),
      byOrg(ctx, 'write_back_batch_item', args.orgId),
      byOrg(ctx, 'outbox', args.orgId),
      byOrg(ctx, 'write_back', args.orgId),
      byOrg(ctx, 'cost_record', args.orgId),
    ]);
    const writebackById = new Map(writebacks.map((row) => [row.id, row]));
    const costById = new Map(costs.map((row) => [row.id, row]));
    const record = batch.find((row) => row.batch_id === args.batchId);
    if (record) {
      return batchItems
        .filter((row) => row.batch_id === args.batchId)
        .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
        .map((item) => {
          const writeback = item.write_back_id ? writebackById.get(item.write_back_id) : null;
          const cost = costById.get(item.cost_record_id);
          return {
            payload: {
              batchId: args.batchId,
              writeBackId: item.write_back_id,
              trigger: record.trigger,
              dryRun: record.execution_mode === 'dry_run',
            },
            outbox_status: item.status,
            outbox_error: item.error,
            created_at: item.created_at,
            write_back_id: item.write_back_id ?? '',
            cost_record_id: item.cost_record_id,
            write_back_status: writeback?.status ?? item.status,
            external_id: item.external_id ?? writeback?.external_id ?? null,
            attempts: Number(writeback?.attempts ?? 0),
            last_error: item.error ?? writeback?.last_error ?? null,
            vendor_name_raw: item.vendor ?? cost?.vendor_name_raw ?? null,
            amount_cents: Number(item.amount_cents ?? cost?.amount_cents ?? 0),
            incurred_on: item.incurred_on ?? cost?.incurred_on ?? null,
            record_status: cost?.status ?? null,
          };
        });
    }
    return outbox
      .filter(
        (row) =>
          row.aggregate_type === 'write_back' &&
          row.event_type === 'writeback.execute' &&
          row.payload?.batchId === args.batchId,
      )
      .sort((a, b) => {
        const at = String(a.created_at).localeCompare(String(b.created_at));
        return at !== 0 ? at : a.id < b.id ? -1 : 1;
      })
      .map((event) => {
        const id = event.payload?.writeBackId ?? event.aggregate_id;
        const writeback = writebackById.get(id);
        const cost = writeback ? costById.get(writeback.cost_record_id) : null;
        return {
          payload: event.payload,
          outbox_status: event.status,
          outbox_error: event.last_error,
          created_at: event.created_at,
          write_back_id: writeback?.id ?? id,
          cost_record_id: writeback?.cost_record_id ?? '',
          write_back_status: writeback?.status ?? 'missing',
          external_id: writeback?.external_id ?? null,
          attempts: Number(writeback?.attempts ?? 0),
          last_error: writeback?.last_error ?? null,
          vendor_name_raw: cost?.vendor_name_raw ?? null,
          amount_cents: cost?.amount_cents ?? null,
          incurred_on: cost?.incurred_on ?? null,
          record_status: cost?.status ?? null,
        };
      });
  },
});

export const closeJob = mutation({
  args: { orgId: v.string(), jobId: v.string() },
  handler: async (ctx, args) => {
    const job = await getByUuid(ctx, 'job', args.jobId);
    if (!job || job.org_id !== args.orgId) return null;
    const before = { status: job.status, completedAt: job.completed_at };
    const status = ['cancelled', 'archived'].includes(job.status)
      ? job.status
      : 'completed';
    const completedAt = job.completed_at ?? nowIso();
    await ctx.db.patch(job._id, {
      status,
      completed_at: completedAt,
      updated_at: nowIso(),
    });
    const settings = await getSettingsDoc(ctx, args.orgId);
    const actorId = await resolveActorId(ctx, args.orgId);
    await writeAudit(ctx, {
      orgId: args.orgId,
      actorType: 'user',
      actorId,
      action: 'job.close',
      entityType: 'job',
      entityId: args.jobId,
      before,
      after: { status, completedAt },
    });
    return {
      job: { id: args.jobId, status, completedAt },
      batchMode:
        settings?.batch_mode === 'auto_on_close'
          ? ('auto_on_close' as const)
          : ('manual' as const),
    };
  },
});
