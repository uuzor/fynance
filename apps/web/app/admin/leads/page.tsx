import type { Metadata } from 'next'
import { AdminLeadsScreen } from '@/components/admin/admin-leads-screen'

export const metadata: Metadata = {
  title: 'Leads · JobOS admin',
  description: 'Review and work landing page leads.',
}

export default function AdminLeadsPage() {
  return <AdminLeadsScreen />
}
