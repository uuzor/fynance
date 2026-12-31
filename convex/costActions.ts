import { v } from 'convex/values';
import { mutation, query } from './_generated/server';
import {
  byOrg,
  fail,
  getByUuid,
  getSettingsDoc,
  manyBy,
  newId,
  nowIso,
  oneBy,
  resolveActorId,
  resolveDuplicateAlert,
  supersedeCostRecord,
  syncCostRecordAllocation,
  writeAudit,
} from './lib';

const nullableString = v.union(v.string(), v.null());
const nullableNumber = v.union(v.number(), v.null());

function inQuietHours(localTime: string, start: string, end: string): boolean {
  return start > end
    ? localTime >= start || localTime < end
    : localTime >= start && localTime < end;
}

export const correctionTarget = query({
  args: { orgId: v.string(), costRecordId: v.string() },
  handler: async (ctx, args) => {
    const row = await getByUuid(ctx, 'cost_record', args.costRecordId);
    if (!row || row.org_id !== args.orgId) return null;
    return {
      id: row.id,
      vendor: row.vendor_name_raw,
      amountCents: Number(row.amount_cents),
      allocatedCents: Number(row.allocated_cents),
      incurredOn: String(row.incurred_on).slice(0, 10),
      status: row.status,
      supersededBy: row.superseded_by_id,
    };
  },
});

export const applyCorrection = mutation({
  args: {
    orgId: v.string(),
    costRecordId: v.string(),
    changed: v.object({
      vendor: v.optional(v.string()),
      amountCents: v.optional(v.number()),
      incurredOn: v.optional(v.string()),
    }),
    actorId: v.optional(nullableString),
  },
  handler: async (ctx, args) => {
    const row = await getByUuid(ctx, 'cost_record', args.costRecordId);
    if (!row || row.org_id !== args.orgId) fail('not_found', 'cost record not found');
    if (row.superseded_by_id) {
      fail('bad_request', 'cost record is superseded by another record');
    }
    const before = {
      vendor: row.vendor_name_raw,
      amountCents: Number(row.amount_cents),
      allocatedCents: Number(row.allocated_cents),
      incurredOn: String(row.incurred_on).slice(0, 10),
    };
    if (Object.keys(args.changed).length === 0) {
      return { id: row.id, ...before, status: row.status };
    }
    const patch: Record<string, unknown> = { updated_at: nowIso() };
    if (args.changed.vendor !== undefined) patch.vendor_name_raw = args.changed.vendor;
    if (args.changed.amountCents !== undefined) patch.amount_cents = args.changed.amountCents;
    if (args.changed.incurredOn !== undefined) patch.incurred_on = args.changed.incurredOn;
    await ctx.db.patch(row._id, patch);
    const actorId = await resolveActorId(ctx, args.orgId, args.actorId ?? null);
    await writeAudit(ctx, {
      orgId: args.orgId,
      actorId,
      action: 'cost_record.correct',
      entityType: 'cost_record',
      entityId: args.costRecordId,
      before,
      after: args.changed,
    });
    const saved = await getByUuid(ctx, 'cost_record', args.costRecordId);
    return {
      id: saved.id,
      vendor: saved.vendor_name_raw,
      amountCents: Number(saved.amount_cents),
      allocatedCents: Number(saved.allocated_cents),
      incurredOn: String(saved.incurred_on).slice(0, 10),
      status: saved.status,
    };
  },
});

export const writeOff = mutation({
  args: {
    orgId: v.string(),
    costRecordId: v.string(),
    mode: v.string(),
    reason: nullableString,
    actorId: v.optional(nullableString),
  },
  handler: async (ctx, args) => {
    const row = await getByUuid(ctx, 'cost_record', args.costRecordId);
    if (!row || row.org_id !== args.orgId) fail('not_found', 'cost record not found');
    if (row.superseded_by_id) {
      fail('bad_request', 'cost record is superseded by another record');
    }
    if (Number(row.allocated_cents) > 0) {
      fail('bad_request', 'remove the job allocation before writing this cost off');
    }
    if (row.status === 'ignored') {
      return { id: row.id, status: row.status, mode: args.mode, reason: args.reason };
    }
    await ctx.db.patch(row._id, {
      status: 'ignored',
      match_method: `write_off:${args.mode}`,
      updated_at: nowIso(),
    });
    const actorId = await resolveActorId(ctx, args.orgId, args.actorId ?? null);
    await ctx.db.insert('match_decision', {
      id: newId(),
      org_id: args.orgId,
      cost_record_id: args.costRecordId,
      action: 'dismiss',
      chosen_job_id: null,
      allocations: null,
      candidate_snapshot: [],
      features: { writeOff: true, mode: args.mode, reason: args.reason },
      model_version: 'manual',
      decided_by_type: 'user',
      decided_by: actorId,
      decided_at: nowIso(),
      supersedes_id: null,
    });
    await writeAudit(ctx, {
      orgId: args.orgId,
      actorId,
      action: 'cost_record.write_off',
      entityType: 'cost_record',
      entityId: args.costRecordId,
      before: { status: row.status, allocatedCents: Number(row.allocated_cents) },
      after: { status: 'ignored', mode: args.mode, reason: args.reason },
    });
    return { id: row.id, status: 'ignored', mode: args.mode, reason: args.reason };
  },
});

export const waiveReceipt = mutation({
  args: {
    orgId: v.string(),
    costRecordId: v.string(),
    reason: nullableString,
    actorId: v.optional(nullableString),
  },
  handler: async (ctx, args) => {
    const row = await getByUuid(ctx, 'cost_record', args.costRecordId);
    if (!row || row.org_id !== args.orgId) fail('not_found', 'cost record not found');
    if (row.superseded_by_id) {
      fail('bad_request', 'cost record is superseded by another record');
    }
    const now = nowIso();
    await ctx.db.patch(row._id, { receipt_waived_at: now, updated_at: now });
    const alerts = (await byOrg(ctx, 'alert', args.orgId)).filter(
      (alert) =>
        alert.type === 'missing_receipt' &&
        alert.cost_record_id === args.costRecordId &&
        alert.state === 'open',
    );
    for (const alert of alerts) {
      await ctx.db.patch(alert._id, { state: 'resolved', resolved_at: now });
    }
    const actorId = await resolveActorId(ctx, args.orgId, args.actorId ?? null);
    await writeAudit(ctx, {
      orgId: args.orgId,
      actorId,
      action: 'cost_record.receipt_waived',
      entityType: 'cost_record',
      entityId: args.costRecordId,
      before: { receiptWaivedAt: row.receipt_waived_at ?? null },
      after: { receiptWaivedAt: now, reason: args.reason },
    });
    return { id: row.id, receiptWaivedAt: now, resolvedAlerts: alerts.length };
  },
});

export const confirmDuplicate = mutation({
  args: {
    orgId: v.string(),
    duplicateCostRecordId: v.string(),
    actorId: v.optional(nullableString),
  },
  handler: async (ctx, args) => {
    const link = await oneBy(ctx, 'cost_record_link', 'by_duplicate', {
      duplicate_cost_record_id: args.duplicateCostRecordId,
    });
    if (!link || link.org_id !== args.orgId) fail('not_found', 'duplicate link not found');
    if (link.state === 'rejected') {
      fail('bad_request', 'duplicate link was rejected; it cannot be confirmed');
    }
    if (link.state === 'confirmed') {
      return {
        duplicateCostRecordId: args.duplicateCostRecordId,
        primaryCostRecordId: link.primary_cost_record_id,
        action: 'confirmed',
      };
    }
    const actorId = await resolveActorId(ctx, args.orgId, args.actorId ?? null);
    await ctx.db.patch(link._id, { state: 'confirmed', detected_by: 'user', decided_by: actorId });
    await resolveDuplicateAlert(
      ctx,
      args.orgId,
      link.primary_cost_record_id,
      link.duplicate_cost_record_id,
    );
    const primaryAlloc = (
      await manyBy(ctx, 'cost_allocation', 'by_record', {
        cost_record_id: link.primary_cost_record_id,
      })
    ).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))[0];
    await ctx.db.insert('match_decision', {
      id: newId(),
      org_id: args.orgId,
      cost_record_id: args.duplicateCostRecordId,
      action: 'confirm',
      chosen_job_id: primaryAlloc?.job_id ?? null,
      allocations: null,
      candidate_snapshot: [],
      features: {
        duplicateConfirmed: true,
        primaryCostRecordId: link.primary_cost_record_id,
      },
      model_version: 'manual',
      decided_by_type: 'user',
      decided_by: actorId,
      decided_at: nowIso(),
      supersedes_id: null,
    });
    await supersedeCostRecord(ctx, link.primary_cost_record_id, args.duplicateCostRecordId);
    await writeAudit(ctx, {
      orgId: args.orgId,
      actorId,
      action: 'cost_record_link.confirm',
      entityType: 'cost_record',
      entityId: args.duplicateCostRecordId,
      before: {
        state: link.state,
        detectedBy: link.detected_by,
        primaryCostRecordId: link.primary_cost_record_id,
      },
      after: {
        state: 'confirmed',
        detectedBy: 'user',
        primaryCostRecordId: link.primary_cost_record_id,
      },
    });
    return {
      duplicateCostRecordId: args.duplicateCostRecordId,
      primaryCostRecordId: link.primary_cost_record_id,
      action: 'confirmed',
    };
  },
});

export const rejectDuplicate = mutation({
  args: {
    orgId: v.string(),
    duplicateCostRecordId: v.string(),
    jobId: v.optional(nullableString),
    amountCents: v.optional(nullableNumber),
    actorId: v.optional(nullableString),
  },
  handler: async (ctx, args) => {
    const link = await oneBy(ctx, 'cost_record_link', 'by_duplicate', {
      duplicate_cost_record_id: args.duplicateCostRecordId,
    });
    if (!link || link.org_id !== args.orgId) fail('not_found', 'duplicate link not found');
    const record = await getByUuid(ctx, 'cost_record', args.duplicateCostRecordId);
    if (!record) fail('not_found', 'cost record not found');
    const amount = Number(record.amount_cents);
    const amountCents = args.amountCents ?? amount;
    if (!Number.isInteger(amountCents) || amountCents <= 0 || amountCents > amount) {
      fail('bad_request', 'amountCents: must be positive and no more than the record');
    }
    if (args.jobId) {
      const job = await getByUuid(ctx, 'job', args.jobId);
      if (!job || job.org_id !== args.orgId) fail('bad_request', `job not found: ${args.jobId}`);
    }
    const actorId = await resolveActorId(ctx, args.orgId, args.actorId ?? null);
    await ctx.db.patch(link._id, {
      state: 'rejected',
      detected_by: 'user',
      decided_by: actorId,
    });
    await resolveDuplicateAlert(
      ctx,
      args.orgId,
      link.primary_cost_record_id,
      link.duplicate_cost_record_id,
    );
    if (args.jobId) {
      await ctx.db.insert('cost_allocation', {
        id: newId(),
        org_id: args.orgId,
        cost_record_id: args.duplicateCostRecordId,
        job_id: args.jobId,
        amount_cents: amountCents,
        source: 'manual',
        created_by: actorId,
        created_at: nowIso(),
      });
      await syncCostRecordAllocation(ctx, args.duplicateCostRecordId, [args.jobId]);
      await ctx.db.insert('match_decision', {
        id: newId(),
        org_id: args.orgId,
        cost_record_id: args.duplicateCostRecordId,
        action: 'confirm',
        chosen_job_id: args.jobId,
        allocations: [{ jobId: args.jobId, amountCents }],
        candidate_snapshot: [],
        features: {
          duplicateRejected: true,
          primaryCostRecordId: link.primary_cost_record_id,
        },
        model_version: 'manual',
        decided_by_type: 'user',
        decided_by: actorId,
        decided_at: nowIso(),
        supersedes_id: null,
      });
    } else if (Number(record.allocated_cents) === 0) {
      await ctx.db.patch(record._id, { status: 'unmatched', updated_at: nowIso() });
    }
    await writeAudit(ctx, {
      orgId: args.orgId,
      actorId,
      action: 'cost_record_link.reject',
      entityType: 'cost_record',
      entityId: args.duplicateCostRecordId,
      before: {
        state: link.state,
        status: record.status,
        primaryCostRecordId: link.primary_cost_record_id,
      },
      after: {
        state: 'rejected',
        primaryCostRecordId: link.primary_cost_record_id,
        jobId: args.jobId ?? null,
        amountCents,
      },
    });
    return {
      duplicateCostRecordId: args.duplicateCostRecordId,
      primaryCostRecordId: link.primary_cost_record_id,
      action: args.jobId ? 'reassigned' : 'rejected',
      jobId: args.jobId ?? null,
      amountCents,
    };
  },
});

export const allocateTimeEntry = mutation({
  args: {
    orgId: v.string(),
    timeEntryId: v.string(),
    jobId: v.string(),
    actorId: v.optional(nullableString),
  },
  handler: async (ctx, args) => {
    const job = await getByUuid(ctx, 'job', args.jobId);
    if (!job || job.org_id !== args.orgId) fail('bad_request', `job not found: ${args.jobId}`);
    const entry = await getByUuid(ctx, 'time_entry', args.timeEntryId);
    if (!entry || entry.org_id !== args.orgId) fail('not_found', 'time entry not found');
    await ctx.db.patch(entry._id, {
      job_id: args.jobId,
      status: 'matched',
      updated_at: nowIso(),
    });
    const actorId = await resolveActorId(ctx, args.orgId, args.actorId ?? null);
    await writeAudit(ctx, {
      orgId: args.orgId,
      actorId,
      action: 'time_entry.allocate',
      entityType: 'time_entry',
      entityId: args.timeEntryId,
      before: { jobId: entry.job_id, status: entry.status },
      after: { jobId: args.jobId, status: 'matched', minutes: Number(entry.minutes) },
    });
    return {
      id: entry.id,
      job_id: args.jobId,
      status: 'matched',
      minutes: Number(entry.minutes),
    };
  },
});

async function setTimeEntryStatus(
  ctx: any,
  orgId: string,
  timeEntryId: string,
  status: 'ignored' | 'disputed',
  action: string,
  reason: string | null,
  actorIdInput: string | null,
) {
  const entry = await getByUuid(ctx, 'time_entry', timeEntryId);
  if (!entry || entry.org_id !== orgId) fail('not_found', 'time entry not found');
  await ctx.db.patch(entry._id, { status, updated_at: nowIso() });
  const actorId = await resolveActorId(ctx, orgId, actorIdInput);
  await writeAudit(ctx, {
    orgId,
    actorId,
    action,
    entityType: 'time_entry',
    entityId: timeEntryId,
    before: { status: entry.status, jobId: entry.job_id },
    after: { status, reason },
  });
  return { id: entry.id, status };
}

export const dismissTimeEntry = mutation({
  args: {
    orgId: v.string(),
    timeEntryId: v.string(),
    reason: v.optional(nullableString),
    actorId: v.optional(nullableString),
  },
  handler: async (ctx, args) =>
    setTimeEntryStatus(
      ctx,
      args.orgId,
      args.timeEntryId,
      'ignored',
      'time_entry.dismiss',
      args.reason ?? null,
      args.actorId ?? null,
    ),
});

export const disputeTimeEntry = mutation({
  args: {
    orgId: v.string(),
    timeEntryId: v.string(),
    reason: v.optional(nullableString),
    actorId: v.optional(nullableString),
  },
  handler: async (ctx, args) =>
    setTimeEntryStatus(
      ctx,
      args.orgId,
      args.timeEntryId,
      'disputed',
      'time_entry.dispute',
      args.reason ?? null,
      args.actorId ?? null,
    ),
});

export const writeOffTimeEntry = mutation({
  args: {
    orgId: v.string(),
    timeEntryId: v.string(),
    mode: v.string(),
    reason: nullableString,
    actorId: v.optional(nullableString),
  },
  handler: async (ctx, args) => {
    const entry = await getByUuid(ctx, 'time_entry', args.timeEntryId);
    if (!entry || entry.org_id !== args.orgId) fail('not_found', 'time entry not found');
    await ctx.db.patch(entry._id, { status: 'ignored', updated_at: nowIso() });
    const actorId = await resolveActorId(ctx, args.orgId, args.actorId ?? null);
    await writeAudit(ctx, {
      orgId: args.orgId,
      actorId,
      action: 'time_entry.write_off',
      entityType: 'time_entry',
      entityId: args.timeEntryId,
      before: { status: entry.status, jobId: entry.job_id },
      after: { status: 'ignored', mode: args.mode, reason: args.reason },
    });
    return { id: entry.id, status: 'ignored', mode: args.mode, reason: args.reason };
  },
});

export const writeOffContext = query({
  args: { orgId: v.string(), costRecordId: v.string() },
  handler: async (ctx, args) => {
    const settings = await getSettingsDoc(ctx, args.orgId);
    const row = await getByUuid(ctx, 'cost_record', args.costRecordId);
    if (!row || row.org_id !== args.orgId) return null;
    return {
      mode: settings?.write_off_mode ?? 'write_off',
      requiresReason: settings?.write_off_requires_reason ?? true,
      status: row.status,
      allocatedCents: Number(row.allocated_cents),
      supersededBy: row.superseded_by_id,
    };
  },
});

export const nudgeContext = query({
  args: { orgId: v.string(), costRecordId: v.string() },
  handler: async (ctx, args) => {
    const pending = (await manyBy(ctx, 'channel_pending_confirm', 'by_cost', {
      cost_record_id: args.costRecordId,
    }))
      .filter((row) => row.org_id === args.orgId && String(row.expires_at) > nowIso())
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
    if (!pending) fail('bad_request', 'no worker is waiting on this cost');
    if (!pending.worker_id) {
      fail('bad_request', 'the sender is unknown, so there is nobody to nudge');
    }
    const record = await getByUuid(ctx, 'cost_record', args.costRecordId);
    if (!record) fail('not_found', 'cost record not found');
    const [org, settings, messages] = await Promise.all([
      getByUuid(ctx, 'org', args.orgId),
      getSettingsDoc(ctx, args.orgId),
      byOrg(ctx, 'channel_message', args.orgId),
    ]);
    const limit = Number(settings?.reminders_per_day ?? 1);
    if (limit <= 0) fail('bad_request', 'nudges are turned off in settings');
    const since = Date.now() - 24 * 60 * 60 * 1000;
    const sentToday = messages.filter(
      (row) =>
        row.worker_id === pending.worker_id &&
        row.direction === 'outbound' &&
        row.payload?.template === 'nudge' &&
        new Date(row.received_at).getTime() > since,
    ).length;
    if (sentToday >= limit) {
      fail('bad_request', 'this worker already got their nudge for today');
    }
    const localTime = new Intl.DateTimeFormat('en-GB', {
      timeZone: org?.timezone ?? 'America/Chicago',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date());
    const quietStart = settings?.quiet_hours_start ?? '19:00';
    const quietEnd = settings?.quiet_hours_end ?? '07:00';
    if (inQuietHours(localTime, quietStart, quietEnd)) {
      fail('bad_request', 'quiet hours are active; the nudge will wait');
    }
    return {
      worker_id: pending.worker_id,
      channel: pending.channel,
      state: pending.state,
      amount_cents: Number(record.amount_cents),
      vendor_name_raw: record.vendor_name_raw,
    };
  },
});

export const auditNudge = mutation({
  args: {
    orgId: v.string(),
    costRecordId: v.string(),
    workerId: nullableString,
    state: nullableString,
    messageId: nullableString,
    channel: v.string(),
    delivery: v.string(),
    error: nullableString,
    actorId: v.optional(nullableString),
  },
  handler: async (ctx, args) => {
    const actorId = await resolveActorId(ctx, args.orgId, args.actorId ?? null);
    await writeAudit(ctx, {
      orgId: args.orgId,
      actorId,
      action: 'cost_record.nudge',
      entityType: 'cost_record',
      entityId: args.costRecordId,
      before: { workerId: args.workerId, state: args.state },
      after: {
        messageId: args.messageId,
        channel: args.channel,
        delivery: args.delivery,
        error: args.error,
      },
    });
    return true;
  },
});
