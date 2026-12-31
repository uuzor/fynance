import type { Metadata } from 'next'
import { SettingsView } from '@/components/settings/settings-view'

export const metadata: Metadata = {
  title: 'Settings · JobOS',
  description: 'Choose how JobOS batches QuickBooks costs, follows up on receipts and handles change orders.',
}

export default function Page() {
  return <SettingsView />
}
