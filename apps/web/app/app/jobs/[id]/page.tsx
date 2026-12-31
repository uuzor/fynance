import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { JOB_BY_ID } from '@/lib/data'
import { JobDossier } from '@/components/jobs/job-dossier'

export function generateStaticParams() {
  return Object.keys(JOB_BY_ID).map((id) => ({ id }))
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params
  const job = JOB_BY_ID[id]
  return {
    title: job ? `${job.id} ${job.name} · JobOS` : 'Job · JobOS',
    description: job ? `Money, pace, costs and timeline for ${job.id} ${job.name}.` : undefined,
  }
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!JOB_BY_ID[id]) notFound()
  return <JobDossier jobId={id} />
}
