import type { Metadata } from 'next'
import { OwnerView } from '@/components/owner/owner-view'

export const metadata: Metadata = {
  title: 'Owner view · JobOS',
  description: 'Read-only portfolio on a phone: one job at a time, money found this week, flag for the office.',
}

export default function Page() {
  return <OwnerView />
}
