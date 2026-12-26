import type { Metadata } from 'next'
import { ConnectionsView } from '@/components/connections/connections-view'

export const metadata: Metadata = {
  title: 'Connections · JobOS',
  description: 'Provider health, sync pulses and capability probes for Jobber, QuickBooks, SMS and WhatsApp.',
}

export default function Page() {
  return <ConnectionsView />
}
