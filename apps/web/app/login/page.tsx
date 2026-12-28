import type { Metadata } from 'next'
import { LoginScreen } from '@/components/auth/login-screen'

export const metadata: Metadata = {
  title: 'Sign in · JobOS',
  description: 'Sign in to your JobOS office and pick up the queue where you left it.',
}

export default function LoginPage() {
  return <LoginScreen />
}
