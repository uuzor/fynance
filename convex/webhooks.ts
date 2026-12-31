import { v } from 'convex/values';
import { mutation, query } from './_generated/server';
import { getByUuid, manyBy, newId, nowIso, oneBy } from './lib';

const nullableString = v.union(v.string(), v.null());

/**
 * Webhook intake runs before the tenant is known. This is the only
 * cross-tenant lookup in Convex and is only reachable through the Nest API.
 */
export const resolveConnection = query({
  args: { provider: v.string(), externalAccountId: v.string() },
  handler: async (ctx, args) => {
    const rows = await manyBy(ctx, 'connection', 'by_provider_account', {
      provider: args.provider,
      external_account_id: args.externalAccountId,
    });
    const row = rows.find((candidate) => candidate.status === 'active');
    if (!row) return null;
    return { orgId: row.org_id as string, connectionId: row.id as string };
  },
});

export const receive = mutation({
  args: {
    orgId: v.string(),
    connectionId: v.string(),
    provider: v.string(),
    topic: v.string(),
    externalItemId: v.optional(nullableString),
    occurredAt: v.optional(nullableString),
    dedupeKey: v.string(),
    payload: v.any(),
  },
  handler: async (ctx, args) => {
    const existing = await oneBy(ctx, 'webhook_event', 'by_provider_dedupe', {
      provider: args.provider,
      dedupe_key: args.dedupeKey,
    });
    if (existing) return null;
    const id = newId();
    await ctx.db.insert('webhook_event', {
      id,
      org_id: args.orgId,
      connection_id: args.connectionId,
      provider: args.provider,
      topic: args.topic,
      external_item_id: args.externalItemId ?? null,
      occurred_at: args.occurredAt ?? null,
      dedupe_key: args.dedupeKey,
      signature_valid: true,
      payload: args.payload,
      status: 'queued',
      attempts: 0,
      last_error: null,
      received_at: nowIso(),
      processed_at: null,
    });
    return id;
  },
});

export const finish = mutation({
  args: {
    orgId: v.string(),
    eventId: v.string(),
    status: v.string(),
    error: v.optional(nullableString),
  },
  handler: async (ctx, args) => {
    if (args.status !== 'processed' && args.status !== 'failed') {
      return false;
    }
    const event = await getByUuid(ctx, 'webhook_event', args.eventId);
    if (!event || event.org_id !== args.orgId) return false;
    const now = nowIso();
    await ctx.db.patch(event._id, {
      status: args.status,
      attempts:
        args.status === 'failed' ? Number(event.attempts ?? 0) + 1 : event.attempts,
      last_error: args.error ?? null,
      processed_at: now,
    });
    return true;
  },
});
