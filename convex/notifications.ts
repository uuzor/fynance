import { v } from 'convex/values';
import { mutation, query } from './_generated/server';
import { cleanAll, fail, manyBy, newId, nowIso } from './lib';

const nullableString = v.optional(v.union(v.string(), v.null()));

export const queue = mutation({
  args: {
    orgId: nullableString,
    kind: v.string(),
    channel: v.string(),
    recipient: v.string(),
    subject: v.string(),
    body: v.string(),
    dedupeKey: nullableString,
    provider: nullableString,
    status: v.optional(v.string()),
    error: nullableString,
  },
  handler: async (ctx, args) => {
    const dedupeKey = args.dedupeKey ?? null;
    if (dedupeKey) {
      const existing = (await manyBy(ctx, 'notification_delivery', 'by_org_dedupe', {
        org_id: args.orgId ?? null,
        dedupe_key: dedupeKey,
      }))[0];
      if (existing) return { id: existing.id, status: existing.status, deduped: true };
    }
    const now = nowIso();
    const status = args.status ?? 'logged';
    const id = newId();
    await ctx.db.insert('notification_delivery', {
      id,
      org_id: args.orgId ?? null,
      kind: args.kind,
      channel: args.channel,
      recipient: args.recipient,
      subject: args.subject,
      body: args.body,
      status,
      provider: args.provider ?? null,
      provider_message_id: null,
      attempts: status === 'queued' ? 0 : 1,
      last_error: args.error ?? null,
      scheduled_for: null,
      sent_at: status === 'sent' ? now : null,
      dedupe_key: dedupeKey,
      created_at: now,
      updated_at: now,
    });
    return { id, status, deduped: false };
  },
});

export const mark = mutation({
  args: {
    orgId: nullableString,
    id: v.string(),
    status: v.string(),
    providerMessageId: nullableString,
    error: nullableString,
  },
  handler: async (ctx, args) => {
    const rows = await manyBy(ctx, 'notification_delivery', 'by_org', {
      org_id: args.orgId ?? null,
    });
    const row = rows.find((item) => item.id === args.id);
    if (!row) fail('not_found', 'delivery not found');
    const now = nowIso();
    await ctx.db.patch(row._id, {
      status: args.status,
      provider_message_id: args.providerMessageId ?? row.provider_message_id,
      last_error: args.error ?? null,
      attempts: Number(row.attempts ?? 0) + 1,
      sent_at: args.status === 'sent' ? now : row.sent_at,
      updated_at: now,
    });
    return { id: row.id, status: args.status };
  },
});

export const list = query({
  args: {
    orgId: nullableString,
    status: nullableString,
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const rows = args.orgId
      ? await manyBy(ctx, 'notification_delivery', 'by_org', { org_id: args.orgId })
      : await ctx.db.query('notification_delivery').collect();
    const limit = Math.min(Math.max(Math.trunc(args.limit ?? 100), 1), 500);
    return cleanAll(
      rows
        .filter((row) => !args.status || row.status === args.status)
        .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
        .slice(0, limit),
    );
  },
});
