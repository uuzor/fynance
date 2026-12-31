import { v } from 'convex/values';
import { mutation, query } from './_generated/server';
import {
  clean,
  fail,
  getOrg,
  manyBy,
  newId,
  nowIso,
  oneBy,
  type Ctx,
} from './lib';

const nullableString = v.optional(v.union(v.string(), v.null()));

export const DEFAULT_PLAN_LIMITS = [
  { feature: 'office_users', unit: 'users', limit: 3 },
  { feature: 'workers', unit: 'workers', limit: 25 },
  { feature: 'connected_providers', unit: 'connections', limit: 2 },
  { feature: 'monthly_cost_records', unit: 'records', limit: 2000 },
  { feature: 'monthly_write_backs', unit: 'write_backs', limit: 500 },
] as const;

function monthKey(value = new Date()): string {
  return value.toISOString().slice(0, 7);
}

async function orgSubscription(ctx: Ctx, orgId: string) {
  const subscriptions = await manyBy(ctx, 'subscription', 'by_org', { org_id: orgId });
  return subscriptions.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0] ?? null;
}

export const snapshot = query({
  args: { orgId: v.string() },
  handler: async (ctx, args) => {
    const org = await getOrg(ctx, args.orgId);
    const [customers, subscription, invoices, usage, members, workers, connections, costs, writebacks] =
      await Promise.all([
        manyBy(ctx, 'billing_customer', 'by_org', { org_id: args.orgId }),
        orgSubscription(ctx, args.orgId),
        manyBy(ctx, 'billing_invoice', 'by_org', { org_id: args.orgId }),
        manyBy(ctx, 'usage_event', 'by_org', { org_id: args.orgId }),
        manyBy(ctx, 'membership', 'by_org', { org_id: args.orgId }),
        manyBy(ctx, 'worker', 'by_org', { org_id: args.orgId }),
        manyBy(ctx, 'connection', 'by_org', { org_id: args.orgId }),
        manyBy(ctx, 'cost_record', 'by_org', { org_id: args.orgId }),
        manyBy(ctx, 'write_back', 'by_org', { org_id: args.orgId }),
      ]);
    const plan = subscription?.plan ?? org.plan ?? 'trial';
    const configured = await manyBy(ctx, 'plan_limit', 'by_plan', { plan });
    const byFeature = new Map(configured.map((row) => [row.feature, row]));
    const currentMonth = monthKey();
    const monthly = (rows: any[], field = 'created_at') =>
      rows.filter((row) => String(row[field] ?? row.incurred_on ?? '').slice(0, 7) === currentMonth).length;
    const actual: Record<string, number> = {
      office_users: members.filter((row) => row.role !== 'technician').length,
      workers: workers.filter((row) => row.is_active).length,
      connected_providers: connections.filter((row) => row.status === 'active').length,
      monthly_cost_records: monthly(costs, 'incurred_on') || monthly(costs),
      monthly_write_backs: monthly(writebacks),
    };
    const limits = DEFAULT_PLAN_LIMITS.map((fallback) => {
      const row = byFeature.get(fallback.feature);
      return {
        feature: fallback.feature,
        unit: row?.unit ?? fallback.unit,
        limit: row ? row.limit_value : fallback.limit,
        used: actual[fallback.feature] ?? 0,
      };
    });
    const usageByFeature = new Map<string, number>();
    for (const row of usage) {
      if (String(row.occurred_at).slice(0, 7) !== currentMonth) continue;
      usageByFeature.set(row.feature, (usageByFeature.get(row.feature) ?? 0) + Number(row.quantity ?? 0));
    }
    return {
      org: { id: org.id, name: org.name, plan },
      customer: clean(customers[0] ?? null),
      subscription: subscription
        ? {
            ...clean(subscription),
            trialEndsAt: subscription.trial_ends_at,
            currentPeriodStart: subscription.current_period_start,
            currentPeriodEnd: subscription.current_period_end,
          }
        : null,
      limits,
      usage: Array.from(usageByFeature.entries()).map(([feature, quantity]) => ({ feature, quantity })),
      invoices: invoices
        .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
        .slice(0, 24)
        .map((row) => clean(row)),
    };
  },
});

export const recordUsage = mutation({
  args: {
    orgId: v.string(),
    feature: v.string(),
    quantity: v.number(),
    unit: v.string(),
    source: v.string(),
    metadata: v.optional(v.any()),
    occurredAt: nullableString,
  },
  handler: async (ctx, args) => {
    await getOrg(ctx, args.orgId);
    if (!Number.isFinite(args.quantity) || args.quantity <= 0) fail('bad_request', 'quantity must be positive');
    const now = nowIso();
    const id = newId();
    await ctx.db.insert('usage_event', {
      id,
      org_id: args.orgId,
      feature: args.feature,
      quantity: args.quantity,
      unit: args.unit,
      source: args.source,
      metadata: args.metadata ?? null,
      occurred_at: args.occurredAt ?? now,
      created_at: now,
    });
    return { id, feature: args.feature, quantity: args.quantity };
  },
});

export const upsertCustomer = mutation({
  args: {
    orgId: v.string(),
    provider: v.string(),
    externalCustomerId: nullableString,
    email: nullableString,
    status: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const org = await getOrg(ctx, args.orgId);
    const existing = (await manyBy(ctx, 'billing_customer', 'by_org', { org_id: args.orgId }))[0];
    const now = nowIso();
    if (existing) {
      await ctx.db.patch(existing._id, {
        provider: args.provider,
        external_customer_id: args.externalCustomerId ?? existing.external_customer_id,
        email: args.email ?? existing.email ?? null,
        status: args.status ?? existing.status,
        updated_at: now,
      });
      return clean(await ctx.db.get(existing._id));
    }
    const id = newId();
    await ctx.db.insert('billing_customer', {
      id,
      org_id: args.orgId,
      provider: args.provider,
      external_customer_id: args.externalCustomerId ?? null,
      email: args.email ?? null,
      status: args.status ?? 'active',
      created_at: now,
      updated_at: now,
    });
    return clean(await oneBy(ctx, 'billing_customer', 'by_uuid', { id }));
  },
});

export const upsertSubscription = mutation({
  args: {
    orgId: v.string(),
    customerId: v.string(),
    provider: v.string(),
    externalSubscriptionId: nullableString,
    plan: v.string(),
    status: v.string(),
    trialEndsAt: nullableString,
    currentPeriodStart: nullableString,
    currentPeriodEnd: nullableString,
    cancelAt: nullableString,
    canceledAt: nullableString,
  },
  handler: async (ctx, args) => {
    await getOrg(ctx, args.orgId);
    const existing = await orgSubscription(ctx, args.orgId);
    const now = nowIso();
    if (existing) {
      await ctx.db.patch(existing._id, {
        customer_id: args.customerId,
        provider: args.provider,
        external_subscription_id: args.externalSubscriptionId ?? existing.external_subscription_id,
        plan: args.plan,
        status: args.status,
        trial_ends_at: args.trialEndsAt ?? existing.trial_ends_at,
        current_period_start: args.currentPeriodStart ?? existing.current_period_start,
        current_period_end: args.currentPeriodEnd ?? existing.current_period_end,
        cancel_at: args.cancelAt ?? existing.cancel_at,
        canceled_at: args.canceledAt ?? existing.canceled_at,
        updated_at: now,
      });
      return clean(await ctx.db.get(existing._id));
    }
    const id = newId();
    await ctx.db.insert('subscription', {
      id,
      org_id: args.orgId,
      customer_id: args.customerId,
      provider: args.provider,
      external_subscription_id: args.externalSubscriptionId ?? null,
      plan: args.plan,
      status: args.status,
      trial_ends_at: args.trialEndsAt ?? null,
      current_period_start: args.currentPeriodStart ?? null,
      current_period_end: args.currentPeriodEnd ?? null,
      cancel_at: args.cancelAt ?? null,
      canceled_at: args.canceledAt ?? null,
      created_at: now,
      updated_at: now,
    });
    return clean(await oneBy(ctx, 'subscription', 'by_uuid', { id }));
  },
});

export const recordInvoice = mutation({
  args: {
    orgId: v.string(),
    customerId: v.string(),
    provider: v.string(),
    externalInvoiceId: v.string(),
    number: nullableString,
    status: v.string(),
    amountDueCents: v.number(),
    amountPaidCents: v.number(),
    currency: v.string(),
    hostedInvoiceUrl: nullableString,
    dueAt: nullableString,
    paidAt: nullableString,
  },
  handler: async (ctx, args) => {
    await getOrg(ctx, args.orgId);
    const existing = await oneBy(ctx, 'billing_invoice', 'by_external', {
      provider: args.provider,
      external_invoice_id: args.externalInvoiceId,
    });
    const now = nowIso();
    if (existing) {
      await ctx.db.patch(existing._id, {
        status: args.status,
        amount_due_cents: args.amountDueCents,
        amount_paid_cents: args.amountPaidCents,
        paid_at: args.paidAt ?? null,
        updated_at: now,
      });
      return clean(await ctx.db.get(existing._id));
    }
    const id = newId();
    await ctx.db.insert('billing_invoice', {
      id,
      org_id: args.orgId,
      customer_id: args.customerId,
      provider: args.provider,
      external_invoice_id: args.externalInvoiceId,
      number: args.number ?? null,
      status: args.status,
      amount_due_cents: args.amountDueCents,
      amount_paid_cents: args.amountPaidCents,
      currency: args.currency,
      hosted_invoice_url: args.hostedInvoiceUrl ?? null,
      due_at: args.dueAt ?? null,
      paid_at: args.paidAt ?? null,
      created_at: now,
      updated_at: now,
    });
    return clean(await oneBy(ctx, 'billing_invoice', 'by_uuid', { id }));
  },
});
