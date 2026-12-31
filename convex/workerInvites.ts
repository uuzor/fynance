import { v } from 'convex/values';
import { mutation, query } from './_generated/server';
import {
  clean,
  fail,
  getByUuid,
  manyBy,
  newId,
  nowIso,
  writeAudit,
} from './lib';

const nullableString = v.optional(v.union(v.string(), v.null()));

export const record = mutation({
  args: {
    orgId: v.string(),
    workerId: v.string(),
    channel: v.string(),
    phone: v.string(),
    body: v.string(),
    delivery: v.string(),
    providerMessageId: nullableString,
    error: nullableString,
  },
  handler: async (ctx, args) => {
    const worker = await getByUuid(ctx, 'worker', args.workerId);
    if (!worker || worker.org_id !== args.orgId) fail('not_found', 'worker not found');
    const now = nowIso();
    const id = newId();
    await ctx.db.insert('worker_invite', {
      id,
      org_id: args.orgId,
      worker_id: args.workerId,
      channel: args.channel,
      phone_e164: args.phone,
      status: 'pending',
      delivery: args.delivery,
      body: args.body,
      provider_message_id: args.providerMessageId ?? null,
      attempts: 1,
      last_error: args.error ?? null,
      sent_at: args.delivery === 'failed' ? null : now,
      responded_at: null,
      created_at: now,
      updated_at: now,
    });
    return { id, status: 'pending', delivery: args.delivery };
  },
});

export const respond = mutation({
  args: {
    orgId: v.string(),
    phone: v.string(),
    response: v.string(),
    messageId: nullableString,
    workerId: nullableString,
  },
  handler: async (ctx, args) => {
    if (args.response !== 'opted_in' && args.response !== 'opted_out') {
      fail('bad_request', 'response must be opted_in or opted_out');
    }
    const invites = (await manyBy(ctx, 'worker_invite', 'by_phone', { phone_e164: args.phone }))
      .filter((row) => row.org_id === args.orgId && row.status === 'pending')
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    const now = nowIso();
    const latest = invites[0];
    if (latest) {
      await ctx.db.patch(latest._id, {
        status: args.response,
        responded_at: now,
        updated_at: now,
        ...(args.messageId ? { provider_message_id: args.messageId } : {}),
      });
    }
    const worker = await getByUuid(ctx, 'worker', latest?.worker_id ?? args.workerId ?? '');
    if (worker && worker.org_id === args.orgId) {
      await ctx.db.patch(worker._id, { is_active: args.response === 'opted_in' });
    }
    await writeAudit(ctx, {
      orgId: args.orgId,
      actorType: 'technician',
      actorId: worker?.id ?? null,
      action: args.response === 'opted_in' ? 'worker_invite.opt_in' : 'worker_invite.opt_out',
      entityType: 'worker_invite',
      entityId: latest?.id ?? null,
      after: { phone: args.phone, response: args.response },
    });
    return { workerId: worker?.id ?? null, status: args.response };
  },
});

export const listByWorker = query({
  args: { orgId: v.string(), workerId: v.string() },
  handler: async (ctx, args) => {
    const rows = await manyBy(ctx, 'worker_invite', 'by_worker', { worker_id: args.workerId });
    return rows
      .filter((row) => row.org_id === args.orgId)
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
      .map((row) => clean(row));
  },
});

export const latestByOrg = query({
  args: { orgId: v.string() },
  handler: async (ctx, args) => {
    const rows = await manyBy(ctx, 'worker_invite', 'by_org', { org_id: args.orgId });
    const latest = new Map<string, any>();
    for (const row of rows.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))) {
      if (!latest.has(row.worker_id)) latest.set(row.worker_id, clean(row));
    }
    return Array.from(latest.values());
  },
});
