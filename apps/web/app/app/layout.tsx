import type { Metadata } from 'next'
import { AppShell } from '@/components/app-shell'
import { RequireOnboarded } from '@/components/auth/guards'
import { QueueProvider } from '@/components/queue-store'

export const metadata: Metadata = {
  title: 'Workbench · JobOS',
  description: 'The money inbox for the office: live feed, the item, job context.',
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <RequireOnboarded>
      <QueueProvider>
        <AppShell>{children}</AppShell>
      </QueueProvider>
    </RequireOnboarded>
  )
}
