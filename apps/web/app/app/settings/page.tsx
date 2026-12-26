import type { Metadata } from 'next'
import { SettingsView } from '@/components/settings/settings-view'

export const metadata: Metadata = {
  title: 'Settings · JobOS',
  description: 'Choose how duplicates, matching, alerts, close and channels behave for this org.',
}

export default function Page() {
  return <SettingsView />
}
