import type { Metadata } from 'next'
import { SignupView } from '@/components/auth/signup-view'

export const metadata: Metadata = {
  title: 'Create your workspace · JobOS',
  description: 'Create a JobOS workspace for your contracting company.',
}

export default function SignupPage() {
  return <SignupView />
}
