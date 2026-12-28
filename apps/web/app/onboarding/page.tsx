import type { Metadata } from 'next'
import { OnboardingScreen } from '@/components/onboarding/onboarding-screen'

export const metadata: Metadata = {
  title: 'Set up your office · JobOS',
  description: 'Name the company, connect Jobber, QuickBooks and WhatsApp, and invite your crew.',
}

export default function OnboardingPage() {
  return <OnboardingScreen />
}
