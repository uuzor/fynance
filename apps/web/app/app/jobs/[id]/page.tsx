import type { Metadata } from 'next'
import { JobDetailView } from '@/components/jobs/job-detail-view'

export const metadata: Metadata = {
  title: 'Job · JobOS',
  description: 'Money, pace, costs and timeline for a job.',
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <JobDetailView jobId={id} />
}
