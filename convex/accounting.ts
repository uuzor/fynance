import { v } from 'convex/values';
import { query } from './_generated/server';
import { byOrg, jobLabel } from './lib';

function inRange(value: string | null | undefined, start: string, end: string): boolean {
  if (!value) return false;
  const day = String(value).slice(0, 10);
  return day >= start && day < end;
}

function latestWriteOffReason(decisions: any[], costRecordId: string): string | null {
  const row = decisions
    .filter(
      (item) =>
        item.cost_record_id === costRecordId &&
        item.features &&
        item.features.writeOff === true,
    )
    .sort((a, b) => {
      const at = String(b.decided_at).localeCompare(String(a.decided_at));
      return at !== 0 ? at : a.id < b.id ? 1 : -1;
    })[0];
  return row?.features?.reason ?? null;
}

export const monthExportData = query({
  args: { orgId: v.string(), start: v.string(), end: v.string() },
  handler: async (ctx, args) => {
    const [costs, allocations, jobs, summaries, writebacks, decisions, outbox] =
      await Promise.all([
        byOrg(ctx, 'cost_record', args.orgId),
        byOrg(ctx, 'cost_allocation', args.orgId),
        byOrg(ctx, 'job', args.orgId),
        byOrg(ctx, 'job_cost_summary', args.orgId),
        byOrg(ctx, 'write_back', args.orgId),
        byOrg(ctx, 'match_decision', args.orgId),
        byOrg(ctx, 'outbox', args.orgId),
      ]);
    const jobById = new Map(jobs.map((row) => [row.id, row]));
    const summaryByJob = new Map(summaries.map((row) => [row.job_id, row]));
    const allocationsByRecord = new Map<string, any[]>();
    for (const row of allocations) {
      const list = allocationsByRecord.get(row.cost_record_id) ?? [];
      list.push(row);
      allocationsByRecord.set(row.cost_record_id, list);
    }
    for (const list of allocationsByRecord.values()) {
      list.sort((a, b) => {
        const at = String(a.created_at).localeCompare(String(b.created_at));
        return at !== 0 ? at : a.id < b.id ? -1 : 1;
      });
    }
    const latestWriteback = new Map<string, any>();
    for (const row of writebacks) {
      const existing = latestWriteback.get(row.cost_record_id);
      if (!existing || String(row.created_at) > String(existing.created_at)) {
        latestWriteback.set(row.cost_record_id, row);
      }
    }
    const costRows = costs
      .filter(
        (row) =>
          row.status !== 'superseded' &&
          !row.superseded_by_id &&
          inRange(row.incurred_on, args.start, args.end),
      )
      .sort((a, b) => {
        const at = String(a.incurred_on).localeCompare(String(b.incurred_on));
        return at !== 0 ? at : a.id < b.id ? -1 : 1;
      })
      .flatMap((record) => {
        const allocs = allocationsByRecord.get(record.id) ?? [];
        const wb = latestWriteback.get(record.id);
        const reason = latestWriteOffReason(decisions, record.id);
        const base = {
          id: record.id,
          incurred_on: record.incurred_on,
          amount_cents: record.amount_cents,
          vendor_name_raw: record.vendor_name_raw,
          description: record.description,
          status: record.status,
          source: record.source,
          source_provider: record.source_provider,
          source_external_id: record.source_external_id,
          write_back_status: wb?.status ?? null,
          external_id: wb?.external_id ?? null,
          reason,
        };
        if (allocs.length === 0) {
          return [
            {
              ...base,
              allocated_cents: null,
              job_id: null,
              job_label: null,
              job_number: null,
              reference: null,
            },
          ];
        }
        return allocs.map((alloc) => {
          const job = jobById.get(alloc.job_id) ?? null;
          return {
            ...base,
            allocated_cents: alloc.amount_cents,
            job_id: alloc.job_id,
            job_label: job ? jobLabel(job) : null,
            job_number: job?.job_number ?? null,
            reference: job?.reference ?? null,
          };
        });
      });

    const writtenOffRows = costs
      .filter(
        (row) =>
          row.status === 'ignored' &&
          String(row.match_method ?? '').startsWith('write_off:') &&
          inRange(row.incurred_on, args.start, args.end),
      )
      .sort((a, b) => {
        const at = String(a.incurred_on).localeCompare(String(b.incurred_on));
        return at !== 0 ? at : a.id < b.id ? -1 : 1;
      })
      .map((row) => ({
        id: row.id,
        incurred_on: row.incurred_on,
        amount_cents: row.amount_cents,
        vendor_name_raw: row.vendor_name_raw,
        description: row.description,
        reason: latestWriteOffReason(decisions, row.id),
      }));

    const closedJobRows = jobs
      .filter((row) => inRange(row.completed_at, args.start, args.end))
      .sort((a, b) => {
        const at = String(a.completed_at).localeCompare(String(b.completed_at));
        return at !== 0 ? at : a.id < b.id ? -1 : 1;
      })
      .map((row) => {
        const summary = summaryByJob.get(row.id);
        return {
          id: row.id,
          job_number: row.job_number,
          reference: row.reference,
          label: jobLabel(row),
          status: row.status,
          completed_at: row.completed_at,
          budget_cents:
            Number(summary?.estimated_material_cents ?? 0) +
            Number(summary?.estimated_labour_cents ?? 0) +
            Number(summary?.approved_change_order_cents ?? 0),
          known_cents:
            Number(summary?.known_material_cents ?? 0) +
            Number(summary?.known_labour_cents ?? 0),
          variance_cents: Number(summary?.variance_cents ?? 0),
          margin_pct: summary?.margin_pct ?? null,
        };
      });

    const writeBackById = new Map(writebacks.map((row) => [row.id, row]));
    const costById = new Map(costs.map((row) => [row.id, row]));
    const batches = new Map<
      string,
      {
        batchId: string;
        trigger: string | null;
        createdAt: string;
        entries: number;
        succeeded: number;
        needsAttention: number;
        totalCents: number;
        succeededCents: number;
        quickBooksIds: string[];
      }
    >();
    for (const event of outbox) {
      if (event.aggregate_type !== 'write_back') continue;
      if (event.event_type !== 'writeback.execute') continue;
      const batchId = event.payload?.batchId;
      if (!batchId || !inRange(event.created_at, args.start, args.end)) continue;
      const id = event.payload?.writeBackId ?? event.aggregate_id;
      const writeback = writeBackById.get(id);
      if (!writeback) continue;
      const record = costById.get(writeback.cost_record_id);
      if (!record) continue;
      const batch = batches.get(batchId) ?? {
        batchId,
        trigger: event.payload?.trigger ?? null,
        createdAt: event.created_at,
        entries: 0,
        succeeded: 0,
        needsAttention: 0,
        totalCents: 0,
        succeededCents: 0,
        quickBooksIds: [],
      };
      batch.entries += 1;
      if (writeback.status === 'succeeded') {
        batch.succeeded += 1;
        batch.succeededCents += Number(record.amount_cents);
        if (writeback.external_id) batch.quickBooksIds.push(writeback.external_id);
      }
      if (['failed', 'needs_manual'].includes(writeback.status)) {
        batch.needsAttention += 1;
      }
      batch.totalCents += Number(record.amount_cents);
      if (String(event.created_at) < batch.createdAt) batch.createdAt = event.created_at;
      batches.set(batchId, batch);
    }

    return {
      costs: costRows,
      writtenOff: writtenOffRows,
      closedJobs: closedJobRows,
      batches: [...batches.values()].sort((a, b) => {
        const at = a.createdAt.localeCompare(b.createdAt);
        return at !== 0 ? at : a.batchId < b.batchId ? -1 : 1;
      }),
    };
  },
});
