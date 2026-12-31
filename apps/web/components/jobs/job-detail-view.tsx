'use client'

import { useEffect } from 'react'
import { useJobs } from '@/lib/jobs-store'
import { JobDossier } from './job-dossier'

export function JobDetailView({ jobId }: { jobId: string }) {
  const { findJob, ensureJob, detailLoading, detailError } = useJobs()
  const job = findJob(jobId)
  const loading = detailLoading(jobId)
  const error = detailError(jobId)

  useEffect(() => {
    void ensureJob(jobId)
  }, [ensureJob, jobId])

  if (job) return <JobDossier jobId={job.uuid ?? jobId} />
  return (
    <div className="mx-auto max-w-[1240px] px-3 py-8 text-sm text-fog sm:px-5">
      {error ?? (loading ? 'Loading job…' : 'Job not found.')}
    </div>
  )
}
