import type { Metadata } from 'next'
import { ForgotPasswordScreen } from '@/components/auth/forgot-password-screen'

export const metadata: Metadata = {
  title: 'Reset password · JobOS',
  description: 'Request a JobOS password reset link.',
}

export default function ForgotPasswordPage() {
  return <ForgotPasswordScreen />
}
