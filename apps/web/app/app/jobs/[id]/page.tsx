import type { Metadata } from 'next'
import { JobDossier } from '@/components/jobs/job-dossier'

export const metadata: Metadata = {
  title: 'Job · JobOS',
  description: 'Money, pace, costs and timeline for one job.',
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <JobDossier jobId={id} />
}
