import type { Metadata } from 'next'
import { JobsView } from '@/components/jobs/jobs-view'

export const metadata: Metadata = {
  title: 'Jobs · JobOS',
  description: 'Portfolio with burn bars: estimate, known, unknown and pace for every job.',
}

export default function Page() {
  return <JobsView />
}
