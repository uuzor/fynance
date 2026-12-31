import { v } from 'convex/values';
import { mutation, query } from './_generated/server';
import {
  byOrg,
  ensureOnboarding,
  fail,
  findOnboarding,
  getOrg,
  markOnboardingStepCompleted,
  markOnboardingStepSkipped,
  ONBOARDING_STEPS,
  recomputeOnboardingCompletion,
  type Ctx,
  type OnboardingStep,
} from './lib';

const providerConfigArgs = {
  jobberConfigured: v.boolean(),
  quickbooksConfigured: v.boolean(),
  whatsappConfigured: v.boolean(),
};

async function buildState(
  ctx: Ctx,
  orgId: string,
  config: { jobber: boolean; quickbooks: boolean; whatsapp: boolean },
) {
  const org = await getOrg(ctx, orgId);
  const onboarding = await findOnboarding(ctx, orgId);
  const [connections, workers] = await Promise.all([
    byOrg(ctx, 'connection', orgId),
    byOrg(ctx, 'worker', orgId),
  ]);

  const active = connections
    .filter((row) => row.status === 'active' && ['jobber', 'quickbooks'].includes(row.provider))
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  const jobber = active.find((row) => row.provider === 'jobber');
  const quickbooks = active.find((row) => row.provider === 'quickbooks');
  const workerCount = workers.filter((row) => row.is_active).length;

  const stored = (status: string | null | undefined): 'pending' | 'completed' | 'skipped' =>
    status === 'completed' || status === 'skipped' ? status : 'pending';
  const hasChecklist = onboarding !== null;
  const steps: Record<OnboardingStep, 'pending' | 'completed' | 'skipped'> = hasChecklist
    ? {
        company: stored(onboarding.company_status),
        jobber: jobber ? 'completed' : stored(onboarding.jobber_status),
        quickbooks: quickbooks ? 'completed' : stored(onboarding.quickbooks_status),
        whatsapp: stored(onboarding.whatsapp_status),
        team: workerCount > 0 ? 'completed' : stored(onboarding.team_status),
      }
    : {
        company: 'completed',
        jobber: 'completed',
        quickbooks: 'completed',
        whatsapp: 'completed',
        team: 'completed',
      };

  const allResolved = ONBOARDING_STEPS.every(
    (step) => steps[step] === 'completed' || steps[step] === 'skipped',
  );
  const completedAt = onboarding?.completed_at ?? null;
  const providerState = (configured: boolean, row: any) => ({
    configured,
    connected: Boolean(row),
    connectionId: row?.id ?? null,
    displayName: row?.display_name ?? null,
    lastSyncedAt: row?.last_synced_at ?? null,
  });

  return {
    orgId: org.id,
    companyName: org.name,
    employeeCount: onboarding?.employee_count ?? null,
    steps,
    providers: {
      jobber: providerState(config.jobber, jobber),
      quickbooks: providerState(config.quickbooks, quickbooks),
      whatsapp: {
        configured: config.whatsapp,
        phoneNumber: onboarding?.whatsapp_number ?? null,
      },
    },
    workerCount,
    completed: completedAt !== null || allResolved,
    completedAt,
  };
}

function configFrom(args: {
  jobberConfigured: boolean;
  quickbooksConfigured: boolean;
  whatsappConfigured: boolean;
}) {
  return {
    jobber: args.jobberConfigured,
    quickbooks: args.quickbooksConfigured,
    whatsapp: args.whatsappConfigured,
  };
}

export const getState = query({
  args: { orgId: v.string(), ...providerConfigArgs },
  handler: async (ctx, args) => {
    return await buildState(ctx, args.orgId, configFrom(args));
  },
});

export const saveCompany = mutation({
  args: {
    orgId: v.string(),
    companyName: v.optional(v.string()),
    employeeCount: v.optional(v.union(v.number(), v.null())),
    ...providerConfigArgs,
  },
  handler: async (ctx, args) => {
    const org = await getOrg(ctx, args.orgId);
    await ensureOnboarding(ctx, args.orgId);
    if (args.companyName !== undefined) {
      await ctx.db.patch(org._id, { name: args.companyName, updated_at: new Date().toISOString() });
    }
    if (args.employeeCount !== undefined) {
      const onboarding = await findOnboarding(ctx, args.orgId);
      await ctx.db.patch(onboarding._id, {
        employee_count: args.employeeCount,
        updated_at: new Date().toISOString(),
      });
    }
    await markOnboardingStepCompleted(ctx, args.orgId, 'company');
    return await buildState(ctx, args.orgId, configFrom(args));
  },
});

export const skipStep = mutation({
  args: { orgId: v.string(), step: v.string(), ...providerConfigArgs },
  handler: async (ctx, args) => {
    if (!(ONBOARDING_STEPS as readonly string[]).includes(args.step)) {
      fail('bad_request', `step must be one of ${ONBOARDING_STEPS.join(', ')}`);
    }
    await getOrg(ctx, args.orgId);
    await ensureOnboarding(ctx, args.orgId);
    await markOnboardingStepSkipped(ctx, args.orgId, args.step as OnboardingStep);
    return await buildState(ctx, args.orgId, configFrom(args));
  },
});

export const connectWhatsApp = mutation({
  args: {
    orgId: v.string(),
    phoneNumber: v.optional(v.union(v.string(), v.null())),
    ...providerConfigArgs,
  },
  handler: async (ctx, args) => {
    await getOrg(ctx, args.orgId);
    const onboarding = await ensureOnboarding(ctx, args.orgId);
    await ctx.db.patch(onboarding._id, {
      whatsapp_status: 'completed',
      whatsapp_number:
        args.phoneNumber !== undefined && args.phoneNumber !== null
          ? args.phoneNumber
          : onboarding.whatsapp_number,
      updated_at: new Date().toISOString(),
    });
    await recomputeOnboardingCompletion(ctx, args.orgId);
    return await buildState(ctx, args.orgId, configFrom(args));
  },
});

export const complete = mutation({
  args: { orgId: v.string(), ...providerConfigArgs },
  handler: async (ctx, args) => {
    await getOrg(ctx, args.orgId);
    await ensureOnboarding(ctx, args.orgId);
    for (const step of ONBOARDING_STEPS) {
      await markOnboardingStepSkipped(ctx, args.orgId, step);
    }
    await recomputeOnboardingCompletion(ctx, args.orgId);
    return await buildState(ctx, args.orgId, configFrom(args));
  },
});
