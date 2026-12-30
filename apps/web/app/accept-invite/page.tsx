import type { Metadata } from 'next'
import { AcceptInviteScreen } from '@/components/auth/accept-invite-screen'

export const metadata: Metadata = {
  title: 'Accept invite · JobOS',
  description: 'Join your team on JobOS.',
}

export default function AcceptInvitePage() {
  return <AcceptInviteScreen />
}
