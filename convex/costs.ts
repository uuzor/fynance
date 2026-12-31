import { v } from 'convex/values';
import { mutation, query } from './_generated/server';
import {
  byOrg,
  fail,
  getByUuid,
  getSettingsDoc,
  jobLabel,
  manyBy,
  newId,
  nowIso,
  resolveActorId,
  syncCostRecordAllocation,
  writeAudit,
} from './lib';

const nullableString = v.union(v.string(), v.null());
const allocationValidator = v.object({
  jobId: v.string(),
  amountCents: v.number(),
});

function baseCostRow(row: any) {
  return {
    item_kind: 'cost_record',
    item_id: row.id,
    status: row.status,
    cost_type: row.cost_type,
    amount_cents: Number(row.amount_cents),
    currency: row.currency,
    incurred_on: row.incurred_on,
    vendor: row.vendor_name_raw,
    description: row.description,
    source_provider: row.source_provider,
    confidence: row.confidence,
    created_at: row.created_at,
    source: row.source,
    source_external_id: row.source_external_id,
  };
}

function baseTimeRow(entry: any, org: any, worker: any) {
  const rate =
    entry.loaded_rate_cents ?? worker?.loaded_rate_cents ?? org?.loaded_rate_cents ?? 0;
  return {
    item_kind: 'time_entry',
    item_id: entry.id,
    status: entry.status,
    cost_type: 'labour',
    amount_cents: Math.round((Number(entry.minutes) * Number(rate)) / 60),
    currency: entry.currency,
    incurred_on: entry.work_date,
    vendor: worker?.display_name ?? null,
    description: `Labour ${entry.minutes} min`,
    source_provider: entry.source_provider,
    confidence: entry.confidence,
    created_at: entry.created_at,
    source: entry.source_provider,
    source_external_id: entry.source_external_id,
  };
}

export const reviewData = query({
  args: {
    orgId: v.string(),
    kind: v.optional(nullableString),
    limit: v.number(),
    offset: v.number(),
  },
  handler: async (ctx, args) => {
    const [records, timeEntries, workers, org, settings, jobs, customers] = await Promise.all([
      byOrg(ctx, 'cost_record', args.orgId),
      byOrg(ctx, 'time_entry', args.orgId),
      byOrg(ctx, 'worker', args.orgId),
      getByUuid(ctx, 'org', args.orgId),
      getSettingsDoc(ctx, args.orgId),
      byOrg(ctx, 'job', args.orgId),
      byOrg(ctx, 'customer', args.orgId),
    ]);
    const workerById = new Map(workers.map((row) => [row.id, row]));
    const jobById = new Map(jobs.map((row) => [row.id, row]));
    const customerById = new Map(customers.map((row) => [row.id, row]));

    const bases = [
      ...records
        .filter((row) => ['unmatched', 'proposed'].includes(row.status))
        .filter((row) => !args.kind || args.kind === 'cost_record')
        .map(baseCostRow),
      ...timeEntries
        .filter((row) => ['unmatched', 'proposed'].includes(row.status))
        .filter((row) => !args.kind || args.kind === 'time_entry')
        .map((row) => baseTimeRow(row, org, row.worker_id ? workerById.get(row.worker_id) : null)),
    ]
      .sort((a, b) => {
        const at = String(b.incurred_on).localeCompare(String(a.incurred_on));
        if (at !== 0) return at;
        const created = String(b.created_at).localeCompare(String(a.created_at));
        if (created !== 0) return created;
        return a.item_id < b.item_id ? -1 : a.item_id > b.item_id ? 1 : 0;
      })
      .slice(args.offset, args.offset + args.limit);

    const costIds = new Set(
      bases.filter((base) => base.item_kind === 'cost_record').map((base) => base.item_id),
    );
    const [candidatesAll, attachmentsAll, linksAll, pendingAll, messagesAll, allocationsAll] =
      await Promise.all([
        byOrg(ctx, 'match_candidate', args.orgId),
        byOrg(ctx, 'attachment', args.orgId),
        byOrg(ctx, 'cost_record_link', args.orgId),
        byOrg(ctx, 'channel_pending_confirm', args.orgId),
        byOrg(ctx, 'channel_message', args.orgId),
        byOrg(ctx, 'cost_allocation', args.orgId),
      ]);
    const recordsById = new Map(records.map((row) => [row.id, row]));

    const candidates = candidatesAll
      .filter((row) => costIds.has(row.cost_record_id))
      .map((row) => {
        const job = jobById.get(row.job_id);
        return {
          cost_record_id: row.cost_record_id,
          job_id: row.job_id,
          job_number: job?.job_number ?? null,
          reference: job?.reference ?? null,
          label: jobLabel(job),
          customer: job?.customer_id
            ? customerById.get(job.customer_id)?.display_name ?? null
            : null,
          rank: row.rank,
          score: Number(row.score),
          signals: row.signals,
        };
      })
      .sort((a, b) => {
        if (a.cost_record_id !== b.cost_record_id) {
          return a.cost_record_id < b.cost_record_id ? -1 : 1;
        }
        return Number(a.rank) - Number(b.rank);
      });

    const attachments = attachmentsAll
      .filter((row) => row.cost_record_id && costIds.has(row.cost_record_id))
      .map((row) => ({
        id: row.id,
        cost_record_id: row.cost_record_id,
        content_type: row.content_type,
        size_bytes: row.size_bytes,
      }));

    const allocationsByPrimary = new Map<string, any[]>();
    for (const alloc of allocationsAll) {
      const list = allocationsByPrimary.get(alloc.cost_record_id) ?? [];
      list.push(alloc);
      allocationsByPrimary.set(alloc.cost_record_id, list);
    }
    for (const list of allocationsByPrimary.values()) {
      list.sort((a, b) => {
        const at = String(a.created_at).localeCompare(String(b.created_at));
        return at !== 0 ? at : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      });
    }
    const links = linksAll
      .filter((row) => row.state === 'proposed' && costIds.has(row.duplicate_cost_record_id))
      .map((row) => {
        const primary = recordsById.get(row.primary_cost_record_id);
        const alloc = (allocationsByPrimary.get(row.primary_cost_record_id) ?? [])[0];
        const job = alloc ? jobById.get(alloc.job_id) : null;
        return {
          duplicate_cost_record_id: row.duplicate_cost_record_id,
          primary_cost_record_id: row.primary_cost_record_id,
          amount_cents: Number(primary?.amount_cents ?? 0),
          vendor_name_raw: primary?.vendor_name_raw ?? null,
          incurred_on: primary?.incurred_on ?? '',
          source_external_id: primary?.source_external_id ?? null,
          job_id: alloc?.job_id ?? null,
          job_label: job ? jobLabel(job) : null,
        };
      })
      .sort((a, b) => {
        const at = String(a.duplicate_cost_record_id).localeCompare(
          String(b.duplicate_cost_record_id),
        );
        return at !== 0 ? at : a.primary_cost_record_id < b.primary_cost_record_id ? -1 : 1;
      });

    const now = nowIso();
    const pending = pendingAll
      .filter(
        (row) =>
          costIds.has(row.cost_record_id) && row.worker_id && String(row.expires_at) > now,
      )
      .map((row) => ({
        cost_record_id: row.cost_record_id,
        worker_id: row.worker_id,
        worker_name: workerById.get(row.worker_id)?.display_name ?? '',
        channel: row.channel,
        created_at: row.created_at,
        expires_at: row.expires_at,
        state: row.state,
        candidates: row.candidates,
      }))
      .sort((a, b) => {
        const at = String(a.created_at).localeCompare(String(b.created_at));
        return at !== 0 ? at : a.cost_record_id < b.cost_record_id ? -1 : 1;
      });

    const latestMessageByCost = new Map<string, any>();
    for (const row of messagesAll) {
      if (!row.cost_record_id || !costIds.has(row.cost_record_id)) continue;
      if (row.direction !== 'inbound') continue;
      const existing = latestMessageByCost.get(row.cost_record_id);
      const at = String(row.received_at);
      const existingAt = existing ? String(existing.received_at) : '';
      if (!existing || at > existingAt || (at === existingAt && row.id > existing.id)) {
        latestMessageByCost.set(row.cost_record_id, row);
      }
    }
    const messages = [...latestMessageByCost.values()]
      .map((row) => ({
        cost_record_id: row.cost_record_id,
        worker_id: row.worker_id,
        worker_name: row.worker_id
          ? workerById.get(row.worker_id)?.display_name ?? null
          : null,
        channel: row.channel,
        body: row.body,
        media_refs: row.media_refs,
        received_at: row.received_at,
      }))
      .sort((a, b) => (a.cost_record_id < b.cost_record_id ? -1 : 1));

    return {
      bases,
      candidates,
      attachments,
      links,
      pending,
      messages,
      thresholds: {
        auto_propose_threshold: Number(settings?.auto_propose_threshold ?? 0.9),
        ask_threshold: Number(settings?.ask_threshold ?? 0.55),
      },
    };
  },
});

export const recordSummary = query({
  args: { orgId: v.string(), costRecordId: v.string() },
  handler: async (ctx, args) => {
    const record = await getByUuid(ctx, 'cost_record', args.costRecordId);
    if (!record || record.org_id !== args.orgId) return null;
    const allocations = await manyBy(ctx, 'cost_allocation', 'by_record', {
      cost_record_id: args.costRecordId,
    });
    return {
      id: record.id,
      status: record.status,
      amount_cents: Number(record.amount_cents),
      allocated_cents: Number(record.allocated_cents),
      superseded_by_id: record.superseded_by_id,
      allocations: allocations.map((row) => ({
        jobId: row.job_id,
        amountCents: Number(row.amount_cents),
      })),
    };
  },
});

export const matched = query({
  args: { orgId: v.string(), limit: v.number() },
  handler: async (ctx, args) => {
    const [records, allocations, jobs] = await Promise.all([
      byOrg(ctx, 'cost_record', args.orgId),
      byOrg(ctx, 'cost_allocation', args.orgId),
      byOrg(ctx, 'job', args.orgId),
    ]);
    const jobById = new Map(jobs.map((row) => [row.id, row]));
    const allocationsByRecord = new Map<string, any[]>();
    for (const row of allocations) {
      const list = allocationsByRecord.get(row.cost_record_id) ?? [];
      list.push(row);
      allocationsByRecord.set(row.cost_record_id, list);
    }
    const limit = Math.max(1, Math.min(200, Math.trunc(args.limit)));
    return records
      .filter((row) => row.status === 'matched' && !row.superseded_by_id)
      .sort((a, b) => {
        const at = String(b.updated_at).localeCompare(String(a.updated_at));
        return at !== 0 ? at : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      })
      .flatMap((row) =>
        (allocationsByRecord.get(row.id) ?? []).map((alloc: any) => {
          const job = jobById.get(alloc.job_id);
          return {
            id: row.id,
            vendor: row.vendor_name_raw,
            amountCents: Number(row.amount_cents),
            source: row.source,
            incurredOn: row.incurred_on,
            updatedAt: row.updated_at,
            jobId: alloc.job_id,
            jobLabel: jobLabel(job),
            jobNumber: job?.job_number ?? null,
            reference: job?.reference ?? null,
          };
        }),
      )
      .slice(0, limit);
  },
});

export const allocate = mutation({
  args: {
    orgId: v.string(),
    costRecordId: v.string(),
    allocations: v.array(allocationValidator),
    note: v.optional(nullableString),
    actorId: v.optional(nullableString),
  },
  handler: async (ctx, args) => {
    const record = await getByUuid(ctx, 'cost_record', args.costRecordId);
    if (!record || record.org_id !== args.orgId) {
      fail('not_found', 'cost record not found');
    }
    if (record.superseded_by_id) {
      fail('bad_request', 'cost record is superseded by another record');
    }
    if (args.allocations.length === 0) {
      fail('bad_request', 'allocations: must be a non-empty array');
    }
    const requested = args.allocations.map((allocation) => ({
      jobId: allocation.jobId,
      amountCents: allocation.amountCents,
    }));
    const total = requested.reduce((sum, allocation) => sum + allocation.amountCents, 0);
    if (
      requested.some(
        (allocation) => !Number.isInteger(allocation.amountCents) || allocation.amountCents <= 0,
      )
    ) {
      fail('bad_request', 'allocations: amountCents must be a positive integer');
    }
    if (new Set(requested.map((allocation) => allocation.jobId)).size !== requested.length) {
      fail('bad_request', 'allocations: each job may appear once');
    }
    if (total > Number(record.amount_cents)) {
      fail(
        'bad_request',
        `allocations total ${total} exceeds record amount ${record.amount_cents}`,
      );
    }
    const jobIds = new Set<string>();
    for (const allocation of requested) {
      const job = await getByUuid(ctx, 'job', allocation.jobId);
      if (!job || job.org_id !== args.orgId) {
        fail('bad_request', `job not found: ${allocation.jobId}`);
      }
      jobIds.add(job.id);
    }

    const previous = await manyBy(ctx, 'cost_allocation', 'by_record', {
      cost_record_id: args.costRecordId,
    });
    const before = previous
      .map((row) => ({ jobId: row.job_id, amountCents: Number(row.amount_cents) }))
      .sort((a, b) => (a.jobId < b.jobId ? -1 : 1));
    for (const row of previous) await ctx.db.delete(row._id);

    for (const allocation of requested) {
      await ctx.db.insert('cost_allocation', {
        id: newId(),
        org_id: args.orgId,
        cost_record_id: args.costRecordId,
        job_id: allocation.jobId,
        amount_cents: allocation.amountCents,
        source: 'manual',
        created_by: args.actorId ?? null,
        created_at: nowIso(),
      });
    }
    const updated = await syncCostRecordAllocation(ctx, args.costRecordId, [
      ...jobIds,
      ...previous.map((row) => row.job_id),
    ]);
    const action =
      requested.length > 1
        ? 'split'
        : previous.length === 1 && previous[0].job_id !== requested[0].jobId
          ? 'reassign'
          : 'confirm';
    const actorId = await resolveActorId(ctx, args.orgId, args.actorId ?? null);
    await ctx.db.insert('match_decision', {
      id: newId(),
      org_id: args.orgId,
      cost_record_id: args.costRecordId,
      action,
      chosen_job_id: requested.length === 1 ? requested[0].jobId : null,
      allocations: requested,
      candidate_snapshot: [],
      features: args.note ? { note: args.note } : {},
      model_version: 'manual',
      decided_by_type: 'user',
      decided_by: actorId,
      decided_at: nowIso(),
      supersedes_id: null,
    });
    await writeAudit(ctx, {
      orgId: args.orgId,
      actorId,
      action: 'cost_record.allocate',
      entityType: 'cost_record',
      entityId: args.costRecordId,
      before: { status: record.status, allocations: before },
      after: {
        status: updated?.status ?? null,
        action,
        allocations: requested,
        note: args.note ?? null,
      },
    });
    return {
      costRecord: updated
        ? {
            id: updated.id,
            status: updated.status,
            amount_cents: updated.amount_cents,
            allocated_cents: updated.allocated_cents,
            confidence: updated.confidence,
            match_method: updated.match_method,
          }
        : null,
      allocations: requested,
    };
  },
});

export const dismiss = mutation({
  args: {
    orgId: v.string(),
    costRecordId: v.string(),
    reason: v.optional(nullableString),
    actorId: v.optional(nullableString),
  },
  handler: async (ctx, args) => {
    const record = await getByUuid(ctx, 'cost_record', args.costRecordId);
    if (
      !record ||
      record.org_id !== args.orgId ||
      record.superseded_by_id ||
      Number(record.allocated_cents) > 0
    ) {
      fail('bad_request', 'record is allocated, superseded, or missing');
    }
    await ctx.db.patch(record._id, { status: 'ignored', updated_at: nowIso() });
    const actorId = await resolveActorId(ctx, args.orgId, args.actorId ?? null);
    await ctx.db.insert('match_decision', {
      id: newId(),
      org_id: args.orgId,
      cost_record_id: args.costRecordId,
      action: 'dismiss',
      chosen_job_id: null,
      allocations: null,
      candidate_snapshot: [],
      features: args.reason ? { reason: args.reason } : {},
      model_version: 'manual',
      decided_by_type: 'user',
      decided_by: actorId,
      decided_at: nowIso(),
      supersedes_id: null,
    });
    await writeAudit(ctx, {
      orgId: args.orgId,
      actorId,
      action: 'cost_record.dismiss',
      entityType: 'cost_record',
      entityId: args.costRecordId,
      before: { status: record.status },
      after: { status: 'ignored', reason: args.reason ?? null },
    });
    return { id: record.id, status: 'ignored' };
  },
});

export const dispute = mutation({
  args: {
    orgId: v.string(),
    costRecordId: v.string(),
    reason: v.optional(nullableString),
    actorId: v.optional(nullableString),
  },
  handler: async (ctx, args) => {
    const record = await getByUuid(ctx, 'cost_record', args.costRecordId);
    if (!record || record.org_id !== args.orgId) fail('not_found', 'cost record not found');
    if (record.superseded_by_id) fail('bad_request', 'cost record is superseded');
    await ctx.db.patch(record._id, { status: 'disputed', updated_at: nowIso() });
    const actorId = await resolveActorId(ctx, args.orgId, args.actorId ?? null);
    await writeAudit(ctx, {
      orgId: args.orgId,
      actorId,
      action: 'cost_record.dispute',
      entityType: 'cost_record',
      entityId: args.costRecordId,
      before: { status: record.status },
      after: { status: 'disputed', reason: args.reason ?? null },
    });
    return { id: record.id, status: 'disputed' };
  },
});

export const alerts = query({
  args: { orgId: v.string(), state: v.optional(nullableString) },
  handler: async (ctx, args) => {
    const [rows, jobs] = await Promise.all([
      byOrg(ctx, 'alert', args.orgId),
      byOrg(ctx, 'job', args.orgId),
    ]);
    const jobById = new Map(jobs.map((row) => [row.id, row]));
    const wanted = args.state ?? 'open';
    return rows
      .filter((row) => row.state === wanted)
      .sort((a, b) => {
        const at = String(b.last_seen_at).localeCompare(String(a.last_seen_at));
        return at !== 0 ? at : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      })
      .slice(0, 100)
      .map((row) => {
        const job = row.job_id ? jobById.get(row.job_id) : null;
        return {
          id: row.id,
          type: row.type,
          severity: row.severity,
          state: row.state,
          title: row.title,
          detail: row.detail,
          jobId: row.job_id,
          costRecordId: row.cost_record_id,
          jobLabel: job ? jobLabel(job) : null,
          jobNumber: job?.job_number ?? null,
          reference: job?.reference ?? null,
          firstSeenAt: row.first_seen_at,
          lastSeenAt: row.last_seen_at,
        };
      });
  },
});

export const acknowledgeAlert = mutation({
  args: {
    orgId: v.string(),
    alertId: v.string(),
    actorId: v.optional(nullableString),
  },
  handler: async (ctx, args) => {
    const alert = await getByUuid(ctx, 'alert', args.alertId);
    if (
      !alert ||
      alert.org_id !== args.orgId ||
      !['open', 'snoozed'].includes(alert.state)
    ) {
      fail('not_found', 'alert not found');
    }
    await ctx.db.patch(alert._id, { state: 'acknowledged', acknowledged_at: nowIso() });
    const actorId = await resolveActorId(ctx, args.orgId, args.actorId ?? null);
    await writeAudit(ctx, {
      orgId: args.orgId,
      actorId,
      action: 'alert.acknowledge',
      entityType: 'alert',
      entityId: args.alertId,
      before: { state: alert.state },
      after: { state: 'acknowledged' },
    });
    return { id: alert.id, status: 'acknowledged', state: 'acknowledged' };
  },
});
