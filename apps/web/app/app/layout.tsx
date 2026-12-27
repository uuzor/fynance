import type { Metadata } from 'next'
import { AppShell } from '@/components/app-shell'
import { AuthGuard } from '@/components/auth-guard'
import { QueueProvider } from '@/components/queue-store'
import { ReadDataProvider } from '@/lib/read-data'

export const metadata: Metadata = {
  title: 'Workbench · JobOS',
  description: 'The money inbox for the office: live feed, the item, job context.',
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <AuthGuard>
      <ReadDataProvider>
        <QueueProvider>
          <AppShell>{children}</AppShell>
        </QueueProvider>
      </ReadDataProvider>
    </AuthGuard>
  )
}
