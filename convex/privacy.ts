import { v } from 'convex/values';
import { mutation, query } from './_generated/server';
import { clean, cleanAll, fail, getByUuid, manyBy, newId, nowIso } from './lib';

const nullableString = v.optional(v.union(v.string(), v.null()));

export const recordConsent = mutation({
  args: {
    orgId: nullableString,
    subjectType: v.string(),
    subjectId: v.string(),
    kind: v.string(),
    granted: v.boolean(),
    source: nullableString,
  },
  handler: async (ctx, args) => {
    const rows = await manyBy(ctx, 'consent_record', 'by_subject', {
      subject_type: args.subjectType,
      subject_id: args.subjectId,
    });
    const existing = rows.find((row) => row.kind === args.kind && (row.org_id ?? null) === (args.orgId ?? null));
    const now = nowIso();
    if (existing) {
      await ctx.db.patch(existing._id, {
        granted: args.granted,
        source: args.source ?? existing.source,
        captured_at: now,
        revoked_at: args.granted ? null : now,
      });
      return clean(await ctx.db.get(existing._id));
    }
    const id = newId();
    await ctx.db.insert('consent_record', {
      id,
      org_id: args.orgId ?? null,
      subject_type: args.subjectType,
      subject_id: args.subjectId,
      kind: args.kind,
      granted: args.granted,
      source: args.source ?? null,
      captured_at: now,
      revoked_at: args.granted ? null : now,
      created_at: now,
    });
    return clean(await getByUuid(ctx, 'consent_record', id));
  },
});

export const listConsents = query({
  args: { orgId: nullableString, subjectType: nullableString, subjectId: nullableString },
  handler: async (ctx, args) => {
    const rows = args.orgId
      ? await manyBy(ctx, 'consent_record', 'by_org', { org_id: args.orgId })
      : await ctx.db.query('consent_record').collect();
    return cleanAll(
      rows
        .filter((row) => !args.subjectType || row.subject_type === args.subjectType)
        .filter((row) => !args.subjectId || row.subject_id === args.subjectId)
        .sort((a, b) => String(b.captured_at).localeCompare(String(a.captured_at))),
    );
  },
});

export const createRequest = mutation({
  args: {
    orgId: v.string(),
    subjectType: v.string(),
    subjectId: nullableString,
    email: nullableString,
    type: v.string(),
    notes: nullableString,
    dueAt: nullableString,
  },
  handler: async (ctx, args) => {
    if (!['export', 'delete', 'rectify'].includes(args.type)) {
      fail('bad_request', 'type must be export, delete or rectify');
    }
    const now = nowIso();
    const due = args.dueAt ?? new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    const id = newId();
    await ctx.db.insert('data_subject_request', {
      id,
      org_id: args.orgId,
      subject_type: args.subjectType,
      subject_id: args.subjectId ?? null,
      email: args.email ?? null,
      type: args.type,
      status: 'received',
      notes: args.notes ?? null,
      due_at: due,
      requested_at: now,
      completed_at: null,
      created_at: now,
      updated_at: now,
    });
    return clean(await getByUuid(ctx, 'data_subject_request', id));
  },
});

export const listRequests = query({
  args: { orgId: v.string(), status: nullableString },
  handler: async (ctx, args) => {
    const rows = await manyBy(ctx, 'data_subject_request', 'by_org', { org_id: args.orgId });
    return cleanAll(
      rows
        .filter((row) => !args.status || row.status === args.status)
        .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))),
    );
  },
});

export const updateRequest = mutation({
  args: {
    orgId: v.string(),
    requestId: v.string(),
    status: v.string(),
    notes: nullableString,
  },
  handler: async (ctx, args) => {
    if (!['received', 'in_progress', 'completed', 'rejected'].includes(args.status)) {
      fail('bad_request', 'status is not supported');
    }
    const row = await getByUuid(ctx, 'data_subject_request', args.requestId);
    if (!row || row.org_id !== args.orgId) fail('not_found', 'request not found');
    const now = nowIso();
    await ctx.db.patch(row._id, {
      status: args.status,
      notes: args.notes ?? row.notes,
      completed_at: args.status === 'completed' ? now : row.completed_at,
      updated_at: now,
    });
    return clean(await ctx.db.get(row._id));
  },
});
