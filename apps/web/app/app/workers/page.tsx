import type { Metadata } from 'next'
import { WorkersView } from '@/components/workers/workers-view'

export const metadata: Metadata = {
  title: 'Workers · JobOS',
  description: 'One row per worker: invite status, channel, captures today and the open question.',
}

export default function Page() {
  return <WorkersView />
}
