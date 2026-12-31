'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { ArrowUpRight, ExternalLink, X } from 'lucide-react'
import { useJobs } from '@/lib/jobs-store'
import { Eyebrow, JobberChip } from '../atoms'
import { JobDossier } from './job-dossier'
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'

export function JobDossierSheet({
  jobId,
  onOpenChange,
}: {
  jobId: string | null
  onOpenChange: (open: boolean) => void
}) {
  const { findJob, ensureJob, detailLoading, detailError } = useJobs()
  const [shownId, setShownId] = useState<string | null>(jobId)
  if (jobId !== null && jobId !== shownId) setShownId(jobId)

  useEffect(() => {
    if (jobId) void ensureJob(jobId)
  }, [ensureJob, jobId])

  const job = shownId ? findJob(shownId) : undefined
  const openError = shownId ? detailError(shownId) : null
  const loading = shownId ? detailLoading(shownId) : false

  return (
    <Sheet open={jobId !== null} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        showCloseButton={false}
        className="w-full gap-0 border-line-strong bg-graphite p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-[600px] data-[side=right]:lg:max-w-[760px] data-[side=right]:xl:max-w-[820px]"
      >
        {job ? (
          <>
            <SheetClose
              render={
                <button
                  type="button"
                  aria-label="Close job dossier"
                  className="focus-ring absolute top-4 right-4 z-10 inline-flex size-[44px] items-center justify-center rounded-[10px] text-fog transition-colors hover:bg-soft hover:text-snow"
                />
              }
            >
              <X className="size-5" aria-hidden />
            </SheetClose>

            <SheetHeader className="hair-b gap-0 py-4 pr-16 pl-4 sm:pl-5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <Eyebrow>Job dossier</Eyebrow>
                {job.sourceProvider === 'jobber' ? <JobberChip note="synced" /> : null}
              </div>
              <SheetTitle className="mt-1.5 text-2xl leading-tight font-normal tracking-[-0.025em] text-snow">
                {job.id} · {job.name}
              </SheetTitle>
              <SheetDescription className="mt-1.5 text-sm leading-snug text-fog">
                <span className="block">
                  <span className="text-chalk">{job.status}</span> · {job.statusNote}
                </span>
                <span className="block">
                  {job.customer} · {job.address}
                </span>
              </SheetDescription>
            </SheetHeader>

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              <JobDossier jobId={job.uuid ?? job.id} variant="sheet" />
            </div>

            <SheetFooter className="hair-t flex flex-row items-center gap-2 px-4 py-3 sm:px-5">
              <Link
                href={`/app/jobs/${job.uuid ?? job.id}`}
                onClick={() => onOpenChange(false)}
                className="btn-ghost h-[40px] min-w-0 flex-1 px-3 text-sm"
              >
                Full dossier
                <ArrowUpRight className="size-3.5" aria-hidden />
              </Link>
              {job.sourceProvider === 'jobber' && job.sourceExternalId ? (
                <a
                  href={`https://app.getjobber.com/jobs/${job.sourceExternalId}`}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="btn-bone h-[40px] min-w-0 flex-1 px-3 text-sm"
                >
                  Open in Jobber
                  <ExternalLink className="size-3.5" aria-hidden />
                </a>
              ) : null}
            </SheetFooter>
          </>
        ) : (
          <div className="px-5 py-8 text-sm text-fog">
            {openError ?? (loading ? 'Loading job…' : 'Job not found.')}
          </div>
        )}
      </SheetContent>
    </Sheet>
  )
}
