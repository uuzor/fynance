import { v } from 'convex/values';
import { mutation, query } from './_generated/server';
import { clean, cleanAll, fail, getByUuid, manyBy, newId, nowIso } from './lib';

const nullableString = v.optional(v.union(v.string(), v.null()));
const nullableNumber = v.optional(v.union(v.number(), v.null()));

export const create = mutation({
  args: {
    orgId: v.string(),
    type: v.string(),
    format: v.string(),
    period: nullableString,
    params: v.optional(v.any()),
    requestedBy: nullableString,
  },
  handler: async (ctx, args) => {
    const now = nowIso();
    const id = newId();
    await ctx.db.insert('export_job', {
      id,
      org_id: args.orgId,
      type: args.type,
      format: args.format,
      period: args.period ?? null,
      status: 'running',
      params: args.params ?? null,
      row_count: null,
      file_ref: null,
      error: null,
      requested_by: args.requestedBy ?? null,
      created_at: now,
      started_at: now,
      completed_at: null,
    });
    return clean(await getByUuid(ctx, 'export_job', id));
  },
});

export const complete = mutation({
  args: {
    orgId: v.string(),
    id: v.string(),
    status: v.string(),
    rowCount: nullableNumber,
    fileRef: nullableString,
    error: nullableString,
  },
  handler: async (ctx, args) => {
    const row = await getByUuid(ctx, 'export_job', args.id);
    if (!row || row.org_id !== args.orgId) fail('not_found', 'export not found');
    await ctx.db.patch(row._id, {
      status: args.status,
      row_count: args.rowCount ?? row.row_count,
      file_ref: args.fileRef ?? row.file_ref,
      error: args.error ?? null,
      completed_at: nowIso(),
    });
    return clean(await ctx.db.get(row._id));
  },
});

export const list = query({
  args: { orgId: v.string(), status: nullableString, limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const rows = await manyBy(ctx, 'export_job', 'by_org', { org_id: args.orgId });
    return cleanAll(
      rows
        .filter((row) => !args.status || row.status === args.status)
        .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
        .slice(0, Math.min(Math.max(Math.trunc(args.limit ?? 50), 1), 200)),
    );
  },
});

export const get = query({
  args: { orgId: v.string(), id: v.string() },
  handler: async (ctx, args) => {
    const row = await getByUuid(ctx, 'export_job', args.id);
    return row && row.org_id === args.orgId ? clean(row) : null;
  },
});
