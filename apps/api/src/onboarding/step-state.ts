export const ONBOARDING_STEPS = [
  'company',
  'jobber',
  'quickbooks',
  'whatsapp',
  'team',
] as const;

export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];
export type StepStatus = 'pending' | 'completed' | 'skipped';

export function isOnboardingStep(value: unknown): value is OnboardingStep {
  return (
    typeof value === 'string' &&
    (ONBOARDING_STEPS as readonly string[]).includes(value)
  );
}
