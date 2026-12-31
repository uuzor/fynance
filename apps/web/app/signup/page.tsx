import type { Metadata } from 'next'
import { SignupScreen } from '@/components/auth/signup-screen'

export const metadata: Metadata = {
  title: 'Create your office · JobOS',
  description: 'Create a JobOS account and set up your office in about ten minutes.',
}

export default function SignupPage() {
  return <SignupScreen />
}
