import type { PoolClient } from 'pg';

export const ONBOARDING_STEPS = [
  'company',
  'jobber',
  'quickbooks',
  'whatsapp',
  'team',
] as const;

export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];
export type StepStatus = 'pending' | 'completed' | 'skipped';

export const STEP_COLUMNS: Record<OnboardingStep, string> = {
  company: 'company_status',
  jobber: 'jobber_status',
  quickbooks: 'quickbooks_status',
  whatsapp: 'whatsapp_status',
  team: 'team_status',
};

export function isOnboardingStep(value: unknown): value is OnboardingStep {
  return (
    typeof value === 'string' &&
    (ONBOARDING_STEPS as readonly string[]).includes(value)
  );
}

/** Postgres fallback retained while the remaining domains finish moving. */
export async function markOnboardingStepCompleted(
  client: PoolClient,
  orgId: string,
  step: OnboardingStep,
): Promise<void> {
  const column = STEP_COLUMNS[step];
  const extra = step === 'company' ? ', company_completed_at = coalesce(company_completed_at, now())' : '';
  await client.query(
    `update org_onboarding
        set ${column} = 'completed'${extra}
      where org_id = $1 and ${column} <> 'completed'`,
    [orgId],
  );
  await recomputeOnboardingCompletion(client, orgId);
}

/** Postgres fallback retained while the remaining domains finish moving. */
export async function markOnboardingStepSkipped(
  client: PoolClient,
  orgId: string,
  step: OnboardingStep,
): Promise<void> {
  const column = STEP_COLUMNS[step];
  await client.query(
    `update org_onboarding
        set ${column} = 'skipped'
      where org_id = $1 and ${column} = 'pending'`,
    [orgId],
  );
  await recomputeOnboardingCompletion(client, orgId);
}

/** Postgres fallback retained while the remaining domains finish moving. */
export async function recomputeOnboardingCompletion(
  client: PoolClient,
  orgId: string,
): Promise<void> {
  await client.query(
    `update org_onboarding
        set completed_at = coalesce(completed_at, now())
      where org_id = $1
        and completed_at is null
        and company_status in ('completed', 'skipped')
        and jobber_status in ('completed', 'skipped')
        and quickbooks_status in ('completed', 'skipped')
        and whatsapp_status in ('completed', 'skipped')
        and team_status in ('completed', 'skipped')`,
    [orgId],
  );
}
