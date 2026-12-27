import type { Metadata } from 'next'
import { OnboardingView } from '@/components/onboarding/onboarding-view'

export const metadata: Metadata = {
  title: 'Set up your workspace · JobOS',
  description: 'Connect Jobber, QuickBooks, WhatsApp and your crew to finish setting up JobOS.',
}

export default function OnboardingPage() {
  return <OnboardingView />
}
