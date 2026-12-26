import type { Metadata } from 'next'
import { NotificationsView } from '@/components/notifications/notifications-view'

export const metadata: Metadata = {
  title: 'Notifications · JobOS',
  description: 'The four exception types: pace, no capture, receipt outstanding, extra to bill.',
}

export default function Page() {
  return <NotificationsView />
}
