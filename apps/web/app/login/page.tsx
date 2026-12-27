import type { Metadata } from 'next'
import { LoginView } from '@/components/auth/login-view'

export const metadata: Metadata = {
  title: 'Sign in · JobOS',
  description: 'Sign in to the JobOS office workbench.',
}

export default function LoginPage() {
  return <LoginView />
}
