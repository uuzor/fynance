import { v } from 'convex/values';
import { mutation, query } from './_generated/server';
import { clean, cleanAll, fail, getByUuid, manyBy, newId, nowIso, oneBy, writeAudit } from './lib';

const nullableString = v.optional(v.union(v.string(), v.null()));

function validate(type: string, key: string) {
  if (type === 'day' && !/^\d{4}-\d{2}-\d{2}$/.test(key)) fail('bad_request', 'day key must be YYYY-MM-DD');
  if (type === 'month' && !/^\d{4}-\d{2}$/.test(key)) fail('bad_request', 'month key must be YYYY-MM');
  if (type !== 'day' && type !== 'month') fail('bad_request', 'periodType must be day or month');
}

export const get = query({
  args: { orgId: v.string(), periodType: v.string(), periodKey: v.string() },
  handler: async (ctx, args) => {
    const row = await oneBy(ctx, 'close_period', 'by_org_period', {
      org_id: args.orgId,
      period_type: args.periodType,
      period_key: args.periodKey,
    });
    return clean(row);
  },
});

export const list = query({
  args: { orgId: v.string(), periodType: nullableString, limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const rows = await manyBy(ctx, 'close_period', 'by_org', { org_id: args.orgId });
    return cleanAll(
      rows
        .filter((row) => !args.periodType || row.period_type === args.periodType)
        .sort((a, b) => String(b.period_key).localeCompare(String(a.period_key)))
        .slice(0, Math.min(Math.max(Math.trunc(args.limit ?? 60), 1), 200)),
    );
  },
});

export const close = mutation({
  args: {
    orgId: v.string(),
    periodType: v.string(),
    periodKey: v.string(),
    totals: v.optional(v.any()),
    jobIds: v.optional(v.array(v.string())),
    batchId: nullableString,
    changeOrderIds: v.optional(v.array(v.string())),
    notes: nullableString,
    actorId: nullableString,
  },
  handler: async (ctx, args) => {
    validate(args.periodType, args.periodKey);
    const existing = await oneBy(ctx, 'close_period', 'by_org_period', {
      org_id: args.orgId,
      period_type: args.periodType,
      period_key: args.periodKey,
    });
    const now = nowIso();
    if (existing) {
      await ctx.db.patch(existing._id, {
        status: 'closed',
        totals: args.totals ?? existing.totals,
        job_ids: args.jobIds ?? existing.job_ids,
        batch_id: args.batchId ?? existing.batch_id,
        change_order_ids: args.changeOrderIds ?? existing.change_order_ids,
        notes: args.notes ?? existing.notes,
        closed_by: args.actorId ?? existing.closed_by,
        closed_at: now,
        reopened_by: null,
        reopened_at: null,
        updated_at: now,
      });
      await writeAudit(ctx, {
        orgId: args.orgId,
        actorId: args.actorId ?? null,
        action: 'close_period.reclose',
        entityType: 'close_period',
        entityId: existing.id,
        before: { status: existing.status, reopenedAt: existing.reopened_at },
        after: { status: 'closed', periodType: args.periodType, periodKey: args.periodKey },
      });
      return clean(await ctx.db.get(existing._id));
    }
    const id = newId();
    await ctx.db.insert('close_period', {
      id,
      org_id: args.orgId,
      period_type: args.periodType,
      period_key: args.periodKey,
      status: 'closed',
      totals: args.totals ?? null,
      job_ids: args.jobIds ?? [],
      batch_id: args.batchId ?? null,
      change_order_ids: args.changeOrderIds ?? [],
      closed_by: args.actorId ?? null,
      closed_at: now,
      reopened_by: null,
      reopened_at: null,
      notes: args.notes ?? null,
      created_at: now,
      updated_at: now,
    });
    await writeAudit(ctx, {
      orgId: args.orgId,
      actorId: args.actorId ?? null,
      action: 'close_period.close',
      entityType: 'close_period',
      entityId: id,
      after: { status: 'closed', periodType: args.periodType, periodKey: args.periodKey },
    });
    return clean(await getByUuid(ctx, 'close_period', id));
  },
});

export const reopen = mutation({
  args: {
    orgId: v.string(),
    periodType: v.string(),
    periodKey: v.string(),
    notes: nullableString,
    actorId: nullableString,
  },
  handler: async (ctx, args) => {
    validate(args.periodType, args.periodKey);
    const existing = await oneBy(ctx, 'close_period', 'by_org_period', {
      org_id: args.orgId,
      period_type: args.periodType,
      period_key: args.periodKey,
    });
    if (!existing) fail('not_found', 'close period not found');
    if (existing.status === 'reopened') return clean(existing);
    const now = nowIso();
    await ctx.db.patch(existing._id, {
      status: 'reopened',
      reopened_by: args.actorId ?? null,
      reopened_at: now,
      notes: args.notes ?? existing.notes,
      updated_at: now,
    });
    await writeAudit(ctx, {
      orgId: args.orgId,
      actorId: args.actorId ?? null,
      action: 'close_period.reopen',
      entityType: 'close_period',
      entityId: existing.id,
      before: { status: existing.status },
      after: { status: 'reopened' },
    });
    return clean(await ctx.db.get(existing._id));
  },
});
