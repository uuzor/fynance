import { v } from 'convex/values';
import { mutation } from './_generated/server';
import {
  byOrg,
  fail,
  getByUuid,
  newId,
  nowIso,
  resolveActorId,
  writeAudit,
  type Ctx,
} from './lib';

const nullableString = v.union(v.string(), v.null());

export const createDraft = mutation({
  args: {
    orgId: v.string(),
    jobId: v.string(),
    amountCents: v.number(),
    description: v.optional(nullableString),
    actorId: v.optional(nullableString),
  },
  handler: async (ctx: Ctx, args) => {
    const job = await getByUuid(ctx, 'job', args.jobId);
    if (!job || job.org_id !== args.orgId) fail('not_found', 'job not found');
    if (!Number.isInteger(args.amountCents) || args.amountCents <= 0) {
      fail('bad_request', 'amountCents must be a positive integer');
    }
    const existing = (await byOrg(ctx, 'change_order', args.orgId))
      .filter(
        (row) =>
          row.job_id === args.jobId && ['draft', 'sent'].includes(row.status),
      )
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
    if (existing) {
      return {
        id: existing.id,
        jobId: existing.job_id,
        number: existing.number,
        description: existing.description,
        amountCents: Number(existing.amount_cents ?? 0),
        status: existing.status,
        createdAt: existing.created_at,
        existing: true,
      };
    }
    const now = nowIso();
    const suffix = newId().slice(0, 4).toUpperCase();
    const number = `CO-${job.job_number ?? job.reference ?? String(job.id).slice(0, 8)}-${suffix}`;
    const id = newId();
    await ctx.db.insert('change_order', {
      id,
      org_id: args.orgId,
      job_id: args.jobId,
      source_provider: job.source_provider ?? 'manual',
      source_external_id: null,
      number,
      description: args.description ?? 'Extra work from today',
      amount_cents: args.amountCents,
      status: 'draft',
      approved_at: null,
      raw: {},
      created_at: now,
    });
    const actorId = await resolveActorId(ctx, args.orgId, args.actorId ?? null);
    await writeAudit(ctx, {
      orgId: args.orgId,
      actorId,
      action: 'change_order.create_draft',
      entityType: 'change_order',
      entityId: id,
      before: null,
      after: {
        jobId: args.jobId,
        amountCents: args.amountCents,
        number,
      },
    });
    return {
      id,
      jobId: args.jobId,
      number,
      description: args.description ?? 'Extra work from today',
      amountCents: args.amountCents,
      status: 'draft',
      createdAt: now,
      existing: false,
    };
  },
});
