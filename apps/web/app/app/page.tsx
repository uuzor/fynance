import type { Metadata } from 'next'
import { Workbench } from '@/components/workbench/workbench'

export const metadata: Metadata = {
  title: 'Workbench · JobOS',
  description: 'Live feed, the item, job context. Every message, purchase and timesheet becomes a decision.',
}

export default function Page() {
  return <Workbench />
}
